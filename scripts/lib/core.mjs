// 공용 도움 함수: 저장소 경로, 파일 읽기, 출력과 실패, git, 날짜·돈 형식. 다른 레일 모듈을 가져오지 않는다.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WIN, childEnv } from '../../hooks/lib.mjs'

// 저장소는 RAIL_ROOT, 없으면 이 파일(<저장소>/.rail/bin/lib/core.mjs)에서 세 단계 위다. 레일 명령은 저장소 맨 위에서 부른다.
export const ROOT = path.resolve(process.env.RAIL_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'))
export const RAIL_CMD = 'node .rail/bin/rail.mjs'
export const F = {
  state: path.join(ROOT, '.rail/state.json'),
  log: path.join(ROOT, '.rail/log.jsonl'),
  sheet: path.join(ROOT, 'docs/PLAN.md'),
  claude: path.join(ROOT, 'CLAUDE.md'),
  decisions: path.join(ROOT, 'docs/decisions'),
  scenes: path.join(ROOT, 'docs/scenes'),
  plan: path.join(ROOT, 'docs/plan'),
  config: path.join(ROOT, '.rail/config.json'),
  installed: path.join(ROOT, '.rail/installed.json'),
  railDoc: path.join(ROOT, 'docs/RAIL.md'),
  rehearsal: path.join(ROOT, '.rail/rehearsal'),
  check: path.join(ROOT, '.rail/check')
}
// ---------- 파일 읽고 쓰기 ----------
export const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n') : null)
export const now = () => new Date().toISOString()
// 사람이 읽는 날짜는 이 컴퓨터의 지역 날짜로 쓴다(YYYY-MM-DD).
export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
// 자식 명령의 환경(node --test 밖처럼)과 Windows 여부는 훅과 같은 것을 쓴다(hooks/lib.mjs).
export { WIN, childEnv }
export const lastLines = (text, n) =>
  String(text ?? '')
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(-n)

export function gitIn(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return { ok: r.status === 0, out: r.stdout ?? '' }
}
export const isGitTop = () => {
  const r = gitIn(['rev-parse', '--show-toplevel'])
  return r.ok && path.resolve(r.out.trim()) === fs.realpathSync.native(ROOT)
}
export function walk(dir, rel = '') {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), r))
    else if (e.isFile()) out.push(r)
  }
  return out
}
export const out = (s) => process.stdout.write(s + '\n')
export const fail = (s, code = 1) => {
  process.stderr.write(s + '\n')
  process.exit(code)
}
// 답 앞뒤의 따옴표를 걷는다(답 예를 따옴표째 붙여 넣는 일이 있었다). 뒤 따옴표는 앞을 걷었거나 짝이 없을 때만 걷는다.
export function unquote(text) {
  const t = String(text).trim()
  const head = t.replace(/^["'“”‘’]+\s*/, '')
  const both = head.replace(/\s*["'“”‘’]+$/, '')
  return head !== t || !/["'“”‘’]/.test(both) ? both.trim() : head
}
// 답 첫머리의 화자 표시("조정자(주인 위임): …")를 떼어 { by, t } 로 준다. 판정은 그 뒤 첫머리로만 한다.
export function speaker(text) {
  const t = unquote(text)
  const m = t.match(/^(주인|조정자|리더)[^:：\n]{0,20}[:：]\s*/)
  return { by: m?.[1] ?? null, t: m ? unquote(t.slice(m[0].length)) : t }
}
// 사람 답의 값: allow(허락)·deny(거절)·hold(보류). 명시 값(answer --value)이 먼저이고, 없으면 첫 절(첫 마침표·쉼표·줄바꿈·— 앞)의 첫머리 낱말로만 정한다.
// 첫 절에 부정이 섞이면("A 말고 B", "허락하지 않음") 정하지 않고, 문장 중간 낱말로 뒤집지 않는다. q 의 보기 가운데 "시험 고치"가 적힌 보기의 기호(A 등) 답도 허락이다.
export const VALUE_KO = { allow: '허락', deny: '거절', hold: '보류' }
export function answerValue(text, q = '', given) {
  if (given) return Object.keys(VALUE_KO).find((k) => [k, VALUE_KO[k]].includes(String(given).trim())) ?? null
  const head = speaker(text).t.split(/[.,!?;。\n—]/)[0].trim()
  if (/^(?:거절|아니|안\s*(?:돼|되|됨|해)|하지\s*마|다른\s*방법|no(?![a-z]))/i.test(head)) return 'deny'
  if (/^(?:보류|아직|미정|나중|잠깐|모르)/.test(head)) return 'hold'
  if (/않|말(?:고|아|자)|마(?:세요|라)|없|아니|안\s*(?:돼|되|됨|됩|해|함|할)|못|불가|거절|다른\s*방법/.test(head)) return null
  const k = head.match(/^([A-Z])(?![\w-])/i)?.[1].toUpperCase()
  const picked = !!k && String(q).split(/(?:^|[\s(/·,])(?=[A-Z][\s).:：])/).some((p) => p.startsWith(k) && /^[A-Z][\s).:：]/.test(p) && /시험\s*고치/.test(p))
  return picked || /^(?:허락|고쳐|고치|진행|네|예|응|맞|좋|그래|해|ok|yes)/i.test(head) ? 'allow' : null
}
export const usd = (n) => `$${(Number(n) || 0).toFixed(2)}`
export const clock = (iso) => {
  const d = new Date(iso)
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
export const strList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : null)
