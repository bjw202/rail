// 기능 확인: 기능 줄의 작업자가 끝나면 만들지 않은 새 작업자가 완료 기준을 어기는 경우를 찾는다.
// 결과는 .rail/check/<step>.json({"must":[...],"nice":[...]}), 재현 시험은 .rail/check/<step>/*.test.mjs(점 폴더라 node --test 가 저절로 돌리지 않는다).
import fs from 'node:fs'
import path from 'node:path'
import { loadConfig } from './config.mjs'
import { F, ROOT, answerValue, fail, gitIn, isGitTop, out, read } from './core.mjs'
import { readSheet } from './docs.mjs'
import { partOff } from './parts.mjs'
import { isDone, readPlan } from './plan.mjs'
import { appendLog, loadState, readEvents } from './state.mjs'
import { openWorkers } from './workers.mjs'

export const REPEAT_FIX = '같은 약속이 또 깨졌는가 — 이 must 가 기획서 "깨지면 안 되는 것"이나 같은 D-xx 에 걸리고 앞 마일스톤 기록(.rail/check/*.json, .rail/review/*.json)에도 그 약속의 must 가 있었다면, 그 길만 막지 말고 묻는다: 이 약속에 들어오는 길(명령·옵션·별칭·출구)이 몇 개인가, 모두 한 자리를 지나는가? 지키는 자리를 코드 한 곳으로 모으고, 길 목록을 세어 모든 길이 그 자리를 지나는지 보는 시험(새 길이 그 자리를 안 지나면 실패)을 완료 기준에 더한다'
export function readCheck(step) {
  const text = read(path.join(F.check, `${step}.json`))
  if (text === null) return null
  try {
    const c = JSON.parse(text)
    if (Array.isArray(c?.must) && (c.nice === undefined || Array.isArray(c.nice))) return { must: c.must, nice: c.nice ?? [] }
  } catch {}
  return { error: `.rail/check/${step}.json 을 읽지 못했습니다 ({"must":[{"what","repro"}],"nice":[]} 꼴)` }
}
// 기능 줄이 어디까지 왔나: 만들기 → 확인 → (must 가 있으면) 고침 → 끝낼 수 있음.
export function featureState(st, row) {
  const ev = readEvents().filter((e) => e.milestone === st.milestone)
  const open = new Set(openWorkers(st, ev).map((w) => w.step))
  const closed = (s) => ev.some((e) => e.event === 'worker_closed' && e.step === s)
  const c = readCheck(row.step)
  for (const [s, k] of [[`${row.step}-fix`, 'fixing'], [`${row.step}-check`, 'checking'], [row.step, 'building']]) if (open.has(s)) return { k, c }
  if (!c && !closed(row.step)) return { k: 'build', c }
  if (!c || c.error) return { k: 'check', c }
  return { k: c.must.length && !closed(`${row.step}-fix`) ? 'fix' : 'ready', c }
}
// step-done 이 기능 줄을 끝내기 전에 보는 것: 읽히는 확인 기록, must 가 있으면 닫힌 고침 작업자.
export function featureProblems(st, row) {
  const c = readCheck(row.step)
  if (!c || c.error) return [c?.error ?? `${row.step} 의 확인 기록 .rail/check/${row.step}.json 이 없습니다 (확인 작업자 ${row.step}-check 가 씁니다)`]
  const fixed = readEvents().some((e) => e.milestone === st.milestone && e.event === 'worker_closed' && e.step === `${row.step}-fix`)
  return c.must.length && !fixed ? [`${row.step} 의 확인이 꼭 고칠 것 ${c.must.length}건을 냈는데 고침 작업자 ${row.step}-fix 가 끝나지 않았습니다`] : []
}
// after(step): 작업자가 끝난 뒤의 차례(status 의 afterWorker — worker done 과 커밋 관문, worktree 방식이면 순서가 바뀐다).
// commit: 고침 작업자를 닫은 뒤 고친 코드의 커밋 관문(worktree 방식이면 worker done 이 이미 합쳐 빈 글).
export function featureHint(st, row, startHint, after, commit = '') {
  const s = row.step
  const { k, c } = featureState(st, row)
  const checkSpec = `.rail/check/template.md 의 빈칸만 채워(기능·완료 기준은 표의 ${s} 줄 그대로, 마일스톤 목표는 기획서의 그 마일스톤 성공 장면, 바뀐 파일은 이 기능 커밋의 git show --stat. 만든 작업자의 대화·보고서 해석은 넣지 않고, 이미 돈 10분 넘는 확인은 실행 기록만 "이미 돈 느린 확인" 칸에) .orchestration/${s}-check-spec.md 로 쓰고 worker start ${s}-check --agent claude --role check`
  const keep = `확인 기록과 재현 시험(.rail/check/${s}.json, .rail/check/${s}/)을 커밋해 잠근다(검사 명령이 돌리지 않으므로 커밋 관문을 지난다)`
  const done = `step-done ${s} --note "<시험 결과와 확인 결과 한 줄>"`
  return {
    build: `${startHint}. 그다음 작업자의 worker_done 이 오면 ${after(s)} → 확인 step`,
    building: `작업자의 worker_done 이 오면 ${after(s)} → 확인 step`,
    check: `확인 step — ${c?.error ? `${c.error}. ` : '만든 작업자의 보고에 코드 지도와 다른 구조(새 폴더·모듈, 다른 자료 길)가 있으면 CLAUDE.md "## 코드 지도" 그 줄을 고쳐 이 기능 커밋에 함께 넣는다(리더만 고친다). '}${checkSpec}`,
    checking: `확인 작업자의 worker_done 이 오면 worker done ${s}-check, 그다음 .rail/check/${s}.json 의 must 를 본다`,
    fix: `고침 step — 확인이 꼭 고칠 것 ${c?.must?.length}건을 냈습니다. 먼저 ${keep}. 그다음 must 목록과 재현 시험 경로를 넣은 .orchestration/${s}-fix-spec.md(완료 기준: node --test '.rail/check/${s}/*.test.mjs' 통과, 전체 node --test 는 끝에 한 번 통과. 지적마다 먼저 재현해 보고, 재현되지 않거나 지적이 틀렸으면(설계가 바뀐 때 포함) 근거(돌린 명령과 본 결과)를 worker_done 에 적고 나머지 지적은 계속 고친다. 재현 시험은 고치지 않고 틀렸다고 본 must 를 스스로 지우거나 닫지 않는다(리더가 사람 허락 뒤 retire 로 물리고, 물린 *.retired 는 돌지 않는다). 고친 뒤 tests/ 의 새 파일로 복사해 검사 명령이 돌게 한다. 같은 것을 보는 시험이 이미 있으면 복사하지 않는다. ${REPEAT_FIX})로 worker start ${s}-fix --agent claude --role fix. must 가 이번 마일스톤에 생긴 시험 파일을 가리키면 worker start 가 묻지 않고 그 작업자에 시험 고치기를 붙인다(그 밖의 잠긴 시험은 지금처럼 사람에게 묻는다)`,
    fixing: `고침 작업자의 worker_done 이 오면 ${after(`${s}-fix`)} → ${done}`,
    ready: `확인 끝(must ${c?.must?.length ?? 0}건, nice ${c?.nice?.length ?? 0}건) — ${keep}(이미 했으면 건너뜀). ${c?.must?.length && commit ? `고친 코드 — ${commit} 고침 보고에 지도와 다른 구조가 있으면 코드 지도도 함께 고친다. ` : ''}그다음 ${done}`
  }[k]
}
// 마지막 리뷰(표의 마지막 "마지막 리뷰" 줄)의 .rail/review/<step>.json. must 마다 "fixed": "<고친 step> <커밋>" 또는 "deferred": "<까닭 한 줄>" 이 있어야
// 장면 확인으로 간다(advance check, gates.mjs). 미룬 것은 장면 질문과 판정 대기 글에 싣는다.
const reviewOf = (step) => {
  let must = null
  try {
    must = JSON.parse(read(path.join(ROOT, `.rail/review/${step}.json`)) ?? 'null')?.must
  } catch {}
  return { step, rel: `.rail/review/${step}.json`, must: Array.isArray(must) ? must : null }
}
export function finalReview(m) {
  const row = readPlan(m)?.rows.findLast((r) => /마지막\s*리뷰/.test(r.role))
  return row ? reviewOf(row.step) : null
}
// 감사(config audit: { everyMilestones: N, afterRisky: true }, 기본 꺼짐): 방금 닫은 마일스톤이 N 번째마다이거나 지도에 "(위험)" 이면 그 기록 .rail/review/<Mx>-audit.json(없으면 다음 마일스톤 시작을 막고, must 는 그 표의 보강 줄로 마지막 리뷰처럼 처리).
export function auditOf(st, sh = readSheet()) {
  const [a, m] = [loadConfig().audit, st.closed.at(-1)]
  const n = Number(a?.everyMilestones)
  return m && ((n > 0 && st.closed.length % n === 0) || (a?.afterRisky === true && sh?.ms.find((x) => x.id === m)?.risky)) ? reviewOf(`${m}-audit`) : null
}
const said = (v) => typeof v === 'string' && v.trim()
export function reviewProblems(st, r = finalReview(st.milestone), what = '마지막 리뷰') {
  if (!r) return []
  if (!r.must) return [`${what} 기록 ${r.rel} 이 없거나 읽지 못합니다 ({"must":[{"what","where","repro"}],"nice":[]} 꼴)`]
  const done = new Set([...(readPlan(st.milestone)?.rows ?? []).filter((x) => isDone(x.status)).map((x) => x.step), ...readEvents().filter((e) => e.milestone === st.milestone && e.event === 'worker_closed').map((e) => e.step)])
  const fixed = (x) => { const [, s, c] = String(x?.fixed ?? '').match(/(M\d+-[\w-]+)\s+([0-9a-f]{7,40})\b/i) ?? []; return done.has(s) && (!isGitTop() || gitIn(['cat-file', '-e', `${c}^{commit}`]).ok) }
  const open = r.must.map((x, i) => [x, i]).filter(([x]) => !said(x?.deferred) && !fixed(x))
  return open.length ? [`${what} ${r.step} 의 must ${open.length}건이 처리되지 않았습니다(${open.map(([x, i]) => `#${i + 1} ${String(x?.what ?? '').slice(0, 40)}`).join(' / ')}). ${r.rel} 의 그 must 에 "fixed": "<고친 step> <커밋>"(끝난 step 이나 닫힌 고침 작업자, 있는 커밋) 또는 "deferred": "<까닭 한 줄, 주인 장면 질문에 보임>" 을 적는다`] : []
}
// 마지막 리뷰의 must(부품 review-must 를 끄면 건너뜀)와, 이 마일스톤이 보강하는 감사의 must(감사는 자기 설정으로 켠다)를 함께 본다(장면 확인 관문과 status).
export const mustProblems = (st) => [...(partOff('review-must') ? [] : reviewProblems(st)), ...reviewProblems(st, auditOf(st), '감사')]
export const deferredText = (m, st = null) => {
  const d = [...(finalReview(m)?.must ?? []), ...((st && auditOf(st)?.must) ?? [])].filter((x) => said(x?.deferred))
  return d.length ? `\n마지막 리뷰의 꼭 고칠 것 가운데 고치지 않고 미룬 ${d.length}건입니다:\n${d.map((x) => `- ${x.what} — 미룬 까닭: ${x.deferred}`).join('\n')}` : ''
}

// 물리기(retire): 설계가 바뀌어 지금 코드에서 실패하는 것이 맞게 된 잠긴 재현(.rail/check/<step>/ 의 파일)을 지우지 않고 <파일>.retired 로 바꾼다.
// 재현을 돌리는 꼴('.rail/check/<step>/*.test.mjs')에 들지 않으니 레일 안내로는 돌지 않는다. 그 파일과 "물리"가 든 질문에 사람 답의 값이 허락이어야 하고,
// .rail/check/RETIRED.md 에 결정·옛 재현·같은 뜻을 지금 보는 곳·남긴 단언·승인자를 한 줄로 남긴다. 레일 명령이 옮기므로 시험 잠금 훅을 거치지 않는다.
export function cmdRetire({ pos, flags }) {
  const rel = String(pos[0] ?? '').replace(/\\/g, '/').replace(/^\.\//, '')
  const [file, short, cell] = [path.join(ROOT, rel), rel.slice(12), (k) => String(flags[k]).replace(/\|/g, '\\|')]
  if (!/^\.rail\/check\/[^/]+\/./.test(rel) || ['decision', 'new', 'kept'].some((k) => typeof flags[k] !== 'string' || !flags[k].trim()))
    fail('사용법: retire .rail/check/<step>/<파일> --decision D-xx --new "<같은 뜻을 지금 보는 시험 파일:줄>" --kept "<남긴 단언>"', 2)
  if (!fs.existsSync(file) || rel.endsWith('.retired')) fail(`[물림] ${rel} 이 없거나 이미 물렸습니다.`)
  const ok = readEvents().findLast((e) => e.event === 'human_answer' && String(e.q).includes(short) && /물[리릴림]/.test(e.q))
  if (!ok || (ok.value ?? answerValue(ok.text ?? '', ok.q)) !== 'allow') fail(`[물림] ${rel} 을 물리라는 사람 허락이 없습니다. ask "${short} 재현을 물릴까요? (결정 D-xx, 같은 뜻을 지금 보는 곳, 남길 단언) (허락 / 거절 / 보류)" 로 묻고 답을 answer 로 남긴 뒤 다시 부른다`)
  fs.renameSync(file, `${file}.retired`)
  const doc = path.join(F.check, 'RETIRED.md')
  if (!read(doc)?.includes('| 결정 | 옛 재현 |')) fs.appendFileSync(doc, `${read(doc) === null ? '# 물러난 재현\n\n레일은 이름 끝이 .retired 인 재현을 돌리지 않는다. 옛 재현은 그때 찾은 결함의 기록으로 남긴다.\n' : ''}\n| 결정 | 옛 재현 | 같은 뜻을 지금 보는 곳 | 남긴 단언 | 승인 |\n|---|---|---|---|---|\n`)
  fs.appendFileSync(doc, `| ${cell('decision')} | \`${short}\` | ${cell('new')} | ${cell('kept')} | ${ok.by ?? '주인'}${ok.via ? `(${ok.via} 전함)` : ''} ${ok.t.slice(0, 10)} |\n`)
  appendLog('repro_retired', loadState(), { file: rel, decision: flags.decision, new: flags.new, kept: flags.kept, by: ok.by ?? '주인', ...(ok.via ? { via: ok.via } : {}), answer_at: ok.t })
  out(`[물림] ${rel} → ${short.split('/').pop()}.retired. 레일은 이 재현을 돌리지 않습니다(기록 .rail/check/RETIRED.md). 두 파일을 커밋한다`)
}
