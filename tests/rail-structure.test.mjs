// 구조 평가 판 시험: ① 마지막 리뷰의 must 마다 고침(step·커밋) 또는 미룸(까닭)이 있어야 장면 확인으로 가고, 미룬 것은 장면 질문에 보인다,
// ② 시험 고치기 허락은 허락에 든 파일만 연다(훅이 파일 단위로 막는다), ③ 닫을 때 CLAUDE.md·살아 있는 세 줄 크기를 재서 넘으면 막는다(까닭을 남기면 넘김),
// ④ 같은 실패를 세는 값은 autonomy.maxSameFailure 하나, ⑤ 긴 장면은 docs/scenes/ 로 접으라는 안내와 Codex 마지막 리뷰 지시서에 붙는 파일별 규칙.
// 모두 임시 저장소와 가짜 Orca 에서 돌린다.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, test } from 'node:test'
import { RAIL, WIN, denied, events, git, makeRepo, planDoc, put, runHook, tmp } from './helpers.mjs'

const LIB = path.join(path.dirname(RAIL), 'lib')
function run(root, args, extra = {}) {
  const env = { ...process.env, ...extra, RAIL_ROOT: root }
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'ORCA_AGENT_SESSION_ID', 'NODE_TEST_CONTEXT', 'RAIL_NO_TOUCH', 'RAIL_ALLOW_TEST_EDIT']) delete env[k]
  if (!extra.ORCA_CLI_COMMAND) env.ORCA_CLI_COMMAND = '/nonexistent/orca'
  if (!extra.ORCA_TERMINAL_HANDLE) delete env.ORCA_TERMINAL_HANDLE
  const r = spawnSync(process.execPath, [RAIL, ...args], { encoding: 'utf8', env })
  return { code: r.status, out: r.stdout, err: r.stderr }
}
const ok = (r) => assert.equal(r.code, 0, `${r.out}\n${r.err}`)
function call(root, mod, expr) {
  const code = `const m = await import(${JSON.stringify(pathToFileURL(path.join(LIB, mod)).href)}); const st = JSON.parse((await import('node:fs')).readFileSync(${JSON.stringify(path.join(root, '.rail/state.json'))}, 'utf8')); process.stdout.write(JSON.stringify(${expr}) ?? 'null')`
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, RAIL_ROOT: root } })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}
const HEAD = '| step | 맡는 쪽 | 할 일 | 고쳐도 되는 파일 | 기다리는 step | 완료 기준 | 상태 |\n|---|---|---|---|---|---|---|\n'
const T = (n) => new Date(Date.UTC(2026, 10, 29, 0, n)).toISOString()
const ev = (n, event, data = {}) => JSON.stringify({ t: T(n), event, stage: 'milestone', milestone: 'M0', ...data })

describe('① 마지막 리뷰의 must 처리', () => {
  // M0: 기능 하나, 마지막 리뷰, 고침 줄. 모두 ✅. 커밋 하나가 있는 git 저장소.
  function repo(review, { fixDone = true } = {}) {
    const r = tmp('railrv-')
    git(r, 'init', '-q'), git(r, 'config', 'user.email', 't@t'), git(r, 'config', 'user.name', 't')
    put(r, 'src/a.mjs', 'a\n')
    git(r, 'add', '.'), git(r, 'commit', '-qm', 'M0-3 고침')
    const sha = git(r, 'rev-parse', '--short', 'HEAD').trim()
    put(r, '.rail/config.json', '{}')
    put(r, 'docs/PLAN.md', planDoc([['M0'], ['M1']]))
    put(r, 'docs/plan/M0.md', `# M0\n\n${HEAD}| M0-1 | 기능 | 인사 | src/a.mjs | 없음 | 기준 | ✅ 끝(2026-11-29) 됨 |\n| M0-2 | 마지막 리뷰 | 리뷰 | - | | 기준 | ✅ 끝(2026-11-29) 됨 |\n| M0-3 | 고침 | 리뷰 must | src/a.mjs | | 기준 | ${fixDone ? '✅ 끝(2026-11-29) 됨' : ''} |\n`)
    put(r, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'milestone', milestone: 'M0', step: null, closed: [], gates: { scene_checked: {} } }))
    put(r, '.rail/log.jsonl', ev(1, 'stage_advance', { from: 'decide', to: 'milestone' }) + '\n')
    if (review) put(r, '.rail/review/M0-2.json', JSON.stringify(typeof review === 'function' ? review(sha) : review))
    return { r, sha }
  }
  const MUST = (extra = [{}, {}]) => ({ must: extra.map((x, i) => ({ what: `결함 ${i + 1} 이 보인다`, repro: 'x', ...x })), nice: [] })
  const next = (r) => JSON.parse(run(r, ['status', '--json']).out).next

  test('처리 안 된 must 가 있으면 advance check 가 막고, 다음 할 일이 먼저 그것을 알린다 (hbo-tube M5: must 7 중 2 를 "보고만")', () => {
    const { r } = repo(MUST())
    const a = run(r, ['advance', 'check'])
    assert.equal(a.code, 1)
    assert.match(a.err, /마지막 리뷰 M0-2 의 must 2건이 처리되지 않았습니다\(#1 결함 1 이 보인다 \/ #2 결함 2 이 보인다\)\. \.rail\/review\/M0-2\.json 의 그 must 에 "fixed": "<고친 step> <커밋>"/)
    assert.match(next(r), /^M0 step 이 모두 끝났습니다\. 먼저 마지막 리뷰 M0-2 의 must 2건이 처리되지 않았습니다/)
    assert.match(next(r), /들어오는 길.*몇 개인가/, '같은 약속이 또 깨졌으면 길 하나 막기 대신 길을 세는 물음이 나온다')
    const u = JSON.parse(run(r, ['usage', '--json']).out).parts.find((p) => p.id === 'review-must')
    assert.equal(u.by.M0.blocked, 1)
  })
  test('고침은 끝난 step 과 있는 커밋, 미룸은 까닭 한 줄이면 지나간다. 끝나지 않은 step·없는 커밋·빈 까닭은 처리가 아니다', () => {
    ok(run(repo((sha) => MUST([{ fixed: `M0-3 ${sha}` }, { deferred: '잠긴 시험 규칙이라 다음 마일스톤에' }])).r, ['advance', 'check']))
    assert.match(run(repo((sha) => MUST([{ fixed: `M0-3 ${sha}` }, { deferred: '' }])).r, ['advance', 'check']).err, /must 1건이 처리되지 않았습니다\(#2 /)
    assert.match(run(repo((sha) => MUST([{ fixed: `M0-3 ${sha}` }, {}]), { fixDone: false }).r, ['advance', 'check']).err, /must 2건/)
    assert.match(run(repo(MUST([{ fixed: 'M0-3 abcdef1' }, { deferred: '까닭' }])).r, ['advance', 'check']).err, /must 1건이 처리되지 않았습니다\(#1 /)
  })
  test('고침 작업자(<step>-fix)를 닫았으면 그 이름으로도 고침을 가리킬 수 있고, must 가 없으면 막지 않는다', () => {
    const { r, sha } = repo((sha) => MUST([{ fixed: `M0-2-fix ${sha}` }]))
    put(r, '.rail/log.jsonl', [ev(1, 'stage_advance', { from: 'decide', to: 'milestone' }), ev(2, 'worker_closed', { step: 'M0-2-fix' })].join('\n') + '\n')
    ok(run(r, ['advance', 'check']))
    assert.ok(sha)
    ok(run(repo(MUST([])).r, ['advance', 'check']))
  })
  test('리뷰 기록이 없거나 깨졌으면 막는다. 마지막 리뷰 줄이 없는 표는 보지 않는다', () => {
    assert.match(run(repo(null).r, ['advance', 'check']).err, /마지막 리뷰 기록 \.rail\/review\/M0-2\.json 이 없거나 읽지 못합니다/)
    const { r } = repo(null)
    put(r, 'docs/plan/M0.md', `# M0\n\n${HEAD}| M0-1 | 기능 | 인사 | src/a.mjs | 없음 | 기준 | ✅ 끝(2026-11-29) 됨 |\n`)
    ok(run(r, ['advance', 'check']))
  })
  test('미룬 must 는 장면 질문과 판정 대기 글에 까닭과 함께 보인다', () => {
    const { r } = repo((sha) => MUST([{ fixed: `M0-3 ${sha}` }, { deferred: '잠긴 시험 규칙이라 다음 마일스톤에' }]))
    ok(run(r, ['advance', 'check']))
    assert.match(call(r, 'scene.mjs', 'm.sceneQuestion(st)'), /\n마지막 리뷰의 꼭 고칠 것 가운데 고치지 않고 미룬 1건입니다:\n- 결함 2 이 보인다 — 미룬 까닭: 잠긴 시험 규칙이라 다음 마일스톤에$/)
    const s = JSON.parse(readFileSync(path.join(r, '.rail/state.json'), 'utf8'))
    put(r, '.rail/state.json', JSON.stringify({ ...s, gates: { ...s.gates, scene_pending: { M0: { at: T(9) } } } }))
    assert.match(call(r, 'queue.mjs', 'm.pendingText(st)'), /^M0\n마지막 리뷰의 꼭 고칠 것 가운데 고치지 않고 미룬 1건입니다/)
  })
})

describe('①-1 큰 단계 감사 (audit 설정, 기본 꺼짐)', () => {
  // M0 을 닫고 M1 착수 전. M0 지도 줄에 "(위험)" 이 있다.
  function repo(config, plan = planDoc([['M0'], ['M1']]).replace('- M0 뼈대 · 장면 S1 · 예상 1일', '- M0 뼈대 · 장면 S1 · 예상 1일 (위험) ✅')) {
    const r = tmp('railau-')
    git(r, 'init', '-q'), git(r, 'config', 'user.email', 't@t'), git(r, 'config', 'user.name', 't')
    put(r, 'src/a.mjs', 'a\n'), git(r, 'add', '.'), git(r, 'commit', '-qm', 'M1-2 고침')
    put(r, '.rail/config.json', JSON.stringify(config))
    put(r, 'docs/PLAN.md', plan)
    put(r, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'decide', milestone: 'M1', step: null, closed: ['M0'], gates: { scene_checked: { M0: { result: 'pass' } } } }))
    put(r, '.rail/log.jsonl', '')
    return { r, sha: git(r, 'rev-parse', '--short', 'HEAD').trim() }
  }
  const next = (r) => JSON.parse(run(r, ['status', '--json']).out).next
  const AUDIT = (x = {}) => JSON.stringify({ must: [{ what: '쿠키 값이 기록에 남는다', repro: 'x', ...x }], nice: [] })
  test('꺼져 있으면 위험 표시가 있어도 착수가 그대로다. 켜면 감사 기록 전에는 advance milestone 을 막고, 기록의 must 는 다음 표의 보강 줄로 고치거나 미뤄야 장면 확인으로 간다', () => {
    ok(run(repo({}).r, ['advance', 'milestone']))
    assert.equal(run(repo({ audit: { everyMilestones: 2 } }, planDoc([['M0'], ['M1']])).r, ['advance', 'milestone']).code, 0, '두 마일스톤마다면 첫 마일스톤 뒤에는 감사 차례가 아니다')
    assert.match(run(repo({ audit: { everyMilestones: 1 } }, planDoc([['M0'], ['M1']])).r, ['advance', 'milestone']).err, /감사 기록 \.rail\/review\/M0-audit\.json/)
    const { r, sha } = repo({ audit: { afterRisky: true } })
    assert.match(run(r, ['advance', 'milestone']).err, /감사 기록 \.rail\/review\/M0-audit\.json 이 없거나 읽지 못합니다/)
    assert.match(next(r), /^감사 — .*worker start M0-audit --agent codex --role audit/)
    put(r, '.rail/review/M0-audit.json', AUDIT())
    ok(run(r, ['advance', 'milestone']))
    assert.match(next(r), /^감사 must 1건/)
    assert.match(run(r, ['advance', 'check']).err, /감사 M0-audit 의 must 1건/, 'step 표가 아직 없어도 깨지지 않고 막는다')
    put(r, 'docs/plan/M1.md', `# M1\n\n${HEAD}| M1-1 | 기능 | 인사 | src/a.mjs | 없음 | 기준 | ✅ 끝(2026-11-29) 됨 |\n| M1-2 | 고침 | 감사 must | src/a.mjs | | 기준 | ✅ 끝(2026-11-29) 됨 |\n`)
    assert.match(run(r, ['advance', 'check']).err, /감사 M0-audit 의 must 1건이 처리되지 않았습니다/)
    put(r, '.rail/review/M0-audit.json', AUDIT({ fixed: `M1-2 ${sha}` }))
    ok(run(r, ['advance', 'check']))
  })
  test('감사 지시서에는 넓게 볼 물음과 감사 문장이 붙고, 감사자가 Claude(workerModels.audit)면 반대편 역할 문장을 더한다', () => {
    const { r } = repo({ audit: { afterRisky: true }, workerModels: { audit: 'opus' } })
    assert.match(next(r), /worker start M0-audit --agent claude --role audit/)
    put(r, 'fake/orca.mjs', `const a = process.argv.slice(2); process.stdout.write(JSON.stringify({ ok: true, result: a[0] === 'terminal' && a[1] === 'create' ? { terminal: { handle: 'term_1' } } : a[1] === 'worker-start' ? { dispatchId: 'ctx_1' } : a[1] === 'worker-show' ? { state: 'succeeded' } : {} }))`)
    const env = { ORCA_CLI_COMMAND: path.join(r, 'fake/orca.mjs'), PATH: path.join(r, 'no-codex') }
    const spec = () => readFileSync(path.join(r, '.orchestration/M0-audit-spec.md'), 'utf8')
    put(r, '.orchestration/M0-audit-spec.md', '# M0-audit 감사\n')
    ok(run(r, ['worker', 'start', 'M0-audit', '--agent', 'claude', '--role', 'audit'], env))
    assert.match(spec(), /깨지면 안 되는 것/)
    assert.match(spec(), /시험은 직접 다시 돌려/)
    assert.match(spec(), /통과 보고를 믿지 말고/)
    ok(run(r, ['worker', 'done', 'M0-audit', '--force'], env))
    put(r, '.orchestration/M0-audit-spec.md', '# M0-audit 감사\n')
    put(r, 'bin-codex/codex', ''), put(r, 'bin-codex/codex.cmd', '')
    ok(run(r, ['worker', 'start', 'M0-audit', '--agent', 'codex', '--role', 'audit'], { ...env, PATH: path.join(r, 'bin-codex') }))
    assert.doesNotMatch(spec(), /통과 보고를 믿지 말고/, 'Codex 감사자에게는 붙이지 않는다')
  })
})

describe('② 시험 고치기 허락은 허락에 든 파일만', () => {
  const repo = makeRepo()
  put(repo, 'tests/z.test.mjs', 'z\n')
  git(repo, 'add', '-A'), git(repo, 'commit', '-qm', 'z')
  const edit = (f, env) => runHook('guard-tests.mjs', { cwd: repo, tool_name: 'Edit', tool_input: { file_path: path.join(repo, f) } }, env)
  const bash = (command, env) => runHook('guard-tests.mjs', { cwd: repo, tool_name: 'Bash', tool_input: { command } }, env)
  test('파일 목록이면 그 파일만 지나가고 다른 잠긴 시험은 막는다(파일 도구·셸 둘 다). 1 이면 모두 지나간다', () => {
    const env = { RAIL_ALLOW_TEST_EDIT: 'tests/x.test.mjs' }
    assert.equal(denied(edit('tests/x.test.mjs', env)), false)
    assert.ok(denied(edit('tests/z.test.mjs', env)))
    assert.ok(denied(edit('test/y.mjs', env)))
    assert.equal(denied(bash('rm tests/x.test.mjs', env)), false)
    assert.ok(denied(bash('rm -r tests', env)), '폴더째 지우면 허락 밖 시험이 걸린다')
    assert.ok(denied(bash("sed -i 's/a/b/' tests/z.test.mjs", env)))
    assert.equal(denied(edit('tests/z.test.mjs', { RAIL_ALLOW_TEST_EDIT: 'tests/x.test.mjs, ./tests/z.test.mjs' })), false)
    assert.equal(denied(edit('tests/z.test.mjs', { RAIL_ALLOW_TEST_EDIT: '1' })), false)
  })
  test('Orca 방식 작업자(환경 변수 없음): 이 창(ORCA_TERMINAL_HANDLE)의 닫히지 않은 worker_start 에 적힌 허락 파일만 지나간다. 리더가 worktree 에서 돌고 작업자가 그 아래 step worktree 에 있어도 리더 기록을 찾는다', () => {
    // 메인 → 리더 worktree → step worktree. 기록은 리더 worktree 에만 있고, 메인에는 이 창이 없는 옛 기록이 있다(gulper).
    const [leader, step] = ['leader', 'step'].map((d) => path.join(tmp('railwt-'), d))
    git(repo, 'worktree', 'add', '-q', '-b', 'lead', leader)
    git(leader, 'worktree', 'add', '-q', '-b', 'rail/M0-1', step)
    put(repo, '.rail/log.jsonl', `${ev(0, 'worker_start', { step: 'M0-9', terminal: 'structworker_old' })}\n`)
    const start = ev(1, 'worker_start', { step: 'M0-1', terminal: 'structworker_a', via: 'orca-agent', test_edit: true, test_files: ['tests/x.test.mjs'] })
    put(leader, '.rail/log.jsonl', `${start}\n${ev(2, 'worker_start', { step: 'M0-2', terminal: 'structworker_b' })}\n`)
    const at = (dir, f, h) => runHook('guard-tests.mjs', { cwd: dir, tool_name: 'Edit', tool_input: { file_path: path.join(dir, f) } }, { ORCA_TERMINAL_HANDLE: h })
    for (const dir of [leader, step]) {
      assert.equal(denied(at(dir, 'tests/x.test.mjs', 'structworker_a')), false, dir)
      assert.ok(denied(at(dir, 'tests/z.test.mjs', 'structworker_a')), '허락 밖 시험은 막는다')
      assert.ok(denied(at(dir, 'tests/x.test.mjs', 'structworker_b')), '허락이 없는 다른 작업자는 막는다')
    }
    put(leader, '.rail/log.jsonl', `${start}\n${ev(3, 'worker_closed', { step: 'M0-1', terminal: 'structworker_a' })}\n`)
    assert.ok(denied(at(step, 'tests/x.test.mjs', 'structworker_a')), '닫은 뒤에는 다시 막는다')
  })
  test('작업자 명령: 파일 목록을 셸에 맞게 따옴표로 붙인다(sh·PowerShell)', async () => {
    const { agentCommand } = await import('../scripts/lib/workers.mjs')
    assert.equal(agentCommand('claude', 'x', ['tests/a.test.mjs', "tests/it's.test.mjs"], { win: false }), `RAIL_ALLOW_TEST_EDIT='tests/a.test.mjs,tests/it'\\''s.test.mjs' claude --model opus --dangerously-skip-permissions --name 'x'`)
    assert.equal(agentCommand('codex', 'x', ['tests/a.test.mjs'], { win: true, cd: 'C:\\w' }), `cd 'C:\\w'; $env:RAIL_ALLOW_TEST_EDIT='tests/a.test.mjs'; codex --dangerously-bypass-approvals-and-sandbox -c check_for_update_on_startup=false`)
    assert.equal(agentCommand('claude', 'x', [], { win: false }), `claude --model opus --dangerously-skip-permissions --name 'x'`)
  })
  // 사람 허락: 질문에 적힌 시험 파일만. 여러 step 을 묶은 질문이면 그 step 뒤에 적힌 파일만.
  function asked(q, step = 'M5-2') {
    const r = tmp('railgr-')
    put(r, '.rail/config.json', '{}')
    put(r, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'milestone', milestone: 'M5', step, closed: [], gates: { scene_checked: {} } }))
    put(r, '.rail/log.jsonl', JSON.stringify({ t: T(1), event: 'human_answer', stage: 'milestone', milestone: 'M5', q, kind: 'approve', text: '허락하고 시작' }) + '\n')
    return call(r, 'workers.mjs', `m.testEditGrant(st, '${step}')`)
  }
  test('사람 허락은 질문에 적힌 시험 파일만 연다. 파일이 없으면 허락하지 않고 다시 묻게 한다', () => {
    assert.deepEqual(asked('M5-2 에서 시험 고치기를 허락할까요? (tests/a.test.mjs:12 과 까닭)').files, ['tests/a.test.mjs'])
    const both = '이대로 시작할까요? M5-1 에서 시험 고치기도 허락할까요? (걸리는 시험: tests/a.test.mjs) M5-2 에서 시험 고치기도 허락할까요? (걸리는 시험: tests/b.test.mjs, fixtures/c.json) (허락하고 시작 / 바꿀 것)'
    assert.deepEqual(asked(both, 'M5-2').files, ['tests/b.test.mjs', 'fixtures/c.json'])
    assert.deepEqual(asked(both, 'M5-1').files, ['tests/a.test.mjs'])
    assert.match(asked('M5-2 에서 시험 고치기를 허락할까요?').refused, /고칠 시험 파일 경로가 없어 허락하지 않습니다/)
  })
})

describe('③ 닫을 때 크기 확인', () => {
  function closing({ living = '- 깨진 가정: 없음 (M0)\n- 계획 밖 결정: 0번 (M0 0) · 계획 변경: 없음\n- 다음 장면: S2\n', claude = '# 메모\n', config = {} } = {}) {
    const r = tmp('railsz-')
    put(r, '.rail/config.json', JSON.stringify(config))
    put(r, 'docs/PLAN.md', planDoc([['M0'], ['M1']]) + `## 살아 있는 세 줄\n${living}`)
    put(r, 'CLAUDE.md', claude)
    put(r, 'docs/plan/M0.md', `${HEAD}| M0-1 | 기능 | a | b | 없음 | c | ✅ 끝(2026-11-29) 됨 |\n`)
    put(r, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'check', milestone: 'M0', step: null, closed: [], gates: { plan_marks: { M0: [] }, scene_checked: { M0: { result: 'pass', note: '봤다' } } } }))
    return r
  }
  const LONG = '- 깨진 가정: ' + '가'.repeat(800) + ' (M0)\n- 계획 밖 결정: 0번\n- 다음 장면: S2\n'
  test('살아 있는 세 줄이 한도(기본 2KB)를 넘으면 닫기가 막히고, 까닭을 남기면 경고로 넘기며 기록에 남는다', () => {
    const r = closing({ living: LONG })
    const a = run(r, ['advance', 'close'])
    assert.equal(a.code, 1)
    assert.match(a.err, /크기 한도를 넘었습니다: 살아 있는 세 줄 2\.\dKB \(한도 2KB\)\. 닫기 전에 줄인다.*advance close --size-ok "<까닭>"/)
    assert.match(JSON.parse(run(r, ['status', '--json']).out).next, /살아 있는 세 줄 2\.\dKB 접기·옮기기 대상/)
    const b = run(r, ['advance', 'close', '--size-ok', '긴 가정 하나를 주인이 남기라고 함'])
    ok(b)
    assert.match(b.out, /\[경고\] 크기 한도를 넘긴 채 닫습니다 \(살아 있는 세 줄 2\.\dKB \(한도 2KB\)\) — 까닭: 긴 가정 하나를 주인이 남기라고 함/)
    assert.ok(events(r).some((e) => e.event === 'gate_warning' && e.warnings.some((w) => w.includes('긴 가정 하나를'))))
  })
  test('한도는 config 의 sizeKB 로 바꾼다. 한도 안이면 막지 않는다', () => {
    ok(run(closing({ living: LONG, config: { sizeKB: { '살아 있는 세 줄': 4 } } }), ['advance', 'close']))
    ok(run(closing(), ['advance', 'close']))
    assert.match(run(closing({ claude: '가'.repeat(2100), config: { sizeKB: { 'CLAUDE.md': 5 } } }), ['advance', 'close']).err, /CLAUDE\.md 6\.2KB \(한도 5KB\)/)
  })
})

describe('② 덧붙임: 자율 모드는 표 승인을 묻지 않으므로 걸리는 시험 허락을 따로 묻게 한다 (tiny-structure 리허설)', () => {
  test('기획서에 걸리는 시험이 있고 자율 모드면 step 표 안내가 허락 질문 꼴을 알린다. 없으면 붙이지 않는다', () => {
    const make = (locked) => {
      const r = tmp('railat-')
      put(r, '.rail/config.json', JSON.stringify({ commitPolicy: 'auto-local', autonomy: { mode: 'on' } }))
      put(r, 'docs/PLAN.md', planDoc([['M0']]).replace('- 착수 전: 없음', `${locked ? '- 걸리는 시험: tests/greet.test.mjs — 느낌표\n' : ''}- 착수 전: 없음`))
      put(r, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'milestone', milestone: 'M0', step: null, closed: [], gates: { scene_checked: {} } }))
      return JSON.parse(run(r, ['status', '--json']).out).next
    }
    assert.match(make(true), /자율 모드라 묻지 않고 첫 step-start\. 기획서의 걸리는 시험은 그 step 의 작업자를 띄우기 전에 "<step> 에서 시험 고치기를 허락할까요\? \(tests\/<파일>:<줄> 과 까닭\)" 로 묻는다/)
    assert.doesNotMatch(make(false), /걸리는 시험은 그 step/)
  })
})

describe('④ 같은 실패를 세는 값은 하나', () => {
  const stop = (r, extra = {}) => runHook('stop-check.mjs', { hook_event_name: 'Stop', cwd: r, stop_hook_active: true, ...extra }, { RAIL_STOP_CHECK_CMD: 'node -e "process.exit(1)"' })
  const holds = (config) => {
    const r = makeRepo()
    if (config) put(r, '.rail/config.json', JSON.stringify(config))
    put(r, 'src/a.mjs', 'changed\n')
    let n = 0
    while (n < 6 && stop(r).code === 2) n++
    return n
  }
  test('마무리 검사 훅은 autonomy.maxSameFailure(기본 2)번 붙잡고 놓아 준다. 자율 모드 same_failure 도 같은 값을 본다', () => {
    assert.equal(holds(null), 2)
    assert.equal(holds({ autonomy: { maxSameFailure: 3 } }), 3)
  })
})

describe('⑤ 장면 접기와 Codex 마지막 리뷰의 파일별 규칙', () => {
  test('닫기 안내: 상세 파일을 가리키지 않는 긴 장면은 docs/scenes/ 로 접으라고 하고, 가리키는 장면은 빼며, 살아 있는 세 줄은 다시 쓰라고 한다', () => {
    const r = tmp('railsc-')
    put(r, '.rail/config.json', '{}')
    const long = '- 고침 이력: ' + '나'.repeat(600)
    put(r, 'docs/PLAN.md', planDoc([['M0'], ['M1']]).replace('### S2 M1 장면이 보인다', `${long}\n### S2 M1 장면이 보인다\n- 상세: docs/scenes/S2.md\n${long}`))
    put(r, 'docs/plan/M0.md', `${HEAD}| M0-1 | 기능 | a | b | 없음 | c | ✅ 끝(2026-11-29) 됨 |\n`)
    put(r, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'check', milestone: 'M0', step: null, closed: [], gates: { plan_marks: { M0: [] }, scene_checked: { M0: { result: 'pass', note: '봤다' } } } }))
    const n = JSON.parse(run(r, ['status', '--json']).out).next
    assert.match(n, /장면 접기\(S1\) — 장면마다 지금 사실 한두 줄과 레일이 읽는 머리 줄.*docs\/scenes\/<번호>\.md 에 글자 그대로 옮겨 "- 상세: docs\/scenes\/<번호>\.md" 로 가리킨다/)
    assert.match(n, /살아 있는 세 줄"을 M0 기준으로 덧붙이지 않고 세 줄로 다시 쓴다/)
    assert.match(n, /영역 상세\(종류 목록, 같은 일을 하는 길이 둘이면 그 둘, 그 폴더를 만질 때만 필요한 규칙\)는 \.claude\/rules\/<영역>\.md\(머리말 paths: 에 glob, 쓰기가 권한에 막히면 주인에게 묻거나 그 폴더의 CLAUDE\.md\)에 두고, 이번 변경에 닿은 \.claude\/rules 파일도 paths 까지 지금 코드에 맞춘다/)
  })
  test('규칙 고르기: paths 가 이번 변경에 닿는 규칙, paths 없는 규칙, 바뀐 파일이 든 폴더의 CLAUDE.md 만', () => {
    const r = tmp('railrl-')
    git(r, 'init', '-q'), git(r, 'config', 'user.email', 't@t'), git(r, 'config', 'user.name', 't')
    put(r, 'src/old.mjs', 'o\n'), put(r, 'lib/CLAUDE.md', '# lib 규칙\n- lib 은 순수 함수만\n'), put(r, 'app/CLAUDE.md', '# app 규칙\n')
    spawnSync('git', ['add', '.'], { cwd: r })
    spawnSync('git', ['commit', '-qm', 'M0'], { cwd: r, env: { ...process.env, GIT_COMMITTER_DATE: '2026-11-01T00:00:00Z', GIT_AUTHOR_DATE: '2026-11-01T00:00:00Z' } })
    put(r, 'src/api/route.ts', 'r\n'), put(r, 'lib/x.mjs', 'x\n')
    git(r, 'add', '.'), git(r, 'commit', '-qm', 'M1-1')
    put(r, '.claude/rules/api.md', '---\npaths:\n  - "src/api/**/*.{ts,tsx}"\n---\n# API 규칙\n- 응답은 JSON 만\n')
    put(r, '.claude/rules/ui.md', '---\npaths: ["app/**"]\n---\n# UI 규칙\n')
    put(r, '.claude/rules/all.md', '# 늘 읽는 규칙\n- 한국어 주석\n')
    put(r, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'milestone', milestone: 'M1', closed: ['M0'], gates: { scene_checked: {} } }))
    put(r, '.rail/log.jsonl', JSON.stringify({ t: '2026-11-15T00:00:00.000Z', event: 'stage_advance', stage: 'milestone', milestone: 'M1', from: 'decide', to: 'milestone' }) + '\n')
    const t = call(r, 'rules.mjs', "m.rulesText('M1')")
    assert.match(t, /### \.claude\/rules\/api\.md \(paths: src\/api\/\*\*\/\*\.\{ts,tsx\}\)\n# API 규칙\n- 응답은 JSON 만/)
    assert.match(t, /### \.claude\/rules\/all\.md \(늘 읽히는 규칙\)/)
    assert.match(t, /### lib\/CLAUDE\.md \(paths: lib\/\*\*\)\n# lib 규칙/)
    assert.doesNotMatch(t, /UI 규칙|app 규칙|src\/old/)
    assert.doesNotMatch(t, /^---/m, '머리말은 빼고 붙인다')
  })
  test('worker start: Codex 마지막 리뷰 지시서에만 규칙을 한 번 붙인다', () => {
    const r = tmp('railrw-')
    git(r, 'init', '-q'), git(r, 'config', 'user.email', 't@t'), git(r, 'config', 'user.name', 't')
    put(r, 'src/a.mjs', 'a\n'), git(r, 'add', '.'), git(r, 'commit', '-qm', 'a')
    put(r, '.claude/rules/src.md', '---\npaths: src/**\n---\n# src 규칙\n')
    put(r, '.rail/config.json', '{}')
    put(r, 'docs/plan/M0.md', `${HEAD}| M0-1 | 마지막 리뷰 | 리뷰 | - | 없음 | 기준 | ⏳ 진행 중 |\n`)
    put(r, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'milestone', milestone: 'M0', step: 'M0-1', closed: [], gates: { scene_checked: {} } }))
    put(r, '.rail/log.jsonl', '')
    put(r, '.orchestration/M0-1-spec.md', '# M0-1 마지막 리뷰\n')
    put(r, 'fake/orca.mjs', `const a = process.argv.slice(2); const say = (o) => process.stdout.write(JSON.stringify(o))
if (a[0] === 'terminal' && a[1] === 'list') say({ ok: true, result: { terminals: [], visualLayouts: [] } })
else if (a[0] === 'terminal' && a[1] === 'create') say({ ok: true, result: { terminal: { handle: 'term_1' } } })
else if (a[1] === 'worker-start') say({ ok: true, result: { dispatchId: 'ctx_1' } })
else if (a[1] === 'worker-show') say({ ok: true, result: { state: 'succeeded' } })
else say({ ok: true, result: {} })
`)
    put(r, 'bin-codex/codex', ''), put(r, 'bin-codex/codex.cmd', '')
    if (!WIN) spawnSync('chmod', ['+x', path.join(r, 'bin-codex/codex')])
    const env = { ORCA_CLI_COMMAND: path.join(r, 'fake/orca.mjs'), ORCA_TERMINAL_HANDLE: 'term_leader', PATH: `${path.join(r, 'bin-codex')}${path.delimiter}${process.env.PATH}` }
    const spec = () => readFileSync(path.join(r, '.orchestration/M0-1-spec.md'), 'utf8')
    ok(run(r, ['worker', 'start', 'M0-1', '--agent', 'claude', '--role', 'final-review'], env))
    assert.doesNotMatch(spec(), /이 변경에 걸리는 규칙/, 'Claude 는 규칙을 스스로 읽는다')
    assert.match(spec(), /## 넓게 볼 것 .*\n.*깨지면 안 되는 것/, '마지막 리뷰에는 모델과 상관없이 넓게 볼 물음이 붙는다')
    ok(run(r, ['worker', 'done', 'M0-1', '--force'], env))
    ok(run(r, ['worker', 'start', 'M0-1', '--agent', 'codex', '--role', 'final-review'], env))
    assert.match(spec(), /\n## 이 변경에 걸리는 규칙 \(레일이 붙임: Codex 는 \.claude\/rules 와 하위 폴더 CLAUDE\.md 를 읽지 않는다\)\n### \.claude\/rules\/src\.md \(paths: src\/\*\*\)\n# src 규칙\n/)
    ok(run(r, ['worker', 'done', 'M0-1', '--force'], env))
    ok(run(r, ['worker', 'start', 'M0-1', '--agent', 'codex', '--role', 'final-review'], env))
    assert.equal(spec().match(/## 이 변경에 걸리는 규칙/g).length, 1)
    assert.equal(spec().match(/## 넓게 볼 것/g).length, 1)
    assert.ok(existsSync(path.join(r, '.claude/rules/src.md')))
  })
})

describe('만드는 역할의 명세 끝에 붙는 코드 지도 절', () => {
  test('feature·fix 에만 붙고 check·rehearsal·final-review 에는 안 붙으며, 두 번 붙지 않고, 리더가 이미 적었으면 붙이지 않는다', () => {
    const r = tmp('railmap-')
    git(r, 'init', '-q'), git(r, 'config', 'user.email', 't@t'), git(r, 'config', 'user.name', 't')
    put(r, '.rail/config.json', '{}')
    const roles = { 'M0-1': 'feature', 'M0-1-fix': 'fix', 'M0-1-check': 'check', 'M0-2': 'final-review', 'M0-rehearsal': 'rehearsal', 'M0-3': 'feature' }
    put(r, 'docs/plan/M0.md', `${HEAD}| M0-1 | 기능 | 일 | src/ | 없음 | 기준 | ⏳ 진행 중 |\n| M0-3 | 기능 | 일 | src/ | 없음 | 기준 | ⏳ 진행 중 |\n| M0-2 | 마지막 리뷰 | 리뷰 | - | 없음 | 기준 | ⏳ 진행 중 |\n`)
    put(r, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'milestone', milestone: 'M0', step: 'M0-1', closed: [], gates: { scene_checked: {} } }))
    put(r, '.rail/log.jsonl', '')
    for (const s of Object.keys(roles)) put(r, `.orchestration/${s}-spec.md`, `# ${s} 일\n`)
    put(r, '.orchestration/M0-3-spec.md', '# M0-3 일\n- 코드 지도: "`CLAUDE.md` 의 코드 지도를 먼저 읽고, 다른 구조는 보고에 적어라."\n')
    put(r, 'fake/orca.mjs', `const a = process.argv.slice(2); const say = (o) => process.stdout.write(JSON.stringify(o))
if (a[0] === 'terminal' && a[1] === 'list') say({ ok: true, result: { terminals: [], visualLayouts: [] } })
else if (a[0] === 'terminal' && a[1] === 'create') say({ ok: true, result: { terminal: { handle: 'term_' + Date.now() + Math.random() } } })
else if (a[1] === 'worker-start') say({ ok: true, result: { dispatchId: 'ctx_' + Date.now() } })
else if (a[1] === 'worker-show') say({ ok: true, result: { state: 'succeeded' } })
else say({ ok: true, result: {} })
`)
    const env = { ORCA_CLI_COMMAND: path.join(r, 'fake/orca.mjs'), ORCA_TERMINAL_HANDLE: 'term_leader' }
    const spec = (s) => readFileSync(path.join(r, `.orchestration/${s}-spec.md`), 'utf8')
    const MAP = /## 코드 지도 \(레일이 붙임\)/g
    for (const [s, role] of Object.entries(roles)) {
      ok(run(r, ['worker', 'start', s, '--agent', 'claude', '--role', role], env))
      ok(run(r, ['worker', 'done', s, '--force'], env))
    }
    assert.match(spec('M0-1'), /\n## 코드 지도 \(레일이 붙임\)\n- `CLAUDE\.md` 의 코드 지도를 먼저 읽는다\. 지도와 다른 구조\(새 폴더·모듈, 다른 자료 길\)를 만들었거나, 잠긴 시험 때문에 옛 함수·옛 길을 지우지 못하고 남겼으면 worker_done 보고에 적는다\.\n- 같은 일을 하는 길이 둘 이상이면\(규칙 파일 `\.claude\/rules` 에 적혀 있다\) 둘 다 확인한다\.\n/)
    assert.match(spec('M0-1-fix'), MAP)
    for (const s of ['M0-1-check', 'M0-2', 'M0-rehearsal']) assert.doesNotMatch(spec(s), MAP, `${roles[s]} 에는 붙지 않는다`)
    assert.doesNotMatch(spec('M0-3'), MAP, '리더가 이미 적은 명세에는 붙이지 않는다')
    ok(run(r, ['worker', 'start', 'M0-1', '--agent', 'claude', '--role', 'feature'], env))
    assert.equal(spec('M0-1').match(MAP).length, 1, '같은 명세로 다시 띄워도 한 번만')
    // 시험 절은 코드 지도 절과 따로 본다.
    const TEST = /## 시험 \(레일이 붙임\)/
    assert.match(spec('M0-1'), /\n## 시험 \(레일이 붙임\)\n- 시험을 쓰기 전에 묻는다\. 약속\(장면·완료 기준\)을 그대로 지킨 변경인데도 이 시험이 깨질 수 있는가\? 그렇다면 약속보다 많이 못박은 것이니 덜어 낸다\.\n- 정확한 값이나 형식까지 약속했다면 그대로 적는다\. 다만 정답은 고칠 코드에서 베끼지 않고 기획서·손계산·상대가 준 예제에서 가져온다\.\n- 이번에 막으려는 잘못을 이미 있는 시험이 잡으면 더 쓰지 않고, 놓치는 경우만 새로 쓴다\.\n/, '(가) 보통 지시서에 두 절이 모두 붙는다')
    assert.match(spec('M0-1-fix'), TEST)
    assert.match(spec('M0-3'), TEST, '(나) 코드 지도 문구가 이미 있는 지시서에도 시험 절은 붙는다')
    assert.equal(spec('M0-1').split('## 시험 (레일이 붙임)').length - 1, 1, '(다) 같은 명세로 다시 띄워도 한 번만')
    for (const s of ['M0-1-check', 'M0-2', 'M0-rehearsal']) assert.doesNotMatch(spec(s), TEST, `(라) ${roles[s]} 에는 붙지 않는다`)
    for (const w of ['컴퓨터 상태', 'HOME', '사진']) assert.match(spec('M0-1').split('## 시험 (레일이 붙임)')[1], new RegExp(w), `(마) 시험 절은 주인 컴퓨터 상태와 사진 범위도 말한다: ${w}`)
    assert.equal(spec('M0-1').split('## 시험 (레일이 붙임)')[1].split('떼어 돌린다').length - 1, 1, '(바) 시험 절은 느린 확인은 가장 작은 조각을 떼어 돌리라고 한 번 말한다')
    assert.match(spec('M0-1').split('## 시험 (레일이 붙임)')[1], /로그 자리/, '(사) 10분 넘게 걸린 확인은 걸린 분을 보고에 적게 한다')
    assert.match(spec('M0-1').split('## 시험 (레일이 붙임)')[1], /바뀐 부분의 시험만/, '(아) 고치는 동안은 바뀐 부분의 시험만 돌리게 한다')
    // 자동으로 붙는 절이 없는 리허설은 스킬이, 확인은 틀이 같은 두 규칙을 말한다.
    for (const f of ['skills/rail-check/SKILL.md', 'templates/.rail/check/template.md']) for (const w of ['컴퓨터 상태', 'HOME', '화면 전체']) assert.match(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), new RegExp(w), `${f}: ${w}`)
  })
})
