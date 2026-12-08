import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Orca 작업자 세션에서 시험을 돌려도 진짜 Orca 에 닿지 않게 한다(ask 가 진짜 조정자에게 묻지 않게). Orca 를 보는 시험은 가짜 orca 와 창 변수를 직접 넘긴다.
for (const k of ['ORCA_TERMINAL_HANDLE', 'ORCA_AGENT_SESSION_ID', 'ORCA_CLI_COMMAND']) delete process.env[k]
const HERE = path.dirname(fileURLToPath(import.meta.url))
export const RAIL = path.resolve(HERE, '../scripts/rail.mjs')
// 작업자 명령의 셸 문법은 플랫폼마다 다르다(workers.mjs agentCommand). 시험은 지금 플랫폼의 꼴을 기대한다.
export const WIN = process.platform === 'win32'
// 허락받은 작업자 명령 앞: 허락에 든 시험 파일만(쉼표로 가름).
export const testEditEnv = (...files) => (WIN ? `$env:RAIL_ALLOW_TEST_EDIT='${files.join(',')}'; ` : `RAIL_ALLOW_TEST_EDIT='${files.join(',')}' `)
export const q = (s) => (WIN ? `'${s.replace(/'/g, "''")}'` : `'${s}'`)
export const HOOKS = path.resolve(HERE, '../hooks')

export function tmp(prefix = 'rail-') {
  return realpathSync.native(mkdtempSync(path.join(tmpdir(), prefix)))
}

export function put(root, rel, text) {
  const f = path.join(root, rel)
  mkdirSync(path.dirname(f), { recursive: true })
  writeFileSync(f, text)
}

export function rail(root, ...args) {
  const r = spawnSync(process.execPath, [RAIL, ...args], { encoding: 'utf8', env: { ...process.env, RAIL_ROOT: root } })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

export const state = (root) => JSON.parse(readFileSync(path.join(root, '.rail/state.json'), 'utf8'))
export const events = (root) =>
  readFileSync(path.join(root, '.rail/log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))

// 기획서(docs/PLAN.md) 한 장. ms: [[마일스톤, 착수 전 D-xx·T-xx ...], ...] 마다 장면 하나. marks: { 'D-01': '결정: 선택함 (A)' }.
export function planDoc(ms = [['M0', 'D-01'], ['M1']], marks = {}, approved = true) {
  const risks = [...new Set(ms.flatMap(([, ...r]) => r))]
  return [
    '# 기획서', approved ? '승인: 2026-11-24' : '',
    '- 누가 무엇을: 나는 기록 파일을 열어 본다', '- 이번엔 어디까지: 목록까지', '- 다음 장면: 파일 하나가 보인다', '- 모양: 한 호흡 · 다시 볼 조건: 기록이 1만 개를 넘으면',
    '## 성공 장면',
    ...ms.flatMap(([id, ...r], i) => [`### S${i + 1} ${id} 장면이 보인다`, '- 자동 확인: node --test', '- 진짜 자료: 없음 — 작은 예제 범위까지만', `- 착수 전: ${r.join(', ') || '없음'}`]),
    '## 첫날 실패 장면', '- 빈 폴더를 열면 아무것도 안 보인다',
    '## 결정과 시험', ...risks.map((d) => `- ${d} 방법 — ${marks[d] ?? (d.startsWith('T') ? '시험: 미실행' : '결정: 미정')}`),
    '## 마일스톤 지도', ...ms.map(([id], i) => `- ${id} ${i ? '기능' : '뼈대'} · 장면 S${i + 1} · 예상 1일`), ''
  ].join('\n')
}
export const GOOD_PLAN = planDoc()
export const DECIDED_PLAN = planDoc(undefined, { 'D-01': '결정: 선택함 (A)' })

// 장면 리허설 기록을 상태에 바로 넣는다(리허설 작업자 없이 장면 확인을 시험할 때).
export function markRehearsed(root, m = 'M0') {
  const s = state(root)
  s.gates.rehearsed = { ...s.gates.rehearsed, [m]: { pass: 1, total: 1, failed: [], at: '2026-11-26T00:00:00.000Z' } }
  writeFileSync(path.join(root, '.rail/state.json'), JSON.stringify(s))
}

export function runHook(script, input, env = {}) {
  const clean = { ...process.env }
  delete clean.RAIL_ALLOW_TEST_EDIT
  delete clean.RAIL_STOP_CHECK_CMD
  const r = spawnSync(process.execPath, [path.join(HOOKS, script)], { input: JSON.stringify(input), encoding: 'utf8', env: { ...clean, ...env } })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr }
}

export function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout
}

// 레일 저장소: git 저장소이고 .rail/config.json 이 있다(훅은 이것이 없으면 아무것도 하지 않는다).
export function railRepo(root = tmp(), config = '{}') {
  git(root, 'init', '-q')
  if (!existsSync(path.join(root, '.rail/config.json'))) put(root, '.rail/config.json', config)
  return root
}

export function makeRepo() {
  const dir = tmp('rail-hook-')
  git(dir, 'init', '-q')
  git(dir, 'config', 'user.email', 'hook@example.com')
  git(dir, 'config', 'user.name', 'hook')
  for (const [f, body] of [
    ['tests/x.test.mjs', 'a\n'],
    ['test/y.mjs', 'b\n'],
    ['fixtures/doc.txt', 'f\n'],
    ['src/a.mjs', 'c\n'],
    ['README.md', 'd\n']
  ]) put(dir, f, body)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'init')
  return dir
}

export function denied(r) {
  if (!r.stdout.trim()) return false
  return JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision === 'deny'
}
