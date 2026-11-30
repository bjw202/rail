// 알고 감수하고 닫기(2026-11-30, hbo-tube M9 회고): 장면 "안 됨" 뒤 주인이 고치지 않기로 한 결정 답(kind decide)이 있고 그 사이
// step-start 가 없으면 같은 리허설로 장면 판정을 한 번 더 받는다(첫 안 됨은 기록에 남음). 결정 없이 다시 적기는 거절.
// 빼기 후보: 리뷰 기록에 must 가 있던 마일스톤에서 review-must 는 후보가 아니다.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { events, planDoc, put, rail, state, tmp } from './helpers.mjs'

const HEAD = '| step | 맡는 쪽 | 할 일 | 고쳐도 되는 파일 | 기다리는 step | 완료 기준 | 상태 |\n|---|---|---|---|---|---|---|\n'
const ok = (r) => assert.equal(r.code, 0, r.err + r.out)
const log = (root) => readFileSync(path.join(root, '.rail/log.jsonl'), 'utf8')
const next = (root) => JSON.parse(rail(root, 'status', '--json').out).next
const scenes = (root) => events(root).filter((e) => e.event === 'scene_check').map((e) => [e.result, e.note])
const DQ = 'D-27: "You get away" 가 "away" 부터 들리는 것을 어떻게 할까요? ① 음성 인식으로 바로잡기 ② 앞 0.6초부터 ③ 그대로 두기'
// check 단계, 리허설 모두 통과, 장면 질문에 "안 됨"을 받은 저장소.
function failed() {
  const root = tmp('railacc-')
  put(root, '.rail/config.json', '{}')
  put(root, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'check', milestone: 'M0', step: null, closed: [], gates: { scene_checked: {} } }))
  put(root, 'docs/PLAN.md', planDoc([['M0']]))
  put(root, 'docs/plan/M0.md', `# M0\n\n${HEAD}| M0-1 | 기능 | 인사 | src/a.mjs | 없음 | 기준 | ✅ 끝(2026-11-30) 됨 |\n`)
  put(root, '.rail/rehearsal/M0/result.json', JSON.stringify({ items: [{ id: '0', check: '오늘 빌드', result: 'pass', saw: '오늘 빌드 11-30', shot: '0.png' }] }))
  put(root, '.rail/rehearsal/M0/0.png', 'png')
  ok(rail(root, 'rehearsal-record', 'M0'))
  ok(rail(root, 'ask', '--scene'))
  ok(rail(root, 'answer', '안 됨. 본 것: 웃음소리는 안 멈췄지만 또 away 부터 나온다'))
  return root
}

describe('알고 감수하고 닫기', () => {
  test('안 됨 → 결정 질문 "그대로 두기" 답 → 같은 리허설로 다시 묻고 "됨" 이 적힌다. 첫 안 됨은 기록에 남고, 질문에 고치지 않기로 한 것이 보인다', () => {
    const root = failed()
    assert.match(next(root), /고칠지 정하지 않았으면 고칠 안과 "그대로 두기"를 ask "D-xx: …" --kind decide 로 묻는다/)
    ok(rail(root, 'ask', DQ, '--kind', 'decide'))
    ok(rail(root, 'answer', '3'))
    assert.match(next(root), /주인 결정 답 "3" — 고치지 않기로 했으면 .*ask --scene/)
    const asked = rail(root, 'ask', '--scene')
    ok(asked)
    assert.match(asked.out, /고치지 않기로 한 것: D-27: "You get away" 가 "away" 부터 들리는 것을 어떻게 할까요 → 답 "3"/)
    assert.match(next(root), /사람의 장면 답 기다리기/)
    ok(rail(root, 'answer', '됨. 본 것: 웃음소리 줄 안 멈춤, 잘림은 D-27 그대로'))
    const sc = state(root).gates.scene_checked.M0
    assert.equal(sc.result, 'pass')
    assert.deepEqual(sc.accepted, { fail: '웃음소리는 안 멈췄지만 또 away 부터 나온다', decide: '3' })
    assert.deepEqual(scenes(root).map(([r]) => r), ['fail', 'pass'], '첫 안 됨은 사건 기록에 남는다')
    assert.match(next(root), /^M0 를 닫습니다/)
    assert.equal(rail(root, 'scene', 'M0', '--result', 'pass', '--note', '또').code, 1, '판정은 질문 하나에 한 줄')
  })

  test('결정 답 없이(또는 결정이 아닌 질문의 답만으로) 다시 판정 적기·다시 묻기는 거절한다', () => {
    const root = failed()
    const direct = rail(root, 'scene', 'M0', '--result', 'pass', '--note', '다시 보니 됨')
    assert.equal(direct.code, 1)
    assert.match(direct.err, /판정이 이미 적혀 있습니다 \(fail\).*고치지 않기로 했으면 그 결정을 ask "D-xx: …" --kind decide/)
    assert.equal(rail(root, 'ask', '--scene').code, 1)
    ok(rail(root, 'ask', '그냥 다시 물어도 될까요?', '--kind', 'approve'))
    ok(rail(root, 'answer', '네'))
    const again = rail(root, 'ask', '--scene')
    assert.equal(again.code, 1)
    assert.match(again.err, /고치지 않기로 한 결정 답\(--kind decide\)이 있을 때뿐입니다/)
    assert.deepEqual(scenes(root).map(([r]) => r), ['fail'])
  })

  test('결정 답 뒤에 step-start 가 있었으면(고치기 시작함) 다시 적기를 받지 않는다. 고치기로 했으면 reopen 이 지금처럼 판정을 걷는다', () => {
    const root = failed()
    ok(rail(root, 'ask', DQ, '--kind', 'decide'))
    ok(rail(root, 'answer', '1'))
    put(root, '.rail/log.jsonl', `${log(root)}${JSON.stringify({ t: new Date().toISOString(), event: 'step_start', stage: 'milestone', milestone: 'M0', step: 'M0-2' })}\n`)
    assert.equal(rail(root, 'scene', 'M0', '--result', 'pass', '--note', '됨').code, 1)
    ok(rail(root, 'reopen'))
    assert.equal(state(root).gates.scene_checked.M0, undefined)
  })
})

describe('빼기 후보: 리뷰 must', () => {
  const T = (n) => new Date(Date.UTC(2026, 10, 30, 0, n)).toISOString()
  function root(must) {
    const r = tmp('railaccu-')
    put(r, '.rail/config.json', '{}')
    put(r, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'done', milestone: null, closed: ['M8', 'M9', 'M10'] }))
    put(r, '.rail/log.jsonl', ['M8', 'M9', 'M10'].map((m, i) => JSON.stringify({ t: T(i), event: 'milestone_closed', stage: 'check', milestone: m })).join('\n') + '\n')
    for (const [m, k] of Object.entries(must)) put(r, `.rail/review/${m}-9.json`, JSON.stringify({ must: Array.from({ length: k }, (_, i) => ({ what: `w${i}`, fixed: `${m}-10 abc1234` })), nice: [] }))
    return JSON.parse(rail(r, 'usage', '--json').out)
  }
  test('막은 일이 없어도 그 마일스톤 리뷰 기록에 must 가 있었으면 후보가 아니고 "찾음n" 으로 센다(hbo-tube M9 must 5·M10 must 4)', () => {
    const u = root({ M9: 5, M10: 4, M100: 0 })
    assert.ok(!u.candidates.list.includes('review-must'), u.candidates.list.join(','))
    const rm = u.parts.find((p) => p.id === 'review-must')
    assert.deepEqual(['M8', 'M9', 'M10'].map((m) => [rm.by[m].blocked, rm.by[m].found]), [[0, 0], [0, 1], [0, 1]])
  })
  test('리뷰 기록이 없거나 must 가 모두 0 이면 예전처럼 후보다', () => {
    assert.ok(root({}).candidates.list.includes('review-must'))
    assert.ok(root({ M8: 0, M9: 0 }).candidates.list.includes('review-must'))
  })
})
