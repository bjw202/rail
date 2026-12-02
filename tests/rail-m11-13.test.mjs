// hbo-tube M11~M13 에서 걸린 셋: 다음 마일스톤용 결정 줄을 지금 마일스톤의 계획 밖 결정으로 센 것,
// 표 줄 차례 문제를 닫기에서 처음 안 것, 작업자가 같은 폴더에서 일하는 동안 마무리 검사 훅이 리더를 붙잡은 것.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { events, git, makeRepo, planDoc, put, rail, runHook, state, tmp } from './helpers.mjs'

const HEAD = '| step | 맡는 쪽 | 할 일 | 고쳐도 되는 파일 | 기다리는 step | 완료 기준 | 상태 |\n|---|---|---|---|---|---|---|\n'
const st = (stage, milestone, gates = {}, closed = []) => JSON.stringify({ project: 'demo', stage, milestone, step: null, closed, gates: { scene_checked: {}, ...gates } })

describe('계획 밖 결정: 다음 마일스톤의 착수 전에 든 줄은 그 마일스톤의 기획이다', () => {
  // hbo-tube 기록 그대로의 꼴: M12(장면 S20, 착수 전 D-30)가 판정 대기 중일 때 M13(장면 S21, 착수 전 D-31·D-32)의 결정 줄을 기획서에 넣고 plan approve M13 뒤 M12 를 닫았다.
  // 앞 마일스톤까지 누적 9(M0 2 · M2 1 · M3 2 · M6 1 · M8 2 · M9 1). 옛 셈은 M12 2 · 누적 11.
  const PAST = { M0: 2, M1: 0, M2: 1, M3: 2, M4: 0, M5: 0, M6: 1, M7: 0, M8: 2, M9: 1, M10: 0, M11: 0 }
  const OLD = ['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'M10', 'M11']
  const closing = (extra = '') => {
    const root = tmp()
    const sel = { 'D-30': '결정: 선택함 (A 빨간 둥근 네모)', 'D-31': '결정: 선택함 (① 조사한 10개 + 새 묶음 "음악")', 'D-32': '결정: 선택함 (A 지금 격자 그대로)' }
    put(root, 'docs/PLAN.md', planDoc([['M12', 'D-30'], ['M13', 'D-31', 'D-32']], sel).replace('## 마일스톤 지도', `${extra}## 마일스톤 지도`))
    put(root, 'docs/plan/M12.md', `${HEAD}| M12-1 | 기능 | 아이콘 | app/ | 없음 | 시험 | ✅ 끝(2026-11-30) 됨 |\n| M12-3 | 고침 | manifest | app/ | 없음 | 시험 | ✅ 끝(2026-11-30) 됨 |\n| M12-2 | 마지막 리뷰 | 리뷰 | 없음 | M12-1, M12-3 | 시험 | ✅ 끝(2026-11-30) 됨 |\n`)
    put(root, 'docs/plan/M13.md', `${HEAD}| M13-1 | 기능 | 재생목록 10개 | app/ | 없음 | 시험 | |\n| M13-2 | 마지막 리뷰 | 리뷰 | 없음 | M13-1 | 시험 | |\n`)
    put(root, '.rail/state.json', st('check', 'M12', { plan_marks: { M12: ['D-30'] }, unplanned: PAST, scene_checked: { M12: { result: 'pass', note: '빨간 말풍선 아이콘' } } }, OLD))
    return root
  }
  test('hbo-tube 기록으로 다시 세면 M12 는 2 가 아니라 0, 누적은 9 이고, M13 을 시작하면 D-31·D-32 는 계획 안이다', () => {
    const root = closing()
    assert.match(rail(root, 'status').out, /기획 성적: 계획 밖 결정 이번\(M12\) 0 · 누적 9 \(코드가 셈\)/)
    assert.equal(rail(root, 'plan', 'approve', 'M13', '--said', '그래 60 달러 상한으로 진행해').code, 0)
    const r = rail(root, 'advance', 'close')
    assert.equal(r.code, 0, r.err)
    assert.deepEqual(events(root).find((e) => e.event === 'milestone_closed').unplanned, { now: 0, total: 9 })
    assert.equal(state(root).gates.unplanned.M12, 0)
    assert.equal(rail(root, 'advance', 'milestone').code, 0)
    assert.ok(['D-31', 'D-32'].every((id) => state(root).gates.plan_marks.M13.includes(id)))
    assert.match(rail(root, 'status').out, /이번\(M13\) 0 · 누적 9/)
  })
  test('어느 뒤 마일스톤의 착수 전에도 없는 새 줄은 지금 마일스톤의 계획 밖 결정이다', () => {
    const root = closing('- D-40 아이콘 캐시를 얼마나 둘지 — 결정: 선택함 (A 하루)\n')
    assert.match(rail(root, 'status').out, /이번\(M12\) 1 · 누적 10/)
  })
})

describe('표 줄 차례: 기다리는 step 이 아래에 있으면 step-start 가 바로 알린다', () => {
  // hbo-tube M12: 승인 뒤 고침 줄 M12-3 을 마지막 리뷰 M12-2 아래에 더하고 M12-2 가 M12-3 을 기다리게 적었다. 닫기에서 처음 막혔다.
  const table = (rows) => {
    const root = tmp()
    put(root, 'docs/PLAN.md', planDoc([['M12']]))
    put(root, 'docs/plan/M12.md', HEAD + rows.join('\n') + '\n')
    put(root, '.rail/state.json', st('milestone', 'M12'))
    return root
  }
  const one = '| M12-1 | 기능 | 아이콘 | app/icon.svg | 없음 | 시험 | ✅ 끝(2026-11-30) 됨 |'
  const review = '| M12-2 | 마지막 리뷰 | 리뷰 | 없음 | M12-1, M12-3 | 시험 | |'
  const fix = '| M12-3 | 고침 | manifest | app/manifest.ts | 없음 | 시험 | |'
  test('M12 꼴의 표면 step-start M12-3 이 막지 않고 줄을 옮기라고 알리며 gate_warning 을 남긴다', () => {
    const root = table([one, review, fix])
    const r = rail(root, 'step-start', 'M12-3')
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /\[표 검사\] 이대로면 닫기 관문이 막습니다\. 지금 표를 고친다:\n  - docs\/plan\/M12\.md M12-2: 기다리는 step M12-3 이\(가\) 표에서 이 줄보다 앞에 없습니다 \(M12-3 줄을 이 줄 위로 옮긴다\)/)
    const w = events(root).find((e) => e.event === 'gate_warning')
    assert.deepEqual([w.target, w.step, w.warnings.length], ['step-start', 'M12-3', 1])
  })
  test('줄 차례가 맞으면 알리지 않는다', () => {
    const root = table([one, fix, review])
    const r = rail(root, 'step-start', 'M12-3')
    assert.equal(r.code, 0, r.err)
    assert.doesNotMatch(r.out, /표 검사/)
    assert.ok(!events(root).some((e) => e.event === 'gate_warning'))
  })
})

describe('마무리 검사 훅: 같은 폴더에서 작업자가 일하는 동안 리더를 붙잡지 않는다', () => {
  const FAIL = "node -e \"console.log('boom'); process.exit(1)\""
  const repo = (workers = [{ step: 'M0-1', terminal: 'term_w1' }]) => {
    const r = makeRepo()
    put(r, '.rail/state.json', st('milestone', 'M0'))
    put(r, '.rail/log.jsonl', workers.map((w) => JSON.stringify({ t: '2026-12-01T00:00:00.000Z', event: 'worker_start', stage: 'milestone', milestone: 'M0', agent: 'claude', role: 'feature', ...w })).join('\n') + '\n')
    put(r, 'src/a.mjs', `작업자가 고치는 중 ${Math.random()}\n`)
    return r
  }
  const stop = (r, term) => runHook('stop-check.mjs', { hook_event_name: 'Stop', cwd: r, stop_hook_active: false, session_id: 'sess-1' }, { RAIL_STOP_CHECK_CMD: FAIL, ORCA_TERMINAL_HANDLE: term })
  const passed = (r) => events(r).filter((e) => e.event === 'hook_passed')
  test('리더 세션(다른 창, 또는 Orca 밖)은 검사 없이 통과하고 hook_passed 를 작업자 묶음마다 한 번 남긴다', () => {
    const r = repo()
    const first = stop(r, 'term_leader')
    assert.equal(first.code, 0)
    assert.match(first.stderr, /같은 폴더에서 작업자\(M0-1\)가 일하는 중이라 검사하지 않고 멈춤을 통과시킨다/)
    assert.equal(stop(r, 'term_leader').code, 0)
    assert.equal(stop(r, '').code, 0, 'Orca 밖 리더(창 번호 없음)도 리더로 본다')
    assert.deepEqual(passed(r).map((e) => [e.hook, e.reason, e.workers]), [['stop-check', 'worker-busy', ['M0-1']]])
    assert.ok(!events(r).some((e) => e.event === 'hook_held'))
  })
  test('작업자 세션 자신(열린 작업자의 창)의 멈춤은 지금처럼 붙잡는다', () => {
    const r = repo()
    const res = stop(r, 'term_w1')
    assert.equal(res.code, 2)
    assert.match(res.stderr, /boom/)
    assert.equal(passed(r).length, 0)
  })
  test('작업자가 닫혔거나, worktree 에서 일하거나, 이 폴더가 rail/<step> 브랜치(작업자 worktree)면 지금처럼 붙잡는다', () => {
    const done = repo()
    put(done, '.rail/log.jsonl', `${readLog(done)}${JSON.stringify({ t: '2026-12-01T00:05:00.000Z', event: 'worker_closed', stage: 'milestone', milestone: 'M0', step: 'M0-1', terminal: 'term_w1' })}\n`)
    assert.equal(stop(done, 'term_leader').code, 2)
    assert.equal(stop(repo([{ step: 'M0-1', terminal: 'term_w1', worktree: '/elsewhere/rail-M0-1', branch: 'rail/M0-1' }]), 'term_leader').code, 2)
    const wt = repo()
    git(wt, 'checkout', '-q', '-b', 'rail/M0-2')
    assert.equal(stop(wt, 'term_other').code, 2)
  })
})
const readLog = (r) => readFileSync(path.join(r, '.rail/log.jsonl'), 'utf8')
