#!/usr/bin/env node
// PreToolUse 훅: 이미 있는 시험 파일을 Claude 세션이 고치거나 지우지 못하게 막는다.
// "이미 있는" = git 이 추적하는(스테이징 포함) 시험 파일. 새 시험 파일 만들기는 허용한다.
// RAIL_ALLOW_TEST_EDIT=1 이면 모두 통과한다(사람이 손으로 띄운 세션). 파일 목록(쉼표로 가름)이면 그 파일만 통과한다(worker start 가 허락받은 작업자에게 붙인다).
// Orca 방식 작업자는 레일 기록에서 이 창의 허락 파일을 읽는다(lib.mjs grantedTests).
import path from 'node:path'
import { WIN, caseKey, git, grantedTests, isTestPath, railLog, readStdinJson, repoRoot, toRepoRel } from './lib.mjs'

const ALLOW = process.env.RAIL_ALLOW_TEST_EDIT ?? ''
const key = (f) => caseKey(String(f).trim().replace(/\\/g, '/').replace(/^\.\//, ''))
const allowed = new Set(ALLOW.split(',').map(key).filter(Boolean))

const HINT =
  '이미 있는 시험 파일과 fixtures/ 는 작업자가 고치지 않는다. python·node 쪽지로도 쓰지 않는다. 시험이 틀렸다고 보면 고치지 말고 worker_done에 까닭을 적어라(레일 관문 규칙). ' +
  '허락받은 작업자는 허락에 든 파일만 고칠 수 있다. 고쳐야 하면 리더는 사람에게 시험 고치기 허락을 묻는다(step 과 시험 파일 경로, 까닭을 적어).'

// git이 추적하거나 스테이징한 파일 목록(인덱스) 중 pathspec에 맞는 것. Windows 에서는 대소문자를 가리지 않는다(:(icase)).
function tracked(root, spec, literal) {
  const magic = [literal && 'literal', WIN && 'icase'].filter(Boolean).join(',')
  const r = git(root, ['ls-files', '-z', '--', magic ? `:(${magic})${spec}` : spec])
  return r.ok ? r.out.split('\0').filter(Boolean).map(caseKey) : []
}

// 파일 도구(Edit, Write 등)가 가리킨 경로가 잠긴 시험 파일이면 그 상대 경로를 돌려준다.
function lockedFile(root, cwd, filePath) {
  if (!filePath) return null
  const rel = toRepoRel(root, cwd, filePath)
  if (rel.startsWith('..') || path.isAbsolute(rel) || allowed.has(rel)) return null
  if (!isTestPath(rel)) return null
  return tracked(root, rel, true).length > 0 ? rel : null
}

// ---- Bash·PowerShell 명령 훑기(최선의 노력) ----

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n([\s\S]*?)\n[ \t]*\2(?=\n|$)/g
const stripHeredocs = (cmd) => cmd.replace(HEREDOC, '\n')

// 인터프리터에 넘긴 쪽지(-c·-e 뒤 글, 그 인터프리터 줄에 붙은 heredoc 본문) 안의 쓰기는 낱말로 읽어 낼 수 없다.
// 쪽지에 쓰기 낱말이 있고 잠긴 시험 파일 경로가 따옴표로 싼 글 하나로(파일 이름으로) 적혀 있으면 막는다. 읽기만 하는 쪽지, 글 속에 경로를 언급만 한 쪽지, `node --test <시험>` 은 지나간다.
const INTERP = 'python[\\d.]*|node|deno|bun|ruby|perl'
const FED = new RegExp(`(?:^|[\\n;&|(])\\s*(?:\\S*/)?(?:${INTERP})\\b[^\\n;&|<]*${HEREDOC.source}`, 'g')
const WRITES = /write|append|unlink|remove|rename|truncate|rmSync|copy|['"][wax]b?\+?['"]/i
function lockedInScript(root, text) {
  if (!WRITES.test(text)) return null
  const t = caseKey(text.replace(/\\+/g, '/'))
  const named = (f) => ["'", '"'].some((q) => t.includes(q + f + q) || t.includes('/' + f + q))
  return tracked(root, '.', false).find((f) => isTestPath(f) && !allowed.has(f) && named(f)) ?? null
}

// 따옴표와 이스케이프 글자(Bash 는 \, PowerShell 은 `)를 읽는 단순한 셸 낱말 쪼개기. 연산자(; & | < > 줄바꿈)는 따로 뗀다.
function tokenize(cmd, esc = '\\') {
  const tokens = []
  let cur = ''
  let has = false
  const push = () => {
    if (has) tokens.push({ t: 'w', v: cur })
    cur = ''
    has = false
  }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    if (c === "'") {
      const j = cmd.indexOf("'", i + 1)
      const end = j < 0 ? cmd.length : j
      cur += cmd.slice(i + 1, end)
      has = true
      i = end
    } else if (c === '"') {
      i++
      while (i < cmd.length && cmd[i] !== '"') {
        if (cmd[i] === esc && i + 1 < cmd.length) i++
        cur += cmd[i++]
      }
      has = true
    } else if (c === esc && i + 1 < cmd.length) {
      cur += cmd[++i]
      has = true
    } else if (/\s/.test(c) && c !== '\n') {
      push()
    } else if (c === '\n' || ';&|<>'.includes(c)) {
      push()
      let op = c
      while (c !== '\n' && i + 1 < cmd.length && ';&|<>'.includes(cmd[i + 1])) op += cmd[++i]
      tokens.push({ t: 'o', v: op })
    } else {
      cur += c
      has = true
    }
  }
  push()
  return tokens
}

// 명령을 ; && || | & 줄바꿈 으로 나눠 각 명령의 낱말과 리다이렉트 대상을 모은다.
function splitCommands(tokens) {
  const cmds = []
  let words = []
  let redirects = []
  const flush = () => {
    if (words.length || redirects.length) cmds.push({ words, redirects })
    words = []
    redirects = []
  }
  for (let i = 0; i < tokens.length; i++) {
    const tk = tokens[i]
    if (tk.t === 'w') {
      words.push(tk.v)
    } else if (tk.v.includes('>')) {
      // 2>&1 처럼 &로 끝나면 파일이 아니라 복사다.
      const next = tokens[i + 1]
      if (!tk.v.endsWith('&') && next?.t === 'w') redirects.push(next.v)
      if (next?.t === 'w') i++
    } else if (tk.v.includes('<') && !tk.v.includes('&')) {
      if (tokens[i + 1]?.t === 'w') i++
    } else {
      flush()
    }
  }
  flush()
  return cmds
}

const WRAPPERS = new Set(['sudo', 'env', 'command', 'time', 'nice', 'nohup', 'exec'])

// PowerShell 의 쓰기·지우기·옮기기 cmdlet 과 그 별칭(대소문자 무시). Copy-Item 은 대상(-Destination 또는 마지막 낱말)만 본다.
const PS_WRITE = ['remove-item', 'ri', 'del', 'erase', 'rd', 'move-item', 'mi', 'move', 'rename-item', 'ren', 'rni', 'set-content', 'sc', 'add-content', 'ac', 'clear-content', 'clc', 'out-file', 'new-item', 'ni', 'tee-object']
const PS_COPY = ['copy-item', 'cpi', 'copy']

// 한 명령이 쓰거나 지우는 대상 후보(낱말)를 모은다.
function targetsOf(words) {
  let w = [...words]
  while (w.length && (/^\w+=/.test(w[0]) || WRAPPERS.has(path.basename(w[0])))) w.shift()
  if (!w.length) return { targets: [], nested: [] }
  const name = path.basename(w[0]).toLowerCase().replace(/\.exe$/, '')
  const args = w.slice(1)
  const plain = args.filter((a) => !a.startsWith('-'))
  const hasI = args.some((a) => /^-[a-zA-Z]*i/.test(a) || a === '--in-place' || a.startsWith('--in-place='))
  if (['rm', 'unlink', 'rmdir', 'truncate', 'shred', 'mv', 'tee', ...PS_WRITE].includes(name)) return { targets: plain, nested: [] }
  const dest = args.findIndex((a) => /^-dest/i.test(a))
  if (['cp', 'install', ...PS_COPY].includes(name)) return { targets: dest >= 0 ? args.slice(dest + 1, dest + 2) : plain.slice(-1), nested: [] }
  if ((name === 'sed' || name === 'perl') && hasI) return { targets: plain, nested: [] }
  if (name === 'dd') return { targets: args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3)), nested: [] }
  if (name === 'git') {
    const sub = plain[0]
    if (['checkout', 'restore', 'rm', 'mv'].includes(sub)) {
      const dd = args.indexOf('--')
      const list = dd >= 0 ? args.slice(dd + 1) : plain.slice(1)
      return { targets: list, nested: [] }
    }
  }
  const ps = ['pwsh', 'powershell'].includes(name)
  if (ps || ['sh', 'bash', 'zsh'].includes(name)) {
    const ci = args.findIndex((a) => (ps ? /^-c(ommand)?$/i : /^-[a-zA-Z]*c/).test(a))
    if (ci >= 0 && args[ci + 1]) return { targets: [], nested: [{ cmd: args[ci + 1], ps }] }
  }
  const ei = args.findIndex((a) => /^(-[a-zA-Z]*[ce]|--eval)$/.test(a))
  if (ei >= 0 && new RegExp(`^(${INTERP})$`).test(name)) return { targets: [], nested: [], script: args[ei + 1] ?? '' }
  return { targets: [], nested: [] }
}

// 낱말이 가리키는 추적 중인 시험 파일 하나를 돌려준다. 없으면 null.
function lockedWord(root, cwd, word, ps) {
  if (!word || word.includes('$') || word.includes('`') || word === '/dev/null') return null
  const rel = toRepoRel(root, cwd, ps ? word.replace(/\\/g, '/') : word)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null
  const spec = rel === '' ? '.' : rel
  return tracked(root, spec, false).find((f) => isTestPath(f) && !allowed.has(f)) ?? null
}

// ps: PowerShell 도구의 명령(이스케이프는 `, 경로의 \ 는 구분자). heredoc 은 Bash 에만 있다.
function lockedByShell(root, cwd, command, ps, depth = 0) {
  if (depth > 3) return null
  const fed = ps ? null : lockedInScript(root, [...command.matchAll(FED)].map((m) => m[3]).join('\n'))
  if (fed) return fed
  const cmds = splitCommands(ps ? tokenize(command, '`') : tokenize(stripHeredocs(command)))
  for (const { words, redirects } of cmds) {
    const { targets, nested, script } = targetsOf(words)
    const inScript = script && lockedInScript(root, script)
    if (inScript) return inScript
    for (const word of [...redirects, ...targets]) {
      const hit = lockedWord(root, cwd, word, ps)
      if (hit) return hit
    }
    for (const inner of nested) {
      const hit = lockedByShell(root, cwd, inner.cmd, inner.ps, depth + 1)
      if (hit) return hit
    }
  }
  return null
}

function deny(file) {
  const reason = `시험 파일 잠금: ${file} 은(는) 이미 있는 시험 파일(또는 fixtures/)이라 고치거나 지울 수 없다. ${HINT}`
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason }
    })
  )
}

async function main() {
  const input = await readStdinJson()
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd()
  const root = repoRoot(cwd)
  if (!root) return
  const tool = input.tool_name
  const ti = input.tool_input ?? {}
  if (ALLOW === '1') return
  for (const f of grantedTests(root)) allowed.add(key(f))
  let hit = null
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit') hit = lockedFile(root, cwd, ti.file_path)
  else if (tool === 'NotebookEdit') hit = lockedFile(root, cwd, ti.notebook_path ?? ti.file_path)
  else if ((tool === 'Bash' || tool === 'PowerShell') && typeof ti.command === 'string') hit = lockedByShell(root, cwd, ti.command, tool === 'PowerShell')
  if (!hit) return
  deny(hit)
  railLog(root, 'hook_blocked', { hook: 'guard-tests', file: hit, tool: tool ?? null })
}

main().catch(() => {
  // 훅이 고장 나도 작업을 막지 않는다(종료 코드 0).
})
