// Orca CLI 부르기를 한 곳에 모은다. ORCA_CLI_COMMAND 가 있으면 그것을 부른다(시험의 가짜 orca).
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { loadConfig } from './config.mjs'
import { WIN, lastLines, strList } from './core.mjs'

// Windows 에서 경로·확장자 없는 이름('orca')이 실제로 어느 파일인지 찾는다: PATH 폴더마다 PATHEXT 순서로 처음 잡히는 것(cmd 가 찾는 순서). 없으면 null.
export function resolveWin(bin, PATH = process.env.PATH ?? '', PATHEXT = process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD', exists = fs.existsSync) {
  if (/[\\/]/.test(bin) || path.win32.extname(bin)) return null
  for (const d of PATH.split(';')) for (const x of PATHEXT.split(';')) if (d && x && exists(path.win32.join(d, bin + x))) return path.win32.join(d, bin + x)
  return null
}
const found = new Map()

export function orca(args, timeout = 90_000) {
  const name = process.env.ORCA_CLI_COMMAND || 'orca'
  if (WIN && !found.has(name)) found.set(name, resolveWin(name))
  // 실제 파일이 orca.exe(.com)면 셸 없이 그 파일을 바로 부른다(cmd 용 ^ 가 exe 에는 글자 그대로 넘어간다). .cmd·.bat 이거나 못 찾으면 이름 그대로 cmd 를 거친다.
  const bin = /\.(exe|com)$/i.test(found.get(name) ?? '') ? found.get(name) : name
  const o = { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 }
  // .mjs 가짜 orca 는 node 로 부른다(Windows 는 #! 줄을 읽지 않는다).
  const r = /\.m?js$/.test(bin) ? spawnSync(process.execPath, [bin, ...args], o) : WIN && !/\.(exe|com)$/i.test(bin) ? viaCmd(bin, args, o) : spawnSync(bin, args, o)
  let json = null
  try {
    json = JSON.parse(r.stdout)
  } catch {}
  const ok = r.status === 0 && !r.error && json?.ok !== false
  const why = r.error?.message ?? (json?.error ? (typeof json.error === 'string' ? json.error : json.error.message ?? JSON.stringify(json.error)) : null) ?? (lastLines(r.stderr || r.stdout, 3).join(' / ') || `종료 코드 ${r.status}`)
  return { ok, json, text: `${r.stdout ?? ''}\n${r.stderr ?? ''}`, error: ok ? null : why }
}

// Windows 의 Orca 명령이 배치 파일(orca.cmd)이면 셸 없이는 부를 수 없다. cmd 를 거치되 인자는 cmd 가 다시 읽지 못하게 막고
// (cross-spawn 과 같은 방식: 배치 파일이 %* 로 한 번 더 읽으므로 두 번 막는다), cmd 가 자르는 줄바꿈 든 --body 는 표준 입력(--body-file -)으로 보낸다.
const META = /([()\][%!^"`<>&|;, *?])/g
function viaCmd(bin, args, o) {
  const i = args.indexOf('--body')
  const input = i >= 0 && /[\r\n]/.test(args[i + 1]) ? args[i + 1] : undefined
  if (input !== undefined) args = [...args.slice(0, i), '--body-file', '-', ...args.slice(i + 2)]
  const arg = (a) => `"${String(a).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`.replace(META, '^^^$1')
  const line = [bin.replace(META, '^$1'), ...args.map(arg)].join(' ')
  return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { ...o, input, windowsVerbatimArguments: true })
}

export const SETTLED = new Set(['succeeded', 'failed', 'cancelled', 'canceled', 'released', 'abandoned', 'stopped', 'settled'])
// worker-show 결과가 끝난 일인가.
export const isSettled = (show) => Boolean(show?.ok && (show.json?.result?.stage === 'settled' || SETTLED.has(show.json?.result?.state)))

// 이 세션이 Orca 의 끝나지 않은 작업자인가: 이 창(ORCA_TERMINAL_HANDLE, 구조화 세션은 structworker_…)이 worker-list 의 끝나지 않은 작업자 창이면. 창 변수가 없거나 알아내지 못하면 아니다.
export const isOrcaWorker = (h = process.env.ORCA_TERMINAL_HANDLE, list = h ? orca(['orchestration', 'worker-list', '--terminal-state', 'active', '--json'], 15_000) : null) => Boolean(list?.ok && (list.json?.result?.workers ?? []).some((w) => w?.terminal === h && !SETTLED.has(w.state)))
// 작업자인 리더의 사람 질문을 Orca 의 정식 기다림으로도 올린다(조정자에게 가고 답은 우편으로 온다). 레일 기록은 그 전에 남았다.
// 끝 한 줄: coordinatorMay 의 start(step 표 시작 승인)·test-edit(잠긴 시험 고치기 허락)만 조정자가 답해도 된다(둘을 함께 묻으면 둘 다 있어야). 그 밖은 늘 주인 판단이다.
export function askOrca(q, kind, options, h = process.env.ORCA_TERMINAL_HANDLE) {
  if (!isOrcaWorker(h)) return ''
  const what = [kind === 'approve' && /^이대로 시작할까요/.test(q) && 'start', !['scene', 'decide', 'interview'].includes(kind) && /RAIL_ALLOW_TEST_EDIT|시험\s*고치/.test(q) && /\bM\d+-[\w-]+/.test(q) && 'test-edit'].filter(Boolean)
  const tag = what.length && what.every((x) => (strList(loadConfig().coordinatorMay) ?? []).includes(x)) ? '[조정자가 답해도 됩니다]' : '[주인 판단이 필요합니다. 주인의 말을 그대로 전해 주세요]'
  const r = orca(['orchestration', 'ask', '--question', `${q.replace(/\s*\n\s*/g, ' / ')} ${tag}`, ...(typeof options === 'string' && options.trim() ? ['--options', options] : []), '--json'], 30_000)
  return r.ok ? '\n[Orca] 조정자에게도 물었습니다. 턴을 끝내라, 답은 Orca 우편으로 온다. 오면 answer "<답 그대로>" --via 조정자 로 남겨라(조정자가 스스로 정한 답이면 --by 조정자도).' : `\n[경고] Orca 에 질문을 올리지 못했습니다(${r.error}). 레일 기록은 남았습니다.`
}
// 레일 기록에서는 열린 작업자가 Orca 쪽에서 이미 끝났는가(깨우기 교착 막기).
// 끝났으면 { how } 를, 아직이거나 알 수 없으면(orca 가 없거나 실패) null 을 준다. null 이면 부르는 쪽은 지금처럼 busy 로 둔다.
// 알림은 보통 곧바로 리더를 깨우므로, 띄운 지 ASK_AFTER_MIN 분이 지난 작업자만 묻는다(next 마다 orca 를 부르지 않게).
export const ASK_AFTER_MIN = 5
export function finishedInOrca(w) {
  if (typeof w?.dispatch !== 'string' || !w.dispatch || !(Date.now() - Date.parse(w.t) > ASK_AFTER_MIN * 60_000)) return null
  const show = orca(['orchestration', 'worker-show', '--dispatch', w.dispatch, '--json'], 15_000)
  if (!show.ok) return null
  const r = show.json?.result ?? {}
  if (isSettled(show)) return { how: `state ${r.state ?? '?'}, stage ${r.stage ?? '?'}` }
  if (typeof r.runId !== 'string') return null
  const box = orca(['orchestration', 'inbox', '--terminal', `run:${r.runId}`, '--json'], 15_000)
  const msgs = box.ok && Array.isArray(box.json?.result?.messages) ? box.json.result.messages : []
  return msgs.some((m) => m?.type === 'worker_done' && m.handled === false && m.payload?.dispatchId === w.dispatch) ? { how: `run 우편함에 안 읽은 worker_done` } : null
}
