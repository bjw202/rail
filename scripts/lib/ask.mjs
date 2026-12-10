// 사람에게 묻고 답을 받는 명령: ask, answer.
import { VALUE_KO, answerValue, fail, now, out, speaker } from './core.mjs'
import { askOrca } from './orca.mjs'
import { readPlan } from './plan.mjs'
import { accepted, answerScene, sceneProblems, sceneQuestion } from './scene.mjs'
import { staleList } from './stale.mjs'
import { appendLog, loadState, saveState } from './state.mjs'

// ask: 사람에게 묻는 질문 하나를 기록한다. 한 번에 하나다.
// --replace: 열린 질문을 닫고 새 질문을 연다(판이 바뀌어 문구가 달라졌을 때 등). ask_replaced 로 남기고 사람 답으로 세지 않는다.
// --scene: 장면 질문을 이 판이 정한 문구로 만든다(리허설 숫자와 답 예시가 든다). --options: 리더가 Orca 작업자일 때 Orca 질문에 붙일 보기(쉼표로 가름).
export function cmdAsk({ pos, flags }) {
  const st = loadState()
  const scene = flags.scene === true
  if (scene) {
    if (st.stage !== 'check') fail(`장면 질문은 "check" 단계에서만 묻습니다. 지금은 "${st.stage}" 단계입니다.`)
    const p = sceneProblems(st, true)
    if (p.length) fail(`[관문] ${st.milestone} 의 장면 질문을 아직 할 수 없습니다. 빠진 것:\n${p.map((x) => `  - ${x}`).join('\n')}`)
    if (st.gates.scene_checked[st.milestone] && !accepted(st)) fail(`${st.milestone} 의 판정이 이미 적혀 있습니다. 다시 묻는 것은 안 됨 뒤 주인이 고치지 않기로 한 결정 답(--kind decide)이 있을 때뿐입니다. 고치면 reopen.`)
  }
  const q = scene ? sceneQuestion(st) : pos[0]
  if (!q) fail('사용법: ask "<질문>" [--kind interview|approve|decide] [--options "<보기,보기>"] [--replace [--why "<까닭>"]] | ask --scene [--replace]', 2)
  const old = st.human_ask
  if (old && flags.replace !== true)
    fail(`앞 질문에 아직 답이 없습니다: "${old.q}"\n한 번에 질문은 하나입니다. 먼저 answer 로 답을 기록하세요. 질문을 바꿔 물으려면 ask --replace "<새 질문>" (장면 질문은 ask --scene --replace).`)
  const kind = scene ? 'scene' : flags.kind ?? (old ? old.kind : st.stage === 'plan' ? 'interview' : 'other')
  const sameSlot = old && old.kind === 'interview' && kind === 'interview' // 인터뷰 질문을 바꿔 물으면 질문 수는 그대로다
  // 질문 수에 상한은 없다(기획서 판). 멈춤은 rail-plan 스킬의 규칙(더 물어서 바뀔 것을 한 문장으로 말 못 하면 끝)이 정한다.
  if (kind === 'interview' && !sameSlot) st.interview.asked += 1
  const stale = scene ? staleList(st).length : 0
  st.human_ask = { q, kind, at: now(), ...(scene ? { milestone: st.milestone } : {}), ...(stale ? { stale } : {}) }
  st.waiting_for = 'human'
  saveState(st)
  if (old) appendLog('ask_replaced', st, { old: old.q, new: q, why: typeof flags.why === 'string' ? flags.why : null, kind, old_kind: old.kind })
  else appendLog('human_ask', st, { q, kind, n: kind === 'interview' ? st.interview.asked : undefined })
  out(`[${old ? '질문 바꿈' : '질문'}${kind === 'interview' ? ` ${st.interview.asked}${st.interview.asked % 3 ? '' : ' · 이 답을 받으면 지금까지를 되짚어 보인다'}` : ''}] ${q}${askOrca(q, kind, flags.options)}`)
}

// answer: 사람 답을 그대로 남긴다. --value(허락|거절|보류, 장면은 됨|안 됨|보류)가 값이고, 없으면 답 첫머리 낱말로 정한다(core.mjs answerValue).
// --by 는 실제로 정한 이(주인|조정자|리더, 없으면 답 첫머리 화자 표시, 그것도 없으면 적지 않음 = 주인), --via 는 그 답을 전한 이.
export function cmdAnswer({ pos, flags }) {
  const text = pos.join(' ').trim()
  const st = loadState()
  const by = flags.by ?? speaker(text).by
  const usage = '사용법: answer "<사람의 답>" [--value 허락|거절|보류] [--by 주인|조정자|리더] [--via <전한 이>]'
  if (!st.human_ask) fail('기다리는 질문이 없습니다.')
  if (!text || (by && !/^(주인|조정자|리더)$/.test(by))) fail(usage, 2)
  const ask = st.human_ask
  const waitSec = Math.round((Date.now() - Date.parse(ask.at)) / 1000)
  const who = { ...(by ? { by } : {}), ...(typeof flags.via === 'string' ? { via: flags.via } : {}) }
  if (ask.kind === 'scene') return answerScene(st, ask, text, waitSec, flags.value, who)
  const value = answerValue(text, ask.q, flags.value)
  if (flags.value && !value) fail(usage, 2)
  appendLog('human_answer', st, { q: ask.q, kind: ask.kind, text, wait_sec: waitSec, ...(value ? { value } : {}), ...who, ...(ask.kind === 'approve' && /^이대로 시작할까요/.test(ask.q) ? { steps: readPlan(st.milestone)?.rows.map((r) => r.step) } : {}) })
  st.human_ask = null
  st.waiting_for = 'none'
  saveState(st)
  out(`[답 기록] 기다린 시간 ${waitSec}초${value ? ` · 값 ${VALUE_KO[value]}` : ''}`)
  if (!value && /RAIL_ALLOW_TEST_EDIT|시험\s*고치|물[리릴림]/.test(ask.q)) out('[값 없음] 답 첫머리에서 허락·거절·보류를 읽지 못해 허락으로 보지 않습니다. 허락이 필요하면 같은 질문을 다시 묻고, 사람이 허락이라 하면 answer "<답 그대로>" --value 허락')
}
