// 장면 질문과 답, 장면 확인, 장면 리허설, 되돌림.
import fs from 'node:fs'
import path from 'node:path'
import { deferredText } from './check.mjs'
import { autonomyOn } from './config.mjs'
import { F, fail, now, out, read, speaker } from './core.mjs'
import { fixLines } from './docs.mjs'
import { askOrca } from './orca.mjs'
import { partOff, partSkipped } from './parts.mjs'
import { staleList, staleText } from './stale.mjs'
import { appendLog, loadState, readEvents, saveState } from './state.mjs'
import { verifyStatus } from './verify.mjs'

// ---------- 장면 질문과 답 ----------
// 리허설이 본 실제 숫자 한 줄: 0번(오늘 빌드인가)이 아닌 첫 통과 항목, 없으면 본 것이 있는 첫 항목.
export function sceneExample(st) {
  let list = []
  try {
    list = JSON.parse(read(path.join(F.rehearsal, st.milestone, 'result.json')) ?? '{}').items ?? []
  } catch {}
  const has = (it) => typeof it?.saw === 'string' && it.saw.trim()
  const pick = list.find((it) => String(it?.id) !== '0' && it?.result === 'pass' && has(it)) ?? list.find(has) ?? st.gates.rehearsed?.[st.milestone]?.failed?.[0]
  return pick?.saw?.trim() || '<화면에서 본 숫자나 글자>'
}
export function sceneQuestion(st) {
  const rh = st.gates.rehearsed?.[st.milestone]
  const head = rh ? `리허설 결과(${shotCount(st.milestone)}, 통과 ${rh.pass}/${rh.total}, 폴더 .rail/rehearsal/${st.milestone}/)를 보시고` : '장면 점검표대로 직접 해 보시고'
  const sl = staleList(st)
  const tail = sl.length ? `\n이번 마일스톤에서 에이전트 판정으로 고친 시험 ${sl.length}건입니다. "됨"이면 이 목록도 승인한 것으로 남깁니다. 목록에 문제가 있으면 "안 됨"과 그 줄을 알려 주세요:\n${staleText(sl)}` : ''
  const acc = accepted(st)
  return `${head} 됨/안 됨과 본 것 한 줄을 함께 알려 주세요. 답 예: "됨. 본 것: ${sceneExample(st)}"${tail}${deferredText(st.milestone, st)}${acc ? `\n고치지 않기로 한 것: ${acc.q.split(/[?？]/)[0].slice(0, 80)} → 답 "${acc.text}"` : ''}`
}
// 장면 판정 보류: 마지막 리허설 기록·되돌림 뒤 마지막 장면 답이 보류면 그 답(판정 대기로 닫지도 않는다, queue.mjs pendingClose).
export function held(st) {
  const e = readEvents().findLast((x) => x.milestone === st.milestone && ((x.event === 'human_answer' && x.kind === 'scene') || ['rehearsal_recorded', 'milestone_reopened'].includes(x.event)))
  return e?.verdict === 'hold' ? e : null
}
// 알고 감수하기: 지금 판정이 "안 됨"이고 그 뒤 주인의 결정 답(kind decide)이 있고 사이에 step-start 가 없으면 그 답. 장면 판정을 한 번 더 받는다.
export function accepted(st, ev = readEvents().filter((e) => e.milestone === st.milestone)) {
  const after = st.gates.scene_checked?.[st.milestone]?.result === 'fail' ? ev.slice(ev.findLastIndex((e) => e.event === 'scene_check' && !e.milestone_judged) + 1) : []
  return after.some((e) => e.event === 'step_start') ? null : (after.findLast((e) => e.event === 'human_answer' && e.kind === 'decide') ?? null)
}
// 리허설 폴더의 증거 파일을 종류별로 센다(항목 수가 아니다. 항목 수를 "스크린샷 N장"으로 적어 여러 번 틀렸다). 사진과 이름(확장자 뺀 부분)이 같은 글은 그 사진의 설명이라 글로 세지 않는다.
export function shotCount(id, dir = path.join(F.rehearsal, id)) {
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : []
  const [stem, pics] = [(f) => f.replace(/\.[^.]*$/, ''), names.filter((f) => /\.(png|jpe?g|gif|webp)$/i.test(f))]
  return `사진 ${pics.length}장, 글 ${names.filter((f) => /\.(txt|log)$/i.test(f) && !pics.some((p) => stem(p) === stem(f))).length}개`
}
// 사람 답에서 판정(pass/fail/hold)과 본 것을 가른다. 판정은 화자 표시 뒤 첫머리 낱말로만 본다. "본 것:" 뒤가 있으면 그것, 없으면 판정 낱말 뒤의 말.
export function parseSceneAnswer(text) {
  const t = speaker(text).t
  const HOLD = /^(?:보류|아직(?!\s*안)|미정|hold(?![a-z]))\S*/i
  const FAIL = /^(?:안\s*(?:됨|됐|돼|되)\S*|실패\S*|틀렸\S*|fail(?![a-z])|no(?![a-z]))/i
  const PASS = /^(?:됨|됐\S*|돼\S*|되었\S*|통과\S*|확인\S*|좋\S*|맞\S*|pass(?![a-z])|ok(?![a-z])|yes(?![a-z])|네(?=$|[\s.,!])|예(?=$|[\s.,!]))/i
  const [h, f, p] = [t.match(HOLD), t.match(FAIL), t.match(PASS)]
  const hit = h ?? f ?? p
  const verdict = h ? 'hold' : f ? 'fail' : p ? 'pass' : null
  const rest = hit ? t.slice(hit[0].length) : t
  const m = t.match(/본\s*것\s*[:：]\s*([\s\S]*)$/)
  const seen = (m ? m[1] : rest).replace(/^[\s.,!~。·:：\-–—]+/, '').replace(/\s+/g, ' ').trim()
  return { verdict, seen }
}
// 본 것이 비었는가: 판정 낱말과 "추천대로·그대로·고치자·9번" 같은 지시 말뿐이면 본 것이 아니다.
export const bareSeen = (s) => !parseSceneAnswer(s ?? '').seen.replace(/추천대로|그대로|고치\S*|고쳐\S*|다시|주세요|\d+\s*번|[^\p{L}\p{N}]/gu, '')
export function answerScene(st, ask, text, waitSec, given, who = {}) {
  const [a, g] = [parseSceneAnswer(text), given ? parseSceneAnswer(given).verdict : null]
  if (given && !g) fail('사용법: answer "<사람의 답>" --value 됨|안 됨|보류', 2)
  // 앞 답에서 받은 것과 합친다(되물은 질문의 답). 지시 말뿐인 답("추천대로")은 본 것으로 받지 않는다.
  const verdict = g ?? a.verdict ?? ask.verdict ?? null
  const seen = [a.seen, ask.seen].find((x) => x && !bareSeen(x)) ?? ''
  appendLog('human_answer', st, { q: ask.q, kind: 'scene', text, wait_sec: waitSec, verdict, seen: seen || null, ...who })
  // 안 됨은 본 것이 없어도 한 번에 적는다(판정은 한 줄). 본 것이 필요하면 고침 step-start 의 주인 기기 증거 관문이 짚는다.
  if (!verdict || (verdict === 'pass' && !seen)) {
    const ex = sceneExample(st)
    const q = !verdict
      ? `됨인지 안 됨인지를 본 것과 함께 알려 주세요. 답 예: "됨. 본 것: ${seen || ex}"`
      : `됨으로 받았습니다. 화면에서 본 것 한 줄을 알려 주세요. 답 예: "본 것: ${ex}"`
    st.human_ask = { q, kind: 'scene', at: now(), milestone: st.milestone, follow_up: true, ...(verdict ? { verdict } : {}), ...(seen ? { seen } : {}), ...(ask.stale ? { stale: ask.stale } : {}) }
    saveState(st)
    appendLog('human_ask', st, { q, kind: 'scene', follow_up: true })
    out(`[다시 묻기] 답에 ${!verdict ? '판정(됨/안 됨)' : '본 것'}이 없습니다. 사람에게 한 번만 더 물으세요:\n${q}${askOrca(q, 'scene')}`)
    return
  }
  st.human_ask = null
  st.waiting_for = 'none'
  saveState(st)
  // 보류("아직 됨으로 닫지 않음")는 판정을 적지 않고 질문만 닫는다. 다음 할 일은 status 가 보류로 알린다(held).
  out(`[답 기록] 기다린 시간 ${waitSec}초 · 판정 ${{ pass: '됨', fail: '안 됨', hold: '보류(판정을 적지 않음. 고칠 것이 있으면 reopen 으로 되돌려 고치고 다시 리허설, 그대로 다시 물을 때만 ask --scene)' }[verdict]} · 본 것: ${seen || '없음'}`)
  if (verdict !== 'hold') recordScene(st, st.milestone, verdict, seen, ask.stale)
}

export function cmdScene({ pos, flags }) {
  const id = pos[0]
  const st = loadState()
  if (!['pass', 'fail'].includes(flags.result)) fail('사용법: scene <Mx> --result pass|fail --note "느낀 점 한 줄"', 2)
  if (!flags.note?.trim()) fail('사람의 느낀 점 한 줄(--note)이 필요합니다.')
  // 장면 질문이 열려 있으면 사람 답은 answer 로만 적는다. 중간 답("추천대로")을 판정으로 먼저 적어 같은 판정이 두 줄 되지 않게.
  if (st.human_ask?.kind === 'scene') fail(`장면 질문이 열려 있습니다: "${st.human_ask.q}"\n사람 답은 answer "<답 그대로>" 로 남깁니다(판정과 본 것은 스크립트가 가르고, 모자라면 다시 묻습니다).`)
  recordScene(st, id, flags.result, flags.note.trim())
}
// stale: 장면 질문이 보인 판정 시험 목록의 건수. "됨"이면 그 목록도 승인한 것으로 남긴다(닫기 관문이 본다).
export function recordScene(st, id, result, note, stale = 0) {
  // 판정 대기 목록(닫힌 뒤 기다리는 것)이나 안 됨으로 판정된 닫힌 마일스톤은 지금 단계와 상관없이 받는다. 리허설·검증은 닫을 때 봤다.
  const late = st.gates.scene_pending?.[id] ?? (st.closed.includes(id) && st.gates.scene_checked?.[id]?.result === 'fail' ? st.gates.scene_checked[id] : null)
  if (late) {
    // 대기 기록에 붙은 판정 시험 목록은 판정이 바뀌어도(안 됨 → 고친 뒤 됨) 따라간다. "됨"이면 목록도 승인으로 남긴다.
    const sl = late.stale ?? late.stale_lines ?? []
    st.gates.scene_checked[id] = { result, note, at: now(), ...(late.rehearsal ? { rehearsal: late.rehearsal } : {}), late: true, ...(sl.length ? { stale_lines: sl } : {}), ...deviceNeed(st, id, result, note, late.rehearsal) }
    delete st.gates.scene_pending?.[id]
    saveState(st)
    appendLog('scene_check', st, { milestone_judged: id, ...st.gates.scene_checked[id] })
    if (sl.length && result === 'pass') appendLog('stale_approved', st, { milestone_judged: id, n: sl.length, lines: sl.map(({ file, line, step }) => ({ file, line, step })) })
    return out(`[장면 확인] ${id} ${result} (판정 대기에서)${result === 'fail' ? '. 자율 모드는 멈춥니다. 사람과 고칠 것을 정해 지금 표에 고칠 줄을 더하세요.' : ''}`)
  }
  if (st.stage !== 'check' || id !== st.milestone) fail(`장면 확인은 "check" 단계의 현재 마일스톤(${st.milestone})에서만 기록합니다.`)
  const acc = accepted(st)
  if (st.gates.scene_checked[id] && !acc) fail(`${id} 의 판정이 이미 적혀 있습니다 (${st.gates.scene_checked[id].result}). 판정은 질문 하나에 한 줄입니다. 사람이 판정을 바꿨으면 reopen 뒤 다시 확인합니다. 안 됨을 고치지 않기로 했으면 그 결정을 ask "D-xx: …" --kind decide 로 묻고 답을 남긴 뒤 ask --scene 으로 다시 묻습니다.`)
  const problems = sceneProblems(st, true)
  if (problems.length) {
    appendLog('gate_blocked', st, { target: 'scene', problems, back: st.stage })
    fail(`[관문] ${id} 의 장면 확인을 기록할 수 없습니다. 빠진 것:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  }
  appendLog('gate_passed', st, { target: 'scene' })
  const rh = st.gates.rehearsed?.[id]
  st.gates.scene_checked[id] = { result, note, at: now(), ...(rh ? { rehearsal: { pass: rh.pass, total: rh.total } } : {}), ...(stale ? { stale } : {}), ...deviceNeed(st, id, result, note, rh), ...(acc ? { accepted: { fail: st.gates.scene_checked[id].note, decide: acc.text } } : {}) }
  saveState(st)
  appendLog('scene_check', st, st.gates.scene_checked[id])
  if (stale && result === 'pass') appendLog('stale_approved', st, { n: stale, lines: staleList(st).map(({ file, line, step }) => ({ file, line, step })) })
  out(`[장면 확인] ${id} ${result}`)
  if (result === 'fail') out(`안 됨으로 기록했습니다. 고치면 reopen 으로 step 진행 단계로 되돌리고 고칠 step 을 표에 더하세요. 고치지 않기로 하면 결정 질문(--kind decide)의 답 뒤 같은 리허설로 ask --scene.${'device' in st.gates.scene_checked[id] ? ` ${DEVICE_HINT}` : ''}`)
}

// ---------- 주인 기기 증거 ----------
// 기계 확인(리허설이 있으면 모두 통과)이 못 잡은 "안 됨"인데 본 것이 비었으면, 그때 "본 것:" 든 고침 줄 수를 device 로 남기고, 그 수가 늘어야 고치는 step 을 연다("진단" 줄은 먼저). 기계가 잡은 실패는 그 재현이 곧 증거다.
const seenCount = (st, id) => fixLines().flatMap((s) => s.lines).filter((l) => [id, st.milestone].some((x) => new RegExp(`\\b${x}\\b`).test(l)) && /본\s*것\s*[:：]\s*[^\s)]/.test(l)).length
const deviceNeed = (st, id, result, note, rh) => (result === 'fail' && (!rh || rh.pass === rh.total) && bareSeen(note) ? { device: seenCount(st, id) } : {})
const DEVICE_HINT = '기계 확인은 모두 통과했는데 주인이 "안 됨"이라 했고 주인 기기에서 본 것이 없습니다. 고치기 전에 주인에게 그 기기에서 볼 짧은 확인(주소·누를 곳·보거나 들을 것)을 묻거나 진단 줄(맡는 쪽 "진단")을 먼저 열고, 본 것(주인 말 그대로·진단 숫자·영상 경로·들린 낱말)을 기획서 그 장면에 "- 고침(<Mx>, 본 것: …): …" 줄로 적습니다'
export function deviceProblems(st, row) {
  const f = readEvents().findLast((e) => e.event === 'scene_check')
  const id = f?.milestone_judged ?? f?.milestone
  if (/진단/.test(row.role) || !f || !('device' in f) || (id !== st.milestone && !/고침/.test(row.role)) || seenCount(st, id) > f.device) return []
  return [`${id}: ${DEVICE_HINT}`]
}

// 사람 장면 확인 앞의 관문: 바깥 정답 검증기(있으면)와 장면 리허설 기록.
export function sceneProblems(st, log = false) {
  const p = [...verifyStatus(st, log).problems]
  const need = !st.gates.rehearsed?.[st.milestone]
  if (need && partOff('rehearsal')) {
    if (log) partSkipped('rehearsal', st, { where: 'scene' })
  } else if (need)
    p.push(`${st.milestone} 의 장면 리허설 기록이 없습니다 (리허설 작업자가 .rail/rehearsal/${st.milestone}/result.json 을 쓰고 rehearsal-record ${st.milestone})`)
  return p
}

// 장면 리허설 기록: .rail/rehearsal/Mx/result.json 의 항목마다 통과/실패, 본 것 한 줄, 스크린샷 파일이 있어야 한다.
export function cmdRehearsalRecord({ pos }) {
  const id = pos[0]
  const st = loadState()
  if (!id) fail('사용법: rehearsal-record <Mx>', 2)
  if (st.stage !== 'check' || id !== st.milestone) fail(`리허설은 "check" 단계의 현재 마일스톤(${st.milestone})에서만 기록합니다.`)
  const dir = path.join(F.rehearsal, id)
  const rel = `.rail/rehearsal/${id}/result.json`
  let doc = null
  try {
    doc = JSON.parse(read(path.join(dir, 'result.json')) ?? 'null')
  } catch {}
  const problems = []
  const list = Array.isArray(doc?.items) ? doc.items : []
  if (!list.length) problems.push(`${rel} 에 items 가 없습니다 ({"items":[{"id","check","result":"pass|fail","saw","shot"}]})`)
  list.forEach((it, i) => {
    const name = `항목 ${it?.id ?? i + 1}`
    if (!['pass', 'fail'].includes(it?.result)) problems.push(`${name}: result 는 pass 또는 fail 입니다`)
    if (typeof it?.saw !== 'string' || !it.saw.trim()) problems.push(`${name}: 본 것 한 줄(saw)이 없습니다`)
    const shot = typeof it?.shot === 'string' && it.shot.trim() ? path.resolve(dir, it.shot) : null
    if (!shot || !shot.startsWith(dir + path.sep) || !fs.existsSync(shot)) problems.push(`${name}: 스크린샷(shot) 파일이 .rail/rehearsal/${id}/ 안에 없습니다`)
  })
  if (problems.length) {
    appendLog('gate_blocked', st, { target: 'rehearsal-record', problems, back: st.stage })
    fail(`[리허설] ${id} 를 기록할 수 없습니다. 빠진 것:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  }
  appendLog('gate_passed', st, { target: 'rehearsal-record' })
  const failed = list.filter((it) => it.result === 'fail').map((it) => ({ id: String(it.id), check: it.check ?? '', saw: it.saw, ...(it.judge === 'taste' ? { judge: 'taste' } : {}) }))
  const rec = { total: list.length, pass: list.length - failed.length, failed, at: now() }
  st.gates.rehearsed = { ...(st.gates.rehearsed ?? {}), [id]: rec }
  saveState(st)
  appendLog('rehearsal_recorded', st, { file: rel, total: rec.total, pass: rec.pass, failed })
  out(`[리허설] ${id} 통과 ${rec.pass}/${rec.total}, ${shotCount(id)}`)
  for (const f of failed) out(`  실패 ${f.id}: ${f.check} — 본 것: ${f.saw}`)
  if (failed.length) out(selfFix(st).ok ? `사람에게 묻기 전에 스스로 고칩니다 (reopen --self-fix, ${selfFix(st).n + 1}/${SELF_FIX_MAX}).` : '사람에게는 실패 항목을 먼저 보여 줍니다.')
}

// 스스로 고치기: 자율 모드에서 리허설 실패가 모두 기계로 가릴 수 있는 항목(judge 가 taste 가 아님)이면 마일스톤마다 2번까지 사람에게 묻기 전에 고친다.
export const SELF_FIX_MAX = 2
export function selfFix(st) {
  const failed = st.gates.rehearsed?.[st.milestone]?.failed ?? []
  const n = readEvents().filter((e) => e.event === 'milestone_reopened' && e.milestone === st.milestone && e.self_fix).length
  return { n, ok: autonomyOn() && failed.length > 0 && failed.every((f) => f.judge !== 'taste') && n < SELF_FIX_MAX }
}

export function cmdReopen({ flags }) {
  const st = loadState()
  if (st.stage !== 'check') fail('reopen 은 장면 확인(check) 단계에서만 씁니다.')
  const sf = flags['self-fix'] ? selfFix(st) : null
  if (sf && !sf.ok) fail(`[스스로 고치기] 할 수 없습니다: 리허설 실패가 없거나, 취향·판단 항목(judge taste)이 있거나, 이미 ${SELF_FIX_MAX}번 했습니다. 사람에게 장면 질문을 하세요 (ask --scene).`)
  const failed = sf ? st.gates.rehearsed[st.milestone].failed : null
  delete st.gates.scene_checked[st.milestone]
  if (st.gates.rehearsed) delete st.gates.rehearsed[st.milestone]
  st.stage = 'milestone'
  saveState(st)
  appendLog('milestone_reopened', st, sf ? { self_fix: sf.n + 1, failed } : {})
  out(`[되돌림] ${st.milestone} 를 step 진행 단계로 되돌렸습니다${sf ? ` (스스로 고치기 ${sf.n + 1}/${SELF_FIX_MAX})` : ''}. 고칠 step 을 표에 더하세요.`)
}
