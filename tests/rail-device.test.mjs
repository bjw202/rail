// 진단 먼저 (2026-11-29, hbo-tube M6·M8 회고): ① 기계 확인이 모두 통과한 장면의 빈 "안 됨"은 주인 기기에서 본 것 없이 고치지 않음
// ② 판정을 다시 묻는 중간 답이 판정으로 먼저 적히지 않음(판정은 한 줄) ③ 닫기 안내에 장면마다 고친 횟수.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { bareSeen } from '../scripts/lib/scene.mjs'
import { events, planDoc, put, rail, state, tmp } from './helpers.mjs'

const HEAD = '| step | 맡는 쪽 | 할 일 | 고쳐도 되는 파일 | 기다리는 step | 완료 기준 | 상태 |\n|---|---|---|---|---|---|---|\n'
const DONE = '| M0-1 | 기능 | 인사 | src/a.mjs | 없음 | 기준 | ✅ 끝(2026-11-29) 됨 |'
const ok = (r) => assert.equal(r.code, 0, r.err + r.out)
const item = (id, result) => ({ id, check: `항목 ${id}`, result, saw: `본 숫자 ${id}`, shot: `${id}.png` })
// check 단계, 리허설 기록까지 마친 저장소. failed 면 리허설 항목 하나가 실패(기계가 잡음).
function checkStage({ failed = false, plan = planDoc([['M0']]) } = {}) {
  const root = tmp('raildev-')
  put(root, '.rail/config.json', JSON.stringify({ railVersion: '2.9' }))
  put(root, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'check', milestone: 'M0', step: null, closed: [], gates: { scene_checked: {} } }))
  put(root, 'docs/PLAN.md', plan)
  put(root, 'docs/plan/M0.md', `# M0\n\n${HEAD}${DONE}\n`)
  const items = [item('0', 'pass'), item('1', failed ? 'fail' : 'pass')]
  put(root, '.rail/rehearsal/M0/result.json', JSON.stringify({ items }))
  for (const it of items) put(root, `.rail/rehearsal/M0/${it.shot}`, 'png')
  ok(rail(root, 'rehearsal-record', 'M0'))
  ok(rail(root, 'ask', '--scene'))
  return root
}
// 안 됨 뒤 되돌리고 고침 줄·진단 줄을 표에 더한다.
function addRows(root, reopen = true) {
  if (reopen) ok(rail(root, 'reopen'))
  put(root, 'docs/plan/M0.md', `# M0\n\n${HEAD}${DONE}\n| M0-2 | 고침 | 소리 고침 | src/a.mjs | 없음 | 기준 | |\n| M0-3 | 진단 | 폰 진단 판 | src/diag.mjs | 없음 | 기준 | |\n`)
}
const addSeen = (root, line) => put(root, 'docs/PLAN.md', readFileSync(path.join(root, 'docs/PLAN.md'), 'utf8').replace('- 착수 전: 없음', `- 착수 전: 없음\n${line}`))
const scenes = (root) => events(root).filter((e) => e.event === 'scene_check')

describe('① 주인 기기 증거 관문', () => {
  test('리허설 모두 통과 뒤 빈 "안 됨": 한 번에 안 됨으로 적고, 고침 step-start 는 본 것이 적힐 때까지 막는다. 진단 줄은 먼저 열린다', () => {
    const root = checkStage()
    const r = rail(root, 'answer', '안 됨')
    ok(r)
    assert.doesNotMatch(r.out, /다시 묻기/, '안 됨은 본 것을 다시 묻지 않고 적는다')
    assert.match(r.out, /기계 확인은 모두 통과했는데 주인이 "안 됨"이라 했고 주인 기기에서 본 것이 없습니다/)
    assert.deepEqual([state(root).gates.scene_checked.M0.result, state(root).gates.scene_checked.M0.device], ['fail', 0])
    ok(rail(root, 'reopen'))
    assert.match(JSON.parse(rail(root, 'status', '--json').out).next, /^고칠 줄 더하기 — .*\. 먼저: M0: 기계 확인은 모두 통과했는데/)
    addRows(root, false)
    const blocked = rail(root, 'step-start', 'M0-2')
    assert.equal(blocked.code, 1)
    assert.match(blocked.err, /M0: 기계 확인은 모두 통과했는데 .*주인 기기에서 본 것이 없습니다.*진단 줄\(맡는 쪽 "진단"\)을 먼저/)
    assert.ok(events(root).some((e) => e.event === 'gate_blocked' && e.target === 'device-seen' && e.step === 'M0-2'))
    ok(rail(root, 'step-start', 'M0-3'))
    addSeen(root, '- 고침(M0, 본 것: 폰에서 0:20 을 누르니 "away" 부터 들림, 진단 판 늦음 0.5초): 앞 여유')
    ok(rail(root, 'step-start', 'M0-2'))
  })

  test('안 됨 전에 이미 있던 "본 것:" 고침 줄은 증거로 세지 않는다(그 뒤 새로 적어야 연다)', () => {
    const root = checkStage({ plan: planDoc([['M0']]).replace('- 착수 전: 없음', '- 착수 전: 없음\n- 고침(M0, 본 것: 첫 보고 "소리가 늦다"): 앞 여유 0.6초') })
    ok(rail(root, 'answer', '안 됨. 본 것: 추천대로'))
    assert.equal(state(root).gates.scene_checked.M0.device, 1)
    addRows(root)
    assert.equal(rail(root, 'step-start', 'M0-2').code, 1)
    addSeen(root, '- 고침(M0, 본 것: 주인 영상 .rail/device/M0.mp4 — 0:21 에 첫 낱말 잘림): 다시')
    ok(rail(root, 'step-start', 'M0-2'))
  })

  test('주인 판정에 본 것이 들어 있으면 바로 연다', () => {
    const root = checkStage()
    ok(rail(root, 'answer', '안 됨. 본 것: 문장 끝이 살짝 잘리고, 다음 문장에 끝머리가 나온다'))
    assert.equal('device' in state(root).gates.scene_checked.M0, false)
    addRows(root)
    ok(rail(root, 'step-start', 'M0-2'))
  })

  test('리허설이 실패를 잡은 장면(맥에서 재현됨)의 빈 "안 됨"에는 걸지 않는다', () => {
    const root = checkStage({ failed: true })
    ok(rail(root, 'answer', '안 됨'))
    assert.equal('device' in state(root).gates.scene_checked.M0, false)
    addRows(root)
    ok(rail(root, 'step-start', 'M0-2'))
  })

  test('판정 대기로 닫은 마일스톤의 빈 "안 됨"(밤샘 자율): 지금 마일스톤의 고침 줄만 막고 다른 줄은 그대로 연다', () => {
    const root = tmp('raildevl-')
    put(root, '.rail/config.json', '{}')
    put(root, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'milestone', milestone: 'M1', step: null, closed: ['M0'], gates: { scene_checked: {}, scene_pending: { M0: { at: '2026-11-29T00:00:00.000Z', rehearsal: { pass: 3, total: 3 } } } } }))
    put(root, 'docs/PLAN.md', planDoc([['M0'], ['M1']]))
    put(root, 'docs/plan/M1.md', `# M1\n\n${HEAD}| M1-1 | 기능 | 새 기능 | src/b.mjs | 없음 | 기준 | |\n| M1-2 | 고침 | M0 장면 고침 | src/a.mjs | 없음 | 기준 | |\n`)
    ok(rail(root, 'scene', 'M0', '--result', 'fail', '--note', '안 됨'))
    ok(rail(root, 'step-start', 'M1-1'))
    assert.equal(rail(root, 'step-start', 'M1-2').code, 1)
    addSeen(root, '- 고침(M1, 본 것: 주인 말 "폰에서 눌러도 대문으로 안 감"): 안전장치')
    ok(rail(root, 'step-start', 'M1-2'))
  })

  test('본 것이 비었는가: 판정 낱말·지시 말뿐이면 빈 것, 기기에서 본 말이면 본 것', () => {
    for (const s of ['', '안 됨', '추천대로', '9번 고치자', '고쳐 주세요', '그대로 다시']) assert.equal(bareSeen(s), true, s)
    for (const s of ['way from me 부터 들렸다', '소리 안 남', '문장 끝이 살짝 잘린다', '6번 쉐도잉 멈춤이 늦어 다음 대사가 샘']) assert.equal(bareSeen(s), false, s)
  })
})

describe('② 판정은 한 줄', () => {
  test('"추천대로"는 판정으로 적지 않고 다시 묻는다. 열린 장면 질문 중 scene 명령은 거절하고, 이어 온 답으로 판정 한 줄만 남는다', () => {
    const root = checkStage()
    const r = rail(root, 'answer', '추천대로')
    ok(r)
    assert.match(r.out, /\[다시 묻기\] 답에 판정\(됨\/안 됨\)이 없습니다/)
    assert.doesNotMatch(r.out, /본 것: 추천대로/, '지시 말을 본 것 예시로 되풀이하지 않는다')
    assert.equal(scenes(root).length, 0)
    const direct = rail(root, 'scene', 'M0', '--result', 'fail', '--note', '추천대로 — 안 됨: 1번 고치자')
    assert.equal(direct.code, 1)
    assert.match(direct.err, /장면 질문이 열려 있습니다.*\n사람 답은 answer/)
    ok(rail(root, 'answer', '안 됨. 본 것: 1번 숫자가 0 으로 보임'))
    assert.deepEqual(scenes(root).map((e) => [e.result, e.note]), [['fail', '1번 숫자가 0 으로 보임']])
  })

  test('답으로 판정이 적힌 뒤 scene 명령으로 다시 적지 않는다(hbo-tube M0~M2 의 됨 두 줄)', () => {
    const root = checkStage()
    ok(rail(root, 'answer', '됨. 본 것: 폰에서 2:25 줄 누르니 거기서부터 재생'))
    const again = rail(root, 'scene', 'M0', '--result', 'pass', '--note', '폰에서 2:25 줄 누르니 거기서부터 재생됐다.')
    assert.equal(again.code, 1)
    assert.match(again.err, /판정이 이미 적혀 있습니다 \(pass\)/)
    assert.equal(scenes(root).length, 1)
  })
})

describe('③ 닫기 안내의 고친 횟수', () => {
  // 장면을 이미 됨으로 판정한, 닫기 직전 저장소. S1 에 고침 줄 n 개(마지막이 이번 M0), S2 는 이번에 안 고침.
  function closing(fixes, detail = '') {
    const plan = planDoc([['M0'], ['M1']]).replace('### S2', `${fixes.map((f) => `- 고침(${f}): 고침`).join('\n')}\n### S2`).replace(/(### S2[^\n]*\n)/, '$1- 고침(M9): 옛 고침\n')
    const root = tmp('raildevc-')
    put(root, '.rail/config.json', '{}')
    put(root, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'check', milestone: 'M0', step: null, closed: [], gates: { scene_checked: { M0: { result: 'pass', note: '봤다' } } } }))
    put(root, 'docs/PLAN.md', plan)
    if (detail) put(root, 'docs/scenes/S1.md', detail)
    return JSON.parse(rail(root, 'status', '--json').out).next
  }

  test('이번에 고친 장면마다 지금까지 고친 횟수를 보이고, 3번 이상이면 설계를 다시 볼지 주인에게 묻게 한다', () => {
    const two = closing(['M7, 본 것: a', 'M0-2, 본 것: b'])
    assert.match(two, /고친 횟수\(코드가 셈, 장면의 "- 고침\(" 줄\): S1 2번\. /)
    assert.doesNotMatch(two, /S2 \d번/, '이번에 안 고친 장면은 보이지 않는다')
    assert.doesNotMatch(two, /설계를 다시 볼/)
    // 상세 파일로 옮긴 줄도 세고, 장면과 상세에 같은 줄이 있으면 한 번만.
    const three = closing(['M7, 본 것: a', 'M0-2, 본 것: b'], '# S1\n- 고침(M7, 본 것: a): 고침\n- 고침(M5): 옛 고침\n')
    assert.match(three, /S1 3번\. S1 은\(는\) 3번 이상 고쳤습니다 — 덧대기보다 그 장면 설계를 다시 볼 때인지 주인에게 한 줄 묻는다/)
    assert.doesNotMatch(closing(['M7']), /고친 횟수/, '이번 마일스톤 고침 줄이 없으면 줄이 없다')
  })
})
