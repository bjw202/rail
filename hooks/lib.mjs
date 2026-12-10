// 두 가드 훅이 함께 쓰는 도우미: 표준 입력 JSON 읽기와 git 호출. 내장 모듈만 쓴다.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function readStdinJson() {
  return new Promise((resolve) => {
    let raw = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => (raw += chunk))
    process.stdin.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'))
      } catch {
        resolve({})
      }
    })
    process.stdin.on('error', () => resolve({}))
  })
}

// git 명령 하나를 돌려 {ok, out}을 준다. 실패해도 던지지 않는다.
export function git(cwd, args, opts = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts })
  return { ok: r.status === 0, out: r.stdout ?? '' }
}

// 비교용 경로. Windows 에서는 Git Bash 꼴(/c/, /cygdrive/c/, /mnt/c/)을 C:\ 로 바꾸고, 8.3 짧은 이름과 대소문자를
// 실제 경로로 푼다(realpath). 없는 파일은 있는 가장 가까운 상위 폴더까지만 풀고 나머지를 붙인다.
export const WIN = process.platform === 'win32'
export const caseKey = (s) => (WIN ? s.toLowerCase() : s)
const drive = (p) => (WIN ? p.replace(/^\/(?:cygdrive\/|mnt\/)?([a-z])(?=\/|$)/i, '$1:/') : p)
export function canonPath(...parts) {
  const p = path.resolve(...parts.map(drive))
  try {
    return realpathSync.native(p)
  } catch {
    return path.dirname(p) === p ? p : path.join(canonPath(path.dirname(p)), path.basename(p))
  }
}

// 저장소 맨 위 폴더. git 저장소가 아니면 null.
export function repoRoot(cwd) {
  const r = git(cwd, ['rev-parse', '--show-toplevel'])
  return r.ok ? canonPath(r.out.trim()) : null
}

// 저장소 기준 상대 경로(cwd 에서 p). 슬래시로 쓰고 Windows 에서는 소문자로 맞춘다(같은 꼴로 비교하려고).
export function toRepoRel(root, cwd, p) {
  return caseKey(path.relative(root, canonPath(cwd, p)).split(path.sep).join('/'))
}

// 잠글 시험 경로인가: tests/**, test/**, fixtures/**(사람이 넣은 시험지), .rail/check/<step>/**(잠긴 재현과 그 도우미, 이름과 상관없이), **/__tests__/**, **/*.test.*, **/*.spec.*
// .rail/check 의 재현은 시험 고치기 허락으로 열리지 않고(worker start 가 허락 파일에서 뺀다), 바꾸는 길은 rail.mjs retire(물리기) 하나다.
export function isTestPath(rel) {
  const parts = rel.split('/')
  if (parts[0] === 'tests' || parts[0] === 'test' || parts[0] === 'fixtures' || (parts[0] === '.rail' && parts[1] === 'check' && parts.length > 3)) return true
  if (parts.includes('__tests__')) return true
  return /\.(test|spec)\./.test(parts[parts.length - 1] ?? '')
}

// rail.mjs: 설치된 레포에서는 .rail/hooks 옆의 .rail/bin, 레일 저장소 안에서는 hooks 옆의 scripts.
export const RAIL_BIN = ['bin', 'scripts'].map((d) => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', d, 'rail.mjs')).find(existsSync) ?? null
// 자식 명령은 부모가 node --test 안이어도 독립된 실행이어야 한다. 레일을 부를 때는 저장소를 RAIL_ROOT 로 준다.
export function childEnv(root = null) {
  const env = { ...process.env, ...(root ? { RAIL_ROOT: root, RAIL_NO_TOUCH: '1' } : {}) }
  delete env.NODE_TEST_CONTEXT
  return env
}
// 훅이 한 일을 레일 사건 기록에 남긴다(부품이 얼마나 쓰이는지 세려고). rail.mjs log 를 불러 같은 잠금을 쓴다.
// 레일 저장소(.rail/ 가 있음)일 때만 남기고, 기록이 실패하거나 늦어도 훅의 판정은 바꾸지 않는다.
export function railLog(root, event, data) {
  try {
    if (!existsSync(path.join(root, '.rail')) || !RAIL_BIN) return
    spawnSync(process.execPath, [RAIL_BIN, 'log', event, JSON.stringify(data)], { env: childEnv(root), encoding: 'utf8', timeout: 5000 })
  } catch {
    // 기록하지 못해도 훅은 하던 대로 한다.
  }
}
// Orca 방식으로 뜬 작업자는 환경 변수(RAIL_ALLOW_TEST_EDIT)를 받지 못한다. 이 창(ORCA_TERMINAL_HANDLE)이 레일 기록의 닫히지 않은 작업자이고 worker start 가
// 시험 고치기 허락을 붙였으면 그 파일 목록(판정은 worker start 가 이미 했다). 기록은 이 폴더 것을 먼저, 이 창의 worker_start 가 없으면 같은 저장소의 다른 worktree 것을 본다
// (리더가 worktree 에서 돌 수 있어 메인 폴더 기록만 볼 수 없다. 창 핸들은 하나뿐이라 맞는 기록도 하나다).
export function grantedTests(root, h = process.env.ORCA_TERMINAL_HANDLE) {
  const lines = (f) => { try { return readFileSync(f, 'utf8').split('\n') } catch { return [] } }
  for (const dir of h ? [root, ...(git(root, ['worktree', 'list', '--porcelain']).out.match(/^worktree .+$/gm) ?? []).map((l) => l.slice(9))] : []) {
    let [w, seen] = [null, false]
    for (const l of lines(path.join(dir, '.rail/log.jsonl'))) {
      const e = (() => { try { return JSON.parse(l) } catch { return {} } })()
      if (e.event === 'worker_start' && e.terminal === h) [w, seen] = [e, true]
      else if (e.event === 'worker_closed' && e.step === w?.step) w = null
    }
    if (seen) return w?.test_edit && Array.isArray(w.test_files) ? w.test_files : []
  }
  return []
}
