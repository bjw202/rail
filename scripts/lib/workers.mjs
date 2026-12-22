// 작업자 띄우기와 닫기, 열린 작업자 읽기.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, WIN, answerValue, fail, gitIn, lastLines, out, read } from './core.mjs'
import { isTestPath } from '../../hooks/lib.mjs'
import { readCheck } from './check.mjs'
import { codexModel, codexOrcaArgs, workerEffort, workerModel, workerPermission } from './config.mjs'
import { isOrcaWorker, isSettled, orca } from './orca.mjs'
import { isActive, isDone, readPlan } from './plan.mjs'
import { RULES_MARK, rulesText } from './rules.mjs'
import { staleGrant } from './stale.mjs'
import { appendLog, loadState, readEvents, sleepMs, withLock } from './state.mjs'
import { MAKER_ROLES, createWorktree, isolated, leftWorktrees, mergeWorktree, removeWorktree } from './worktree.mjs'


// 아직 닫지 않은 작업자: worker_start 뒤에 같은 step 의 worker_closed 가 없는 것. 닫힌 마일스톤의 기록은 보지 않는다.
export function openWorkers(st, ev = readEvents()) {
  const open = new Map()
  for (const e of ev) {
    if (typeof e.step !== 'string' || (e.milestone && st.closed.includes(e.milestone))) continue
    if (e.event === 'worker_start') open.set(e.step, e)
    else if (e.event === 'worker_closed') open.delete(e.step)
  }
  return [...open.values()]
}

// ---------- 작업자 띄우기와 닫기 ----------
// 작업자 띄우기·닫기 절차의 원본. Orca CLI 는 orca.mjs 한 곳에서 부르고, Orca 의 동작은 바꾸지 않는다.
// 결과 JSON 안에서 열쇠 key 의 값이 re 에 맞는 첫 문자열.
export function findIn(obj, key, re) {
  if (!obj || typeof obj !== 'object') return null
  if (typeof obj[key] === 'string' && re.test(obj[key])) return obj[key]
  for (const v of Object.values(obj)) {
    const f = findIn(v, key, re)
    if (f) return f
  }
  return null
}
// 창 배치(visualLayouts)의 탭들과, 탭 안 창들의 깊이·생긴 방향.
export function layoutTabs(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) return node.forEach((n) => layoutTabs(n, out)), out
  if (Array.isArray(node.tabs)) for (const t of node.tabs) if (t?.panes) out.push(t)
  for (const [k, v] of Object.entries(node)) if (k !== 'tabs' && k !== 'panes' && v && typeof v === 'object') layoutTabs(v, out)
  return out
}
export function paneLeaves(node, depth = 0, dir = null, out = []) {
  if (!node || typeof node !== 'object') return out
  if (node.first || node.second) {
    paneLeaves(node.first, depth + 1, node.direction ?? null, out)
    paneLeaves(node.second, depth + 1, node.direction ?? null, out)
  } else if (typeof node.handle === 'string') out.push({ handle: node.handle, title: node.title ?? '', depth, dir })
  return out
}
export const MAX_TAB_WORKERS = 3
// 균형 규칙: 리더 탭에서 가장 얕은 창을 나누고(같으면 작업자 창 먼저), 그 창이 생긴 방향과 반대로 나눈다.
// 리더가 채팅이라 탭이 없거나, 탭에 작업자가 3명이면 새 탭을 연다(작업자만 있는 탭이 있으면 그 탭을 나눈다).
export function chooseSplit(layout, leader, workerTerms) {
  const tabs = layoutTabs(layout?.result?.visualLayouts ?? [])
  const isWorker = (l) => workerTerms.has(l.handle) || /^M\d+-/.test(l.title)
  const room = (t) => paneLeaves(t.panes).filter((l) => l.handle !== leader).length < MAX_TAB_WORKERS
  const leaderTab = leader ? tabs.find((t) => paneLeaves(t.panes).some((l) => l.handle === leader)) : null
  const tab = [leaderTab, ...tabs.filter((t) => t !== leaderTab && paneLeaves(t.panes).length && paneLeaves(t.panes).every(isWorker))].find((t) => t && room(t))
  if (!tab) return { create: true }
  const leaves = paneLeaves(tab.panes)
  const top = Math.min(...leaves.map((l) => l.depth))
  const shallow = leaves.filter((l) => l.depth === top)
  const target = shallow.find((l) => l.handle !== leader) ?? shallow[0]
  return { handle: target.handle, direction: target.dir === 'vertical' ? 'horizontal' : 'vertical' }
}
// Orca 창에 넣는 작업자 명령. 셸 문법이 다르므로 Windows 는 PowerShell(5.1·7), 그 밖은 sh 계열(bash·zsh)로 쓴다.
// 작업자는 무인 진행을 위해 권한 확인을 끄고 뜬다(README "안전장치"). 정책이 끄기를 막은 PC 의 Claude 작업자는 auto 모드로 뜬다(config.mjs workerPermission).
export const shq = (s, win = WIN) => (win ? `'${String(s).replace(/'/g, "''")}'` : `'${String(s).replace(/'/g, `'\\''`)}'`)
// testEdit: 허락받은 시험 파일 목록(그 파일만 시험 잠금 훅을 지난다). true 는 모두(사람이 손으로 띄울 때와 같은 1). codex: Codex 작업자의 { model, effort }(config.mjs codexModel), 빈 값은 넘기지 않는다.
export function agentCommand(agent, name, testEdit = false, { win = WIN, cd = null, model = 'opus', effort = '', permission = 'skip', codex = {} } = {}) {
  const v = testEdit === true ? '1' : Array.isArray(testEdit) && testEdit.length ? shq(testEdit.join(','), win) : null
  const [pre, arg] = [`${cd ? `cd ${shq(cd, win)}${win ? '; ' : ' && '}` : ''}${v ? (win ? `$env:RAIL_ALLOW_TEST_EDIT=${v === '1' ? "'1'" : v}; ` : `RAIL_ALLOW_TEST_EDIT=${v} `) : ''}`, (s) => (/^[\w.=-]+$/.test(s) ? s : shq(s, win))]
  if (agent === 'codex') return `${pre}codex --dangerously-bypass-approvals-and-sandbox -c check_for_update_on_startup=false${codex.model ? ` -m ${arg(codex.model)}` : ''}${codex.effort ? ` -c ${arg(`model_reasoning_effort=${codex.effort}`)}` : ''}`
  return `${pre}claude --model ${arg(model)}${effort ? ` --effort ${arg(effort)}` : ''} ${permission === 'auto' ? '--permission-mode auto' : '--dangerously-skip-permissions'} --name ${shq(name, win)}`
}
const EXT = WIN ? (process.env.PATHEXT ?? '.EXE;.CMD').split(';') : ['']
export const onPath = (bin) => (process.env.PATH ?? '').split(path.delimiter).some((d) => d && EXT.some((x) => fs.existsSync(path.join(d, bin + x))))
// 시험 파일처럼 보이는 경로(허락 질문·확인 기록에서 고쳐도 되는 파일을 고른다). .rail/ 의 재현 시험은 뺀다.
const testPaths = (text) => [...new Set(String(text).match(/[\w.-]+(?:\/[\w.-]+)+|[\w-]+\.(?:test|spec)\.\w+/g) ?? [])].filter((f) => isTestPath(f) && !f.startsWith('.rail/'))
// 시험 고치기 허락은 파일에 붙는다. 이 마일스톤에서 "시험 고치"(또는 RAIL_ALLOW_TEST_EDIT)가 든 질문에 사람 답의 값(core.mjs answerValue)이 허락이면 질문에 적힌 시험 파일마다 허락이 서고,
// 거절·보류 답은 그 파일의 허락을 거둔다. 이 작업자에 붙는 파일은 질문이 이 step 이름을 적었으면 그 몫의 파일이고, 만드는 역할의 지시서·표 줄(mention)에 적힌 파일은
// 질문이 step 을 적지 않았거나 그 파일을 든 작업자가 이미 떴다가 닫혔을 때만 붙는다(…-fix2 처럼 다른 이름으로 다시 띄워도 따라간다).
// 그 파일을 들고 뜬 작업자가 ok 로 끝나면(--force 로 닫은 것은 빼고) 다 쓴 것이고, 열린 작업자가 든 파일은 다른 작업자에 붙지 않는다. 질문이 이 step 을 적어 허락했는데 파일이 없으면 { refused }.
// 사람 허락이 없으면 이번 마일스톤에 생긴 시험(newTestGrant), 그다음 staleTests 가 agent 면 판정 작업자의 판정을 본다(stale.mjs: 허락 또는 { refused }).
export function testEditGrant(st, step, mention = '') {
  const named = (q) => new RegExp(`(?:^|[^\\w-])${step}(?![\\w-])`).test(q)
  const ev = readEvents().filter((x) => x.milestone === st.milestone)
  const [live, held] = [new Map(), new Map()]
  let empty = null
  for (const e of ev) {
    if (e.event === 'human_answer' && /RAIL_ALLOW_TEST_EDIT|시험\s*고치/.test(e.q)) {
      const allow = (e.value ?? answerValue(e.text ?? '', e.q)) === 'allow'
      const own = named(e.q) ? testPaths(new Set(e.q.match(/\bM\d+-[\w-]+/g)).size > 1 ? e.q.split(/(?=\bM\d+-[\w-]+)/).filter(named).join(' ') : e.q) : []
      for (const f of testPaths(e.q)) allow ? live.set(f, { at: e.t, mine: own.includes(f), free: !/\bM\d+-[\w-]+/.test(e.q) }) : live.delete(f)
      if (named(e.q)) empty = allow && !own.length ? e.t : null
    } else if (e.event === 'worker_start' && e.test_edit && e.allowed_by === 'human') held.set(e.step, e.test_files ?? []).get(e.step).forEach((f) => live.has(f) && (live.get(f).free = true))
    else if (e.event === 'worker_done' && e.result === 'ok' && !e.forced) for (const f of held.get(e.step) ?? []) live.delete(f)
    else if (e.event === 'worker_closed') held.delete(e.step)
  }
  const busy = new Set([...held.values()].flat())
  const files = [...live].filter(([f, g]) => !busy.has(f) && (g.mine || (g.free && mention.includes(f))))
  if (files.length) return { at: files.map(([, g]) => g.at).sort().pop(), by: 'human', files: files.map(([f]) => f) }
  if (empty) return { refused: `사람이 허락한 질문(${empty})에 고칠 시험 파일 경로가 없어 허락하지 않습니다. "${step} 에서 시험 고치기를 허락할까요? (tests/<파일>:<줄> 과 까닭) (허락 / 거절 / 보류)" 꼴로 파일을 넣어 다시 묻는다` }
  return newTestGrant(step, ev) ?? staleGrant(st, step, ev)
}
// 고침 작업자 <step>-fix: 확인 기록(.rail/check/<step>.json)의 must 가 가리킨 시험 파일이 이번 마일스톤에 처음 생겼으면(아직 장면 판정 전, git 에 처음 들어간 때가 마일스톤 시작 뒤이거나 아직 커밋 전)
// 사람에게 묻지 않고 그 작업자 하나에 한 번 허락한다. 그 밖의 시험은 지금 규칙(사람 허락, 판정)대로다.
function newTestGrant(step, ev) {
  const c = /-fix$/.test(step) ? readCheck(step.slice(0, -4)) : null
  const start = Date.parse(ev.find((e) => e.event === 'stage_advance' && e.to === 'milestone')?.t ?? '') / 1000
  if (!c?.must?.length || !(start > 0) || ev.some((e) => e.event === 'worker_start' && e.step === step && e.test_edit)) return null
  const born = (f, r = gitIn(['log', '--diff-filter=A', '--format=%ct', '--', f])) => (r.ok ? Number(r.out.trim().split('\n').pop() || Infinity) : 0)
  const files = testPaths(JSON.stringify(c.must)).filter((f) => fs.existsSync(path.join(ROOT, f)) && born(f) >= start)
  return files.length ? { at: new Date(start * 1000).toISOString(), by: 'new-test', files } : null
}
// 일 이름: --name, 없으면 명세의 첫 "# " 제목(step 으로 시작하지 않으면 앞에 붙인다), 없으면 "<step> <role>".
export function workName(step, role, spec, given) {
  if (typeof given === 'string' && given.trim()) return given.trim()
  const h = (read(spec) ?? '').match(/^#\s+(.+)$/m)?.[1]?.trim()
  const name = h ? (h.startsWith(step) ? h : `${step} ${h}`) : `${step} ${role}`
  return name.length > 48 ? `${name.slice(0, 47)}…` : name
}

// Orca 방식(worker-start --agent): 창을 나누지 않고 Orca 가 작업자를 띄운다. 지시서 끝에 완료 보고 한 줄을 붙인다(Orca 방식 작업자가 보고 없이 멈춘 일이 있었다).
// 창 핸들은 영수증(없으면 worker-show)에서 남긴다: 작업자 세션을 리더로 적지 않고(session.mjs), 시험 잠금 훅이 이 핸들로 기록의 허락을 찾는다. 권한 옵션은 넘어가지 않는다.
function agentStart(agent, role, p, wt) {
  if (!read(p.spec).includes('## 끝내기 (레일이 붙임)')) fs.appendFileSync(p.spec, '\n\n## 끝내기 (레일이 붙임)\n- 일을 마치면(실패여도) Orca 안내문에 적힌 `orca orchestration send --type worker_done ... --outcome succeeded|failed` 완료 보고를 한 번 보내고 차례를 끝낸다. 보내지 않으면 리더가 이 일을 닫지 못한다.\n')
  const ws = orca(['orchestration', 'worker-start', '--agent', agent, ...codexOrcaArgs(agent === 'claude' ? { model: workerModel(role), effort: workerEffort(role) } : codexModel()), '--spec-file', p.spec, '--worktree', wt ? `path:${wt.worktree}` : 'current', '--task-title', p.name, '--json'], 120_000)
  const [d, re] = [findIn(ws.json, 'dispatchId', /^ctx_/), /^\w+_[\w-]+$/]
  return { ws, term: findIn(ws.json, 'terminal', re) ?? (d ? findIn(orca(['orchestration', 'worker-show', '--dispatch', d, '--json'], 30_000).json, 'terminal', re) : null) }
}
// 마지막 리뷰·감사에 모델과 상관없이 붙이는 물음. "깨지면 안 되는 것" 은 기획서 "## 첫날 실패 장면" 절의 그 줄이다. 감사는 흐름·시험 다시 돌리기를, Claude 감사자는 반대편 역할 문장을 더한다.
export const WIDE_MARK = '(레일이 붙임, 넓게 볼 것)'
const wideText = (role, agent, step) => `\n\n## 넓게 볼 것 ${WIDE_MARK}\n${['이번 step 표 약속만이 아니라 기획서(docs/PLAN.md) "## 첫날 실패 장면" 의 "깨지면 안 되는 것"(없으면 기획서 전체의 안전·비밀·개인 정보·주인 화면 약속)이 어떤 길로든 깨지는가? 그 약속에 닿는 길은 정해 준 범위 밖이라도 따라간다.', '앞 확인·리뷰의 must 를 고친 방식이 정말 막았는가(예: 실행 전에 막지 않고 실행 뒤 되돌림)? (.rail/check/, .rail/review/)', '시험이 쉽게 통과하게 짜였는가(건너뜀을 성공으로 셈, 0개를 돌고 통과, 늘 같은 값(0)으로 못박힌 셈, 실패를 빈 글로 삼킴, 입력만 보고 응답은 안 봄, 가짜 대상만 씀, 문자열만 봄, 정해 놓고 안 쓰는 기준값)? 그렇게 통과한 기준은 지킨 증거가 없으니 must 다(다만 같은 잘못을 이미 있는 다른 시험이 같은 층에서 실패시키면 nice 로 내리고 그 시험 경로와 단언을 적는다. 약속 이름이 같은 시험이 있다는 것만으로는 내리지 않는다). 새 시험의 기대값 하나를 골라 완료 기준이나 재현 입력과 대 본다.',
  ...(role === 'audit' ? [`감사: 이 일에 관여하지 않은 눈으로 지난 감사 뒤 마일스톤들에 걸친 흐름에서 위 셋을 본다. 작업자 보고 대신 코드·시험·기획서·레일 기록(.rail/log.jsonl, .rail/check/, .rail/review/)을 읽고, 시험은 직접 다시 돌려 통과·실패·건너뜀 숫자를 센다(물린 재현 *.retired 는 돌리지 않고 .rail/check/RETIRED.md 로 본다). 코드·시험·기획서는 고치지 않고 .rail/review/${step}.json 에 {"must":[{"what","where","repro"}],"nice":[]} 만 쓴다.`, ...(agent === 'claude' ? ['통과 보고를 믿지 말고 깨지면 안 되는 것을 깨는 길을 찾아라.'] : [])] : []), '보고에 본 범위(읽은 파일·돌린 명령)를 적는다. 다 못 봤으면 못 본 곳을 적는다.'].map((l) => `- ${l}`).join('\n')}\n`

export function cmdWorker({ pos, flags }) {
  const [verb, ...steps] = pos
  const usage = '사용법: worker start <step> [<step> ...] --agent claude|codex --role <feature|check|fix|final-review|rehearsal|stale|audit> [--spec-file <path>] [--name "<일 이름>"] [--leader <term_...>]\n       worker done <step> [<step> ...] [--note "<한 줄>"] [--result ok|fail] [--force]'
  if (!['start', 'done'].includes(verb) || !steps.length) fail(usage, 2)
  if (steps.some((s) => !/^M\d+-[\w-]+$/.test(s) && !(verb === 'done' && /^D-\d+:[\w-]+$/.test(s)))) fail(`step 이름은 M6-2a 꼴입니다(시제품 작업자 닫기는 D-09:p1 꼴): ${steps.join(' ')}`, 2)
  return verb === 'start' ? workerStart(steps, flags, usage) : workerDone(steps, flags)
}

export function workerStart(steps, flags, usage) {
  let agent = flags.agent
  const role = typeof flags.role === 'string' ? flags.role.trim() : ''
  if (!['claude', 'codex'].includes(agent) || !role) fail(usage, 2)
  // Codex 가 없으면 Claude 로 대신 띄운다. 다른 회사 모델의 시각은 없어진다.
  if (agent === 'codex' && !onPath('codex')) {
    agent = 'claude'
    out(`[경고] codex 명령이 PATH 에 없어 ${steps.join(', ')} 를 Claude 작업자로 띄웁니다 (다른 회사 모델 시각 없음)`)
    withLock(() => appendLog('codex_missing', loadState(), { steps, role, note: '다른 회사 모델 시각 없음' }))
  }
  if (flags['spec-file'] && steps.length > 1) fail('--spec-file 은 step 하나일 때만 씁니다. 여러 step 이면 .orchestration/<step>-spec.md 를 읽습니다.', 2)
  // 먼저 모두 확인하고, 하나라도 틀리면 아무 창도 띄우지 않는다.
  const plans = withLock(() => {
    const st = loadState()
    const plan = st.milestone ? readPlan(st.milestone) : null
    const [open, taken] = [openWorkers(st), new Set()]
    return steps.map((step) => {
      const spec = path.resolve(ROOT, flags['spec-file'] ?? `.orchestration/${step}-spec.md`)
      if (!fs.existsSync(spec)) fail(`[작업자] ${step}: 명세 파일 ${path.relative(ROOT, spec)} 이 없습니다. 먼저 명세를 쓰세요.`)
      const row = plan?.rows.find((r) => r.step === step)
      if (row && st.stage === 'milestone' && !isActive(row.status) && st.step !== step)
        fail(`[작업자] ${step} 는 아직 시작하지 않았습니다. 먼저 step-start ${step} 을 부르세요.`)
      if (row && isDone(row.status)) fail(`[작업자] ${step} 는 이미 끝났습니다 (${row.status}).`)
      const dup = open.find((w) => w.step === step)
      if (dup) fail(`[작업자] ${step} 에는 닫지 않은 작업자가 있습니다 (창 ${dup.terminal}, 일 ${dup.dispatch}). 먼저 worker done ${step} 으로 닫으세요.`)
      // 한 번에 여러 step 을 띄우면 같은 허락 파일은 앞 작업자에만 붙는다.
      const grant = testEditGrant(st, step, MAKER_ROLES.includes(role) ? `${read(spec)} ${row?.cells.join(' ') ?? ''}` : '')
      if (grant?.by === 'human') (grant.files = grant.files.filter((f) => !taken.has(f))).forEach((f) => taken.add(f))
      return { step, spec, name: workName(step, role, spec, steps.length === 1 ? flags.name : null), grant: grant?.files?.length === 0 ? null : grant }
    })
  })
  const leader = typeof flags.leader === 'string' ? flags.leader : /^term_/.test(process.env.ORCA_TERMINAL_HANDLE ?? '') ? process.env.ORCA_TERMINAL_HANDLE : null
  const asWorker = isOrcaWorker()
  let failed = 0
  for (const p of plans) {
    // isolation=worktree 이고 만드는 역할이면 그 step 의 worktree 를 만들고, 창이 그 폴더에서 시작하게 한다.
    const wt = isolated(role) ? withLock(() => createWorktree(p.step)) : null
    if (wt?.error) {
      failed++
      appendLog('worker_start_failed', loadState(), { step: p.step, agent, role, stage_failed: 'worktree', error: wt.error })
      out(`[작업자 실패] ${p.step}: worktree 를 만들지 못했습니다 (${wt.error}).`)
      continue
    }
    if (wt && !read(p.spec).includes('## 작업 폴더와 커밋'))
      fs.appendFileSync(p.spec, `\n\n## 작업 폴더와 커밋 (레일이 붙임, 앞의 "커밋하지 마라"보다 우선)\n- 이 일은 git worktree ${wt.worktree} (브랜치 ${wt.branch}) 에서 한다. main 작업 폴더는 고치지 마라.\n- 끝나면 이 step 의 파일만 git add 해서 이 브랜치에 커밋하라(conventional commits). 푸시·합치기는 하지 마라. 커밋 안 된 변경이 남으면 리더가 합치지 못한다.\n`)
    // 만드는 역할(feature·fix)에는 코드 지도 절과 시험 절(주인 컴퓨터 상태·사진 범위 포함)을 붙인다. 두 절은 따로 본다: 리더가 같은 말을 이미 적었거나 전에 붙였으면 그 절만 건너뛴다.
    if (MAKER_ROLES.includes(role) && !read(p.spec).includes('코드 지도를 먼저 읽'))
      fs.appendFileSync(p.spec, `\n\n## 코드 지도 (레일이 붙임)\n- \`CLAUDE.md\` 의 코드 지도를 먼저 읽는다. 지도와 다른 구조(새 폴더·모듈, 다른 자료 길)를 만들었거나, 잠긴 시험 때문에 옛 함수·옛 길을 지우지 못하고 남겼으면 worker_done 보고에 적는다.\n- 같은 일을 하는 길이 둘 이상이면(규칙 파일 \`.claude/rules\` 에 적혀 있다) 둘 다 확인한다.\n`)
    if (MAKER_ROLES.includes(role) && !read(p.spec).includes('## 시험 (레일이 붙임)'))
      fs.appendFileSync(p.spec, `\n\n## 시험 (레일이 붙임)\n- 시험을 쓰기 전에 묻는다. 약속(장면·완료 기준)을 그대로 지킨 변경인데도 이 시험이 깨질 수 있는가? 그렇다면 약속보다 많이 못박은 것이니 덜어 낸다.\n- 정확한 값이나 형식까지 약속했다면 그대로 적는다. 다만 정답은 고칠 코드에서 베끼지 않고 기획서·손계산·상대가 준 예제에서 가져온다.\n- 이번에 막으려는 잘못을 이미 있는 시험이 잡으면 더 쓰지 않고, 놓치는 경우만 새로 쓴다.\n- 고치는 동안은 바뀐 부분의 시험만 돌리고, 전체는 끝에 한 번만 돌린다(빠른 전체 checkCommand 는 멈출 때 훅도 돌리니 고치는 중에 손으로 되풀이하지 않는다). 이미 통과한 시험을 되풀이하지 않고, 시키지 않은 성능 재기나 옛 판과 새 판 견주기를 하지 않는다. 시키지 않은 일은 하지 않고 보고에만 적는다. 다만 재현이 어려운 버그와 데이터 옮기기 같은 위험한 변경은 필요한 만큼 확인한다.\n- 시험과 확인은 주인이 쓰는 컴퓨터 상태 — 키보드 포커스(창을 앞으로 올리기), 운영체제 대화창(키체인·권한·알림 허락), 주인 HOME 의 파일과 설정 — 를 바꾸지 않는다. 자료 자리는 임시 폴더(CLI·웹은 가짜 HOME 도 된다)로 넘기되, 데스크톱 앱은 HOME 을 바꿔 띄우지 않는다(키체인을 못 찾아 운영체제 창이 뜬 일이 있다). 사진을 찍으면 만드는 제품의 창이나 그 화면 영역만 찍는다.\n- 몇 분 넘게 걸리는 확인에 새 단계를 넣거나 실패한 것을 고칠 때는 틀린 한 가지만 다시 보는 가장 작은 조각을 떼어 돌린다(그 조각이 10분을 넘으면 사례 하나만 돌리는 길이나 모아 둔 결과로 판정만 다시 하는 길부터 만든다. 제품 코드가 바뀌었으면 결과는 새로 모은다). 느린 전체는 그것이 통과한 뒤, 완료 기준에 있을 때만 끝에 한 번 돌린다. 10분 넘게 걸린 확인은 명령·대상 커밋·판정한 건수·걸린 분·로그 자리를 worker_done 보고에 적는다.\n`)
    const undo = () => wt && withLock(() => removeWorktree({ step: p.step, branch: wt.branch, path: wt.worktree }))
    const g = p.grant?.at ? p.grant : null
    if (p.grant?.refused) out(`[시험 고치기] ${p.step}: ${p.grant.refused}`)
    if (g?.by === 'stale' && !read(p.spec).includes(`(판정 ${g.file}, ${g.at})`))
      fs.appendFileSync(p.spec, `\n\n## 고쳐도 되는 시험 줄 (레일이 붙임, 판정 ${g.file}, ${g.at})\n${g.lines.map((l) => `- ${l.file}:${l.line} — ${l.changed_by} 로 바뀐 동작(옛 값: ${l.pinned})`).join('\n')}\n이 줄들만 새 동작에 맞게 고친다. 판정 파일의 keep 줄과 다른 시험은 고치지 말고, 걸리면 코드를 고치거나 worker_done 에 까닭을 적는다.\n`)
    const why = g?.by === 'new-test' ? '이번 마일스톤에 생긴 시험' : `사람 허락 ${g?.at}`
    if (g && g.by !== 'stale' && !read(p.spec).includes(`(레일이 붙임, ${why})`))
      fs.appendFileSync(p.spec, `\n\n## 고쳐도 되는 시험 (레일이 붙임, ${why})\n${g.files.map((f) => `- ${f}`).join('\n')}\n${g.by === 'new-test' ? '확인 기록의 must 가 가리킨 ' : '허락에 든 '}이 파일만 고친다(시험 잠금 훅이 다른 시험은 막는다). 다른 시험이 걸리면 코드를 고치거나 worker_done 에 까닭을 적는다.\n`)
    const rules = role === 'final-review' && agent === 'codex' && !read(p.spec).includes(RULES_MARK) ? rulesText(loadState().milestone) : ''
    if (rules) fs.appendFileSync(p.spec, `\n\n## 이 변경에 걸리는 규칙 ${RULES_MARK}\n${rules}\n`)
    if (['final-review', 'audit'].includes(role) && !read(p.spec).includes(WIDE_MARK)) fs.appendFileSync(p.spec, wideText(role, agent, p.step))
    let permission = agent === 'codex' ? null : workerPermission()
    // 리더가 Orca 작업자면 창을 나누지 않고 처음부터 Orca 방식으로 띄운다(Orca 는 작업자의 --terminal 을 거절한다).
    let [term, via, ws, how, trust, newTab] = [null, 'worker start', null, '리더가 Orca 작업자라 처음부터 Orca 방식으로 띄움', null, false]
    if (!asWorker) {
      const cmd = agentCommand(agent, p.name, g ? g.files : false, { cd: wt?.worktree, model: workerModel(role), effort: workerEffort(role), permission, codex: codexModel() })
      // 창 고르기와 나누기는 잠금 안에서 한다(동시에 불린 두 명령이 같은 창을 나누지 않게).
      const made = withLock(() => {
        const st = loadState()
        const terms = new Set(openWorkers(st).map((w) => w.terminal).filter(Boolean))
        const layout = orca(['terminal', 'list', '--worktree', 'current', '--include-visual-layouts', '--json'], 30_000)
        const pick = layout.ok ? chooseSplit(layout.json, leader, terms) : { create: true }
        const tab = (how = '새 탭') => {
          const r = orca(['terminal', 'create', '--worktree', 'current', '--title', p.name, '--command', cmd, '--json'])
          return { r, handle: findIn(r.json, 'handle', /^term_/), how, tab: true }
        }
        if (pick.create) return tab()
        const base = ['terminal', 'split', '--terminal', pick.handle, '--direction', pick.direction, '--command', cmd, '--json']
        let r = orca(base)
        // 시간 초과는 실패가 아니다. 오류의 --retry-split <leafId>(없으면 "pane <leafId> in tab")로 같은 창을 기다린다. 새로 나누지 않는다.
        const leaf = r.text.match(/--retry-split\s+([\w-]+)/)?.[1] ?? r.text.match(/pane\s+([\w-]+)\s+in tab/)?.[1]
        for (let i = 0; !r.ok && leaf && i < 2; i++) r = orca([...base, '--retry-split', leaf])
        if (r.ok) return { r, handle: findIn(r.json, 'handle', /^term_/), how: `${pick.handle} 를 ${pick.direction === 'vertical' ? '좌우' : '위아래'}로 나눔` }
        // 끝내 나누지 못하면 그 사이 생긴 창(그 leafId 의 창, leafId 를 모르면 목록에 새로 생긴 창이 하나일 때 그 창)을 닫고,
        // 새 탭(--leader none 과 같은 길)으로 한 번 다시 띄운다. 창이 늦게 열릴 수 있어 leafId 를 알면 3초씩 두 번 더 찾는다.
        const before = new Set((layout.json?.result?.terminals ?? []).map((x) => x.handle))
        let orphans = []
        for (let i = 0; i < (leaf ? 3 : 1) && !orphans.length; i++) {
          if (i) sleepMs(3000)
          const rows = (orca(['terminal', 'list', '--worktree', 'current', '--json'], 30_000).json?.result?.terminals ?? []).filter((x) => typeof x.handle === 'string' && !before.has(x.handle) && !terms.has(x.handle))
          orphans = rows.some((x) => leaf && x.leafId === leaf) ? rows.filter((x) => x.leafId === leaf) : rows.length === 1 ? rows : []
        }
        const closed = orphans.filter((x) => orca(['terminal', 'close', '--terminal', x.handle, '--json'], 30_000).ok).map((x) => x.handle)
        const note = `리더 탭 나누기 실패(${r.error}), 그 사이 생긴 창 ${closed.length ? `${closed.join(', ')} 닫음` : leaf ? `못 찾음(leafId ${leaf}: 늦게 열리면 orca terminal list 로 찾아 닫는다)` : '없음'}`
        return { ...tab(`새 탭 — ${note}`), splitError: r.error }
      })
      if (!made.r.ok || !made.handle) {
        failed++
        undo()
        appendLog('worker_start_failed', loadState(), { step: p.step, agent, role, stage_failed: 'split', error: made.r.error ?? '새 창 핸들이 없습니다', ...(made.splitError ? { split_error: made.splitError } : {}) })
        out(`[작업자 실패] ${p.step}: 창을 열지 못했습니다 (${made.r.error ?? '새 창 핸들이 없습니다'}${made.splitError ? ` · ${made.how}` : ''}).`)
        continue
      }
      ;[term, how, newTab] = [made.handle, made.how, made.tab]
      orca(['terminal', 'set-pane-title', '--terminal', term, '--title', p.name, '--json'], 30_000)
      const wait = orca(['terminal', 'wait', '--terminal', term, '--for', 'tui-idle', '--timeout-ms', '60000', '--json'], 75_000)
      // 업데이트를 묻는 화면에서 멈추면 Esc 로 건너뛴다. 업데이트는 사람이 따로 한다.
      if (/agent-update-prompt/.test(wait.text)) orca(['terminal', 'send', '--terminal', term, '--text', '\x1b', '--json'], 30_000)
      // "이 폴더를 믿습니까?" 화면(Orca tui-idle 결과의 blockedReason agent-trust-workspace·codex-trust-workspace)이면 그 창을 닫고 한 번만 Orca 방식으로 다시 띄운다. 믿음은 보안 결정이라 레일이 고르지 않는다.
      trust = wait.text.match(/[\w-]*trust-workspace/)?.[0]
      if (trust) orca(['terminal', 'close', '--terminal', term, '--json'], 30_000), (how = `"이 폴더를 믿습니까?" 화면(${trust})이라 창을 닫고 Orca 방식으로 다시 띄움`)
    }
    if (asWorker || trust) [{ ws, term }, via, permission] = [agentStart(agent, role, p, wt), 'orca-agent', null]
    ws ??= orca(['orchestration', 'worker-start', '--spec-file', p.spec, '--terminal', term, '--worktree', 'current', '--task-title', p.name, '--json'], 120_000)
    // 작업자 판별을 놓쳤어도(목록이 다른 Run 으로 좁혀지는 등) Orca 가 작업자의 --terminal 을 거절하면 그 창을 닫고 Orca 방식으로 한 번 다시 띄운다.
    if (via !== 'orca-agent' && /omit --on and --terminal/.test(ws.text)) orca(['terminal', 'close', '--terminal', term, '--json'], 30_000), ([{ ws, term }, via, permission, how] = [agentStart(agent, role, p, wt), 'orca-agent', null, '리더가 Orca 작업자라 --terminal 이 거절돼 창을 닫고 Orca 방식으로 다시 띄움'])
    const dispatch = findIn(ws.json, 'dispatchId', /^ctx_/)
    if (!ws.ok || !dispatch) {
      // 일을 맡기지 못한 창은 그 창 하나만 닫는다(Orca 방식은 닫을 창이 없다).
      const [why, c] = [ws.error ?? 'dispatchId 가 없습니다', via === 'orca-agent' ? null : orca(['terminal', 'close', '--terminal', term, '--json'], 30_000)]
      failed++
      undo()
      appendLog('worker_start_failed', loadState(), { step: p.step, agent, role, terminal: term, ...(trust ? { stage_failed: 'trust', error: trust, relaunch_error: why } : { stage_failed: 'worker-start', error: why }), ...(c ? { pane_closed: c.ok } : {}) })
      out(`[작업자 실패] ${p.step}: ${trust ? `작업자 창이 "이 폴더를 믿습니까?" 화면에 멈췄습니다 (Orca: ${trust}). 창을 닫고 Orca 방식으로 다시 띄웠으나 실패했습니다(${why}). 레일은 믿음을 대신 고르지 않습니다. 주인이 리더 Claude 를 그 폴더(${wt?.worktree ?? ROOT})에서 한 번 열어 믿게 한 뒤 다시 worker start 합니다. 주인에게 이 줄을 그대로 전한다.` : `일을 맡기지 못했습니다 (${why}).${c ? ` 창 ${term} 은 ${c.ok ? '닫았습니다' : `닫지 못했습니다(${c.error})`}.` : ''}`}`)
      continue
    }
    withLock(() => {
      const st = loadState()
      const data = { step: p.step, agent, role, ...(permission ? { permission } : {}), terminal: term, dispatch, name: p.name, spec: path.relative(ROOT, p.spec).split(path.sep).join('/'), via, ...(wt ? { worktree: wt.worktree, branch: wt.branch } : {}), ...(g ? { test_edit: true, allowed_at: g.at, allowed_by: g.by, test_files: g.files, ...(g.by === 'stale' ? { stale_file: g.file, judged_by: g.judge, stale_lines: g.lines } : {}), ...(g.by === 'new-test' ? { new_tests: g.files } : {}) } : {}) }
      appendLog('worker_start', st, data)
    })
    out(`[작업자] ${p.step} 시작 — ${agent}, ${role},${permission ? ` 권한 ${permission === 'auto' ? 'auto(--permission-mode auto)' : 'skip(권한 확인 끔)'},` : ''} 창 ${term ?? '(Orca 방식)'} (${how}), 일 ${dispatch}, 이름 "${p.name}"${newTab ? `\n[새 탭] 리더 탭을 나누지 못해 새 탭 "${p.name}" 에 띄웠습니다. 주인에게 이 탭 이름을 한 줄로 알린다` : ''}${wt ? ` · worktree ${wt.worktree} (브랜치 ${wt.branch})${wt.untracked.length ? `\n[경고] main 의 커밋 안 된 새 파일은 worktree 에 없습니다: ${wt.untracked.join(', ')}` : ''}` : ''}${g ? ` · ${g.by === 'stale' ? `판정으로 허락한 시험 고치기(${g.file}, 줄 ${g.lines.length}개` : g.by === 'new-test' ? '이번 마일스톤에 생긴 시험이라 묻지 않고 허락한 시험 고치기(' : `사람이 허락한 시험 고치기(${g.at} 답, `}이 파일만: ${g.files.join(', ')})${term ? '' : ' [경고] 창 핸들을 몰라 이 허락이 작업자에게 전해지지 않습니다'}` : ''}`)
  }
  if (failed) process.exitCode = 1
}

export function workerDone(steps, flags) {
  const note = typeof flags.note === 'string' ? flags.note.trim() : ''
  if (flags.result !== undefined && !['ok', 'fail'].includes(flags.result)) fail('--result 는 ok 또는 fail 입니다.', 2)
  const targets = withLock(() => {
    const open = openWorkers(loadState())
    return steps.map((step) => open.find((w) => w.step === step) ?? fail(`[작업자] ${step} 에 기록된 열린 작업자가 없습니다 (worker start 로 띄운 것만 닫습니다).`))
  })
  let failed = 0
  for (const w of targets) {
    // 1) 결과부터 확보 2) 끝났는지 확인 3) 그 창 하나만 닫기(--tab, --all 은 쓰지 않는다) 4) 기록.
    const report = w.dispatch ? orca(['orchestration', 'worker-read', '--dispatch', w.dispatch, '--source', 'auto', '--json'], 60_000) : null
    const show = w.dispatch ? orca(['orchestration', 'worker-show', '--dispatch', w.dispatch, '--json'], 30_000) : null
    const state = show?.json?.result?.state ?? null
    const settled = isSettled(show)
    if (!settled && flags.force !== true) {
      failed++
      out(`[작업자] ${w.step}: 아직 끝나지 않았습니다 (${show?.ok ? `state ${state ?? '?'}, stage ${show.json?.result?.stage ?? '?'}` : `확인 실패: ${show?.error ?? 'dispatch 없음'}`}). 일하는 창은 닫지 않습니다. 끝난 뒤 다시 부르거나, 사람이 정했으면 --force.`)
      continue
    }
    if (report?.ok) out(`[작업자 보고] ${w.step}\n${lastLines(report.json ? JSON.stringify(report.json.result ?? report.json, null, 2) : report.text, 40).join('\n')}`)
    // 새 작업 공간에 띄운 시제품 작업자와 Orca 방식(orca-agent)으로 띄운 작업자는 그 일의 창을 놓아 준다(worker-release).
    const close = w.dispatch && (w.proto || w.via === 'orca-agent') ? orca(['orchestration', 'worker-release', '--dispatch', w.dispatch, '--json'], 30_000) : w.terminal ? orca(['terminal', 'close', '--terminal', w.terminal, '--json'], 30_000) : { ok: false, error: '창 핸들이 없습니다' }
    const result = flags.result ?? (state === 'failed' ? 'fail' : 'ok')
    withLock(() => {
      const st = loadState()
      appendLog('worker_done', st, { step: w.step, result, ...(note ? { note } : {}), dispatch: w.dispatch ?? null, state, via: 'worker done', ...(settled ? {} : { forced: true }) })
      appendLog('worker_closed', st, { step: w.step, terminal: w.terminal ?? null, dispatch: w.dispatch ?? null, ...(close.ok ? {} : { close_error: close.error }) })
    })
    out(`[작업자] ${w.step} 끝 (${result}) — 창 ${w.terminal ?? '(새 작업 공간)'} ${close.ok ? '닫음' : `닫기 실패(${close.error}), 기록은 남김`}`)
    // worktree 작업자: 끝났으면 곧바로 main 폴더에 합치고 worktree 와 브랜치를 지운다. 실패면 합치지 않고 남긴다.
    if (!w.branch || !leftWorktrees().some((x) => x.step === w.step)) continue
    if (result !== 'ok' || !settled) {
      out(`[worktree] ${w.step}: 작업자 결과가 ${settled ? result : '끝나지 않음(--force)'}라 합치지 않고 남겼습니다 (worktree merge ${w.step} 로 합치거나, 버리는 일은 사람이 정한다).`)
      continue
    }
    const m = withLock(() => mergeWorktree(w.step))
    if (!m.ok) failed++
    out(m.ok ? `[worktree] ${w.step} 합침${m.removed ? ', worktree 와 브랜치 지움' : ` — 지우지 못함: ${m.why}`}` : `[worktree 합치기 거절] ${w.step}: ${m.why}`)
  }
  if (failed) process.exitCode = 1
}
