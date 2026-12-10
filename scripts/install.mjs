#!/usr/bin/env node
// 레일을 레포 하나에 설치·업데이트한다: node scripts/install.mjs [대상 레포], 또는 npm link 뒤 그 레포 폴더에서 rail-install. 대상을 안 주면 지금 폴더. Node 내장 모듈만 쓰고 셸 명령을 부르지 않는다(macOS·Windows 같은 명령).
// 레일 파일(.rail/bin, .rail/hooks, .claude/skills/rail*)은 늘 새로 쓰되 레포가 덧붙인 줄은 알리고 .rail/install-removed.md 에 남기며, 시작 틀은 없을 때만 만든다. 상태·기록·기획서는 건드리지 않는다.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadState, readEvents } from './lib/state.mjs'
import { openWorkers } from './lib/workers.mjs'
import { dirty as uncommitted } from './lib/worktree.mjs'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// exec 형식(args 가 있으면 셸을 거치지 않음): Windows 에서 훅이 Git Bash 로 돌든 PowerShell 로 돌든 경로 자리표시자가 한 인자로 그대로 간다.
const HOOK = (file, ...args) => ({ type: 'command', command: 'node', args: [`\${CLAUDE_PROJECT_DIR}/.rail/${file}`, ...args] })
// 레일 훅: 사건마다 [matcher, 명령, 시간 상한(초)].
export const RAIL_HOOKS = {
  SessionStart: [[null, HOOK('bin/rail.mjs', 'status', '--hook'), 10], ['compact', HOOK('bin/rail.mjs', 'status', '--hook', '--compact'), 10]],
  PreToolUse: [['Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell', HOOK('hooks/guard-tests.mjs'), 30]],
  Stop: [[null, HOOK('hooks/stop-check.mjs'), 400]],
  PreCompact: [[null, HOOK('hooks/pre-compact.mjs'), 30]]
}
// 명령 허용: Bash·PowerShell 도구마다, 경로를 / 로 쓰든 \ 로 쓰든.
export const RAIL_ALLOW = ['Bash', 'PowerShell'].flatMap((t) => [`${t}(node .rail/bin/rail.mjs *)`, `${t}(node .rail\\bin\\rail.mjs *)`])
// 레일 훅: 지금의 exec 형식(args)도, 옛 셸 문자열(command)도 알아본다.
const isRail = (h) => /\.rail[\\/](?:bin|hooks)[\\/]/.test([h?.command, ...(Array.isArray(h?.args) ? h.args : [])].join(' '))
// Windows 에서 Claude Code 가 쓸 Git Bash 가 보이는가: CLAUDE_CODE_GIT_BASH_PATH, PATH 의 git.exe 옆 bin\bash.exe 나 bash.exe(System32 의 WSL 것 빼고), 흔한 설치 자리.
export function hasGitBash(env = process.env) {
  const dirs = (env.PATH ?? env.Path ?? '').split(';').filter((d) => d && !/system32/i.test(d))
  const at = [env.CLAUDE_CODE_GIT_BASH_PATH, ...dirs.flatMap((d) => [path.join(d, 'bash.exe'), path.join(d, '..', 'bin', 'bash.exe')]), ...['ProgramFiles', 'ProgramW6432', 'LOCALAPPDATA'].map((k) => env[k] && path.join(env[k], k === 'LOCALAPPDATA' ? 'Programs' : '', 'Git', 'bin', 'bash.exe'))]
  return at.some((f) => f && fs.existsSync(f))
}
export const GIT_BASH_WARNING = `\n!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!\n[레일 설치 경고] Git Bash 를 찾지 못했습니다. Git for Windows 를 깔기를 권합니다: 없으면 Claude Code 가 Bash 도구 대신 PowerShell 을 씁니다.\n레일은 그대로 설치했고 시험 잠금은 PowerShell 명령도 보지만, 그 판정은 Bash 쪽보다 거칩니다. 이미 깔았다면 settings.json 의 env 에 CLAUDE_CODE_GIT_BASH_PATH(bash.exe 경로)를 적으세요.\n!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!\n`
// 실제 경로(심볼릭 링크·Windows junction 을 풀고 대소문자도 맞춘 것). 없는 경로는 그대로.
const real = (f) => {
  try {
    return fs.realpathSync.native(f)
  } catch {
    return path.resolve(f)
  }
}
const list = (dir, rel = '') => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(path.join(dir, e.name), `${rel}${e.name}/`) : [`${rel}${e.name}`])) : [])

// 설치할 파일: [원본 절대 경로, 대상 상대 경로]. 레일 파일(틀 다섯·docs/RAIL.md 포함, 늘 새로 씀)과 없을 때만 만드는 시작 틀(설정·CLAUDE.md)로 나눈다.
const SEED_ONLY = ['.rail/config.json', 'CLAUDE.md']
function plan() {
  const tpl = list(path.join(SRC, 'templates')).filter((f) => f !== '.gitignore').map((f) => [path.join(SRC, 'templates', f), f])
  const own = [
    ...list(path.join(SRC, 'scripts')).filter((f) => f !== 'install.mjs').map((f) => [path.join(SRC, 'scripts', f), `.rail/bin/${f}`]),
    ...list(path.join(SRC, 'hooks')).filter((f) => f.endsWith('.mjs')).map((f) => [path.join(SRC, 'hooks', f), `.rail/hooks/${f}`]),
    ...list(path.join(SRC, 'skills')).map((f) => [path.join(SRC, 'skills', f), `.claude/skills/${f}`]),
    ...tpl.filter(([, rel]) => !SEED_ONLY.includes(rel))
  ]
  return { own, seed: tpl.filter(([, rel]) => SEED_ONLY.includes(rel)) }
}
// .claude/settings.json 의 hooks 에서 레일 훅만 빼고 다시 넣는다. 다른 훅과 설정은 그대로 둔다.
export function mergeSettings(s) {
  const out = { ...s, hooks: { ...(s.hooks ?? {}) }, permissions: { ...(s.permissions ?? {}) } }
  for (const [event, entries] of Object.entries(out.hooks)) {
    const kept = (Array.isArray(entries) ? entries : []).map((e) => ({ ...e, hooks: (e.hooks ?? []).filter((h) => !isRail(h)) })).filter((e) => e.hooks.length)
    if (kept.length) out.hooks[event] = kept
    else delete out.hooks[event]
  }
  for (const [event, rows] of Object.entries(RAIL_HOOKS))
    out.hooks[event] = [...(out.hooks[event] ?? []), ...rows.map(([matcher, h, timeout]) => ({ ...(matcher ? { matcher } : {}), hooks: [{ ...h, timeout }] }))]
  const allow = Array.isArray(out.permissions.allow) ? out.permissions.allow : []
  out.permissions.allow = [...allow, ...RAIL_ALLOW.filter((r) => !allow.includes(r))]
  return out
}

// 이미 레일을 쓰는 레포에서 일이 진행 중인가: 커밋 안 된 변경(레일 기록 빼고), 열린 작업자. 레일의 판정 함수를 그대로 부른다. 막을 까닭 글, 없으면 null.
function busy(T) {
  const files = uncommitted(T, true)
  if (files.length) return `커밋 안 된 변경이 ${files.length}개 있습니다:\n${files.slice(0, 5).map((f) => `  ${f}`).join('\n')}${files.length > 5 ? `\n  … 외 ${files.length - 5}개` : ''}\n먼저 커밋하거나 치운 뒤 다시 치세요.`
  let st = { closed: [] }
  try {
    st = loadState(path.join(T, '.rail/state.json'))
  } catch {}
  const n = openWorkers(st, readEvents(path.join(T, '.rail/log.jsonl'))).length
  return n ? `작업자 ${n}명이 도는 중입니다. 끝난 뒤 다시 치세요.` : null
}
// 레포가 레일 파일에 덧붙인 줄: 지금 파일에 있고 새 판에도 지난 설치 판의 원본(base)에도 없는 줄. base 를 모르면(null) 새 판에 없는 줄. 줄바꿈(CRLF)·줄 끝 빈칸·빈 줄은 보지 않는다.
const lines = (s) => s.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).filter(Boolean)
export const addedLines = (now, next, base, known = new Set([...lines(next), ...lines(base ?? '')])) => [...new Set(lines(now))].filter((l) => !known.has(l))
export const BACKUP = '.rail/install-removed.md'
export const COMMIT_HINT = '레일 업데이트는 따로 커밋하세요: git add .rail .claude docs/RAIL.md CLAUDE.md .gitignore 를 한 뒤 git commit -m "rail 업데이트"'

// force: 진행 중 검사(busy)를 건너뛴다. 사람이 알고 밀어붙일 때만.
export function install(target, { force = false } = {}) {
  const T = path.resolve(target)
  if (!fs.existsSync(T) || !fs.statSync(T).isDirectory()) throw new Error(`대상 폴더가 없습니다: ${T}`)
  if (real(T) === real(SRC)) throw new Error(`여기는 레일 원본 폴더입니다(${T}). 레일을 깔 제품 레포 폴더로 가서 다시 치세요.`)
  if (!fs.existsSync(path.join(T, '.git'))) {
    let top = path.dirname(T)
    while (!fs.existsSync(path.join(top, '.git')) && path.dirname(top) !== top) top = path.dirname(top)
    throw new Error(fs.existsSync(path.join(top, '.git')) ? `${T} 는 git 레포의 하위 폴더입니다. 레포 맨 위 폴더(${top})에서 다시 치세요.` : `${T} 는 git 레포가 아닙니다. 제품 레포 폴더에서 치거나, 먼저 git init 하세요.`)
  }
  // 아무것도 쓰기 전에 settings.json 을 읽고 합쳐 본다. 깨졌으면 반쯤 깔린 레포를 남기지 않고 멈춘다.
  const sf = path.join(T, '.claude/settings.json')
  let settings
  try {
    const s = fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8').replace(/^\uFEFF/, '')) : {}
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('맨 바깥이 { } 객체가 아닙니다')
    settings = mergeSettings(s)
  } catch (e) {
    throw new Error(`settings.json 을 읽지 못했습니다: ${e.message}. 고친 뒤 다시 치세요. (${sf})`)
  }
  const used = ['.rail/installed.json', '.rail/state.json'].some((f) => fs.existsSync(path.join(T, f)))
  const why = used && !force && busy(T)
  if (why) throw new Error(`${T} 에서 레일 일이 진행 중이라 업데이트하지 않았습니다. ${why}\n알고도 밀어붙이려면 --force 를 붙이세요.`)
  const changed = []
  const write = (rel, body) => {
    const f = path.join(T, rel)
    const old = fs.existsSync(f) ? fs.readFileSync(f) : null
    if (old && Buffer.compare(old, Buffer.from(body)) === 0) return
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, body)
    changed.push(`${old ? '바꿈' : '새로'} ${rel}`)
  }
  let prev = {}
  try {
    prev = JSON.parse(fs.readFileSync(path.join(T, '.rail/installed.json'), 'utf8'))
  } catch {}
  const git = (...a) => spawnSync('git', a, { cwd: SRC, encoding: 'utf8' })
  const commit = git('rev-parse', '--short', 'HEAD').stdout?.trim() || null
  // 덮어쓰기 전에 레포가 덧붙인 줄을 찾는다. 지난 설치 판의 원본과 견주고, 그 원본을 못 읽으면 새 판과만 견주되 코드(.mjs)는 판마다 바뀐 줄이 쏟아지므로 보지 않는다.
  const { own, seed } = plan()
  const removed = []
  for (const [src, rel] of own) {
    const [f, body] = [path.join(T, rel), fs.readFileSync(src)]
    if (fs.existsSync(f) && !fs.readFileSync(f).equals(body)) {
      const b = prev.commit && git('show', `${prev.commit}:${path.relative(SRC, src).split(path.sep).join('/')}`)
      const lost = b?.status === 0 || !rel.endsWith('.mjs') ? addedLines(fs.readFileSync(f, 'utf8'), body.toString(), b?.status === 0 ? b.stdout : null) : []
      if (lost.length) removed.push({ rel, lines: lost })
    }
    write(rel, body)
  }
  if (removed.length) fs.appendFileSync(path.join(T, BACKUP), `\n## ${new Date().toISOString()} 레일 ${commit ?? '(커밋 모름)'} 설치가 지운 줄\n${removed.map((r) => `\n### ${r.rel}\n${r.lines.join('\n')}\n`).join('')}`), changed.push(`남김 ${BACKUP}`)
  for (const [src, rel] of seed) if (!fs.existsSync(path.join(T, rel))) write(rel, fs.readFileSync(src))
  // 지난 설치에 있었는데 이번 레일에 없는 파일은 지운다.
  const now = own.map(([, rel]) => rel)
  for (const rel of (prev.files ?? []).filter((r) => !now.includes(r) && fs.existsSync(path.join(T, r)))) fs.rmSync(path.join(T, rel)), changed.push(`지움 ${rel}`)
  const gi = path.join(T, '.gitignore')
  const have = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8').replace(/\r\n/g, '\n') : ''
  const add = fs.readFileSync(path.join(SRC, 'templates/.gitignore'), 'utf8').replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim() && !have.split('\n').includes(l))
  if (add.length) write('.gitignore', `${have}${have && !have.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`)
  write('.claude/settings.json', JSON.stringify(settings, null, 2) + '\n')
  const dirty = commit ? Boolean(git('status', '--porcelain').stdout?.trim()) : null
  if (changed.length || prev.commit !== commit || prev.dirty !== dirty) write('.rail/installed.json', JSON.stringify({ commit, dirty, at: new Date().toISOString(), files: now }, null, 2) + '\n')
  return { target: T, changed, commit, dirty, removed }
}

// 직접 실행됐나: npm link 의 심볼릭 링크나 Windows .cmd 껍데기로 부르면 argv[1] 이 링크 경로라, 양쪽을 실제 경로로 풀어(real) 비교한다.
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  try {
    const args = process.argv.slice(2)
    const r = install(args.find((a) => a !== '--force') ?? process.cwd(), { force: args.includes('--force') })
    process.stdout.write(`[레일 설치] ${r.target} — 레일 ${r.commit ?? '(커밋 모름)'}${r.dirty ? ' (커밋 안 된 변경 있음)' : ''}\n${r.changed.length ? r.changed.map((c) => `  ${c}`).join('\n') : '  바뀐 파일 없음'}\n`)
    if (process.platform === 'win32' && !hasGitBash()) process.stdout.write(GIT_BASH_WARNING)
    if (r.removed.length) process.stdout.write(`[알림] 이 레포가 레일 파일에 덧붙인 줄을 새 판으로 덮어 지웠습니다(${BACKUP} 에 남김). 계속 쓸 줄은 레일이 덮어쓰지 않는 CLAUDE.md 의 "이 레포에서 배운 규칙" 절(파일별 규칙이면 .claude/rules/)로 옮기세요.\n${r.removed.map((x) => `  ${x.rel}\n${x.lines.map((l) => `    ${l}`).join('\n')}`).join('\n')}\n`)
    if (!/되돌리기 어려운 일/.test(fs.readFileSync(path.join(r.target, 'CLAUDE.md'), 'utf8'))) process.stdout.write(`[알림] CLAUDE.md 에 "되돌리기 어려운 일" 줄이 없습니다. 이 줄이 없으면 급한 장애 때도 리더가 되돌리기 전에 묻습니다. 아래 줄을 CLAUDE.md 에 더하고 빈칸을 채우세요:\n  ${fs.readFileSync(path.join(SRC, 'templates/CLAUDE.md'), 'utf8').split(/\r?\n/).find((l) => l.includes('되돌리기 어려운 일'))}\n`)
    if (r.changed.length) process.stdout.write(`${COMMIT_HINT}\n`)
    const gone = (what) => `${what} 읽지 않으니 지워도 됩니다`
    for (const [re, what] of [[/"budget"\s*:/, gone('예산 규칙(autonomy.budget)은 빠졌습니다. 그 칸은')], [/"(?:codexRoles|workerModels)"\s*:\s*[[{][^\]}]*"(?:test|impl|review)"/, gone('옛 역할(test·impl·review)은 빠졌습니다. codexRoles·workerModels 의 그 이름은')], [/"insurance"\s*:\s*\[(?![^\]]*stop:same_failure)/, '보험 기본값에 stop:same_failure(같은 실패 반복 차단기)가 더해졌습니다. config 의 insurance 에도 더하면 빼기 후보에 오르지 않습니다'], [/"insurance"\s*:\s*\[(?![^\]]*stop:human)/, '보험 기본값에 stop:human(질문이 열린 동안 사람 답 없이 넘어가지 않게 하는 멈춤)이 더해졌습니다. config 의 insurance 에도 더하면 빼기 후보에 오르지 않고 끌 수 없습니다']]) if (re.test(fs.readFileSync(path.join(r.target, '.rail/config.json'), 'utf8'))) process.stdout.write(`[알림] 이 판에서 ${what}.\n`)
  } catch (e) {
    process.stderr.write(`[레일 설치 실패] ${e.message}\n`)
    process.exit(1)
  }
}
