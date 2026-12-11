import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { WIN, denied, git, makeRepo, put, runHook } from './helpers.mjs'

const repo = makeRepo()
const call = (tool_name, tool_input, env = {}) => runHook('guard-tests.mjs', { hook_event_name: 'PreToolUse', cwd: repo, tool_name, tool_input }, env)
const bash = (command, env = {}) => call('Bash', { command }, env)

describe('시험 파일 잠금: 파일 도구', () => {
  test('이미 있는 시험 파일 Edit 은 거절하고, 사람 허락을 묻게 할 뿐 우회 변수는 알려 주지 않는다', () => {
    const r = call('Edit', { file_path: path.join(repo, 'tests/x.test.mjs') })
    assert.equal(r.code, 0)
    assert.ok(denied(r))
    assert.match(r.stdout, /허락을 묻는다/)
    assert.doesNotMatch(r.stdout, /RAIL_ALLOW_TEST_EDIT/)
  })
  test('fixtures/ 의 기존 파일도 잠근다', () => {
    assert.ok(denied(call('Write', { file_path: path.join(repo, 'fixtures/doc.txt'), content: 'z' })))
  })
  test('.rail/check/<step>/ 의 커밋된 재현은 도우미까지 이름과 상관없이 잠그고, 확인 기록(<step>.json)은 열어 둔다', () => {
    const r = makeRepo()
    put(r, '.rail/check/M1-1/fake.mjs', 'x\n')
    put(r, '.rail/check/M1-1.json', '{}\n')
    git(r, 'add', '-A')
    git(r, 'commit', '-q', '-m', 'check')
    const edit = (f) => runHook('guard-tests.mjs', { hook_event_name: 'PreToolUse', cwd: r, tool_name: 'Edit', tool_input: { file_path: path.join(r, f) } })
    assert.ok(denied(edit('.rail/check/M1-1/fake.mjs')))
    assert.equal(denied(edit('.rail/check/M1-1.json')), false)
  })
  test('새 시험 파일과 일반 소스는 허용한다', () => {
    assert.equal(denied(call('Write', { file_path: path.join(repo, 'tests/new.test.mjs'), content: 'z' })), false)
    assert.equal(denied(call('Edit', { file_path: path.join(repo, 'src/a.mjs') })), false)
  })
  test('우회 변수 RAIL_ALLOW_TEST_EDIT=1 이면 통과한다', () => {
    assert.equal(denied(call('Edit', { file_path: path.join(repo, 'tests/x.test.mjs') }, { RAIL_ALLOW_TEST_EDIT: '1' })), false)
  })
  test('옛 이름(PLEXUS_ALLOW_TEST_EDIT)으로는 우회되지 않는다', () => {
    assert.ok(denied(call('Edit', { file_path: path.join(repo, 'tests/x.test.mjs') }, { PLEXUS_ALLOW_TEST_EDIT: '1' })))
  })
  test('git 저장소 밖은 건드리지 않는다', () => {
    const r = runHook('guard-tests.mjs', { cwd: '/', tool_name: 'Edit', tool_input: { file_path: '/tests/x.test.mjs' } })
    assert.equal(denied(r), false)
  })
})

describe('시험 파일 잠금: Bash', () => {
  for (const [name, cmd] of [
    ['sed -i', "sed -i '' 's/a/b/' tests/x.test.mjs"],
    ['리다이렉트', 'echo hi > tests/x.test.mjs'],
    ['rm', 'rm -f tests/x.test.mjs'],
    ['fixtures rm', 'rm fixtures/doc.txt'],
    ['git restore', 'git restore tests/x.test.mjs'],
    ['sh -c 안', 'sh -c "rm tests/x.test.mjs"'],
    ['python 쪽지 안 쓰기', "python3 - <<'EOF'\np='tests/x.test.mjs'\nopen(p,'w').write('z')\nEOF"],
    ['node -e 쓰기', `node -e "require('fs').writeFileSync('tests/x.test.mjs','z')"`]
  ])
    test(`${name} → 거절`, () => assert.ok(denied(bash(cmd))))
  for (const [name, cmd] of [
    ['cat', 'cat tests/x.test.mjs'],
    ['새 시험 파일', 'echo hi > tests/brand-new.test.mjs'],
    ['2>&1', 'node --test 2>&1 | tail -5'],
    ['따옴표 안 글', 'git commit -m "rm tests/x.test.mjs"'],
    ['python 쪽지 읽기', "python3 - <<'EOF'\nprint(open('tests/x.test.mjs').read())\nEOF"],
    ['python 쪽지가 다른 파일에 쓰는 글 속 언급', "python3 - <<'EOF'\nopen('notes.md','w').write('본 곳: `tests/x.test.mjs`')\nEOF"],
    ['시험 실행', 'node --test tests/x.test.mjs'],
    ['쪽지 아닌 heredoc 글 뒤 node 실행', "cat > notes.md <<'EOF'\nwrite tests/x.test.mjs\nEOF\nnode --test"]
  ])
    test(`${name} → 허용`, () => assert.equal(denied(bash(cmd)), false))
  test('우회 변수가 있으면 Bash 도 통과한다', () => assert.equal(denied(bash('rm tests/x.test.mjs', { RAIL_ALLOW_TEST_EDIT: '1' })), false))
})

// Windows 의 Claude Code 는 PowerShell 도구를 기본으로 켤 수 있다. 같은 잠금을 PowerShell 명령에도 건다(최선의 노력, 대소문자·별칭·\ 경로).
describe('시험 파일 잠금: PowerShell', () => {
  const ps = (command) => call('PowerShell', { command })
  for (const [name, cmd] of [
    ['Set-Content', "Set-Content -Path tests\\x.test.mjs -Value 'z'"],
    ['Add-Content', 'Add-Content tests/x.test.mjs "z"'],
    ['파이프 Out-File', "'z' | Out-File -FilePath tests\\x.test.mjs"],
    ['리다이렉트 >>', "echo 'z' >> tests\\x.test.mjs"],
    ['Remove-Item 대소문자', 'remove-item -Force fixtures\\doc.txt'],
    ['del 별칭', 'del tests\\x.test.mjs'],
    ['Move-Item', 'Move-Item tests\\x.test.mjs tests\\z.mjs'],
    ['Rename-Item', 'Rename-Item tests\\x.test.mjs z.test.mjs'],
    ['Copy-Item 대상', 'Copy-Item src\\a.mjs -Destination tests\\x.test.mjs'],
    ['New-Item -Force', 'New-Item -Force -ItemType File tests\\x.test.mjs'],
    ['폴더 통째로', 'Remove-Item -Recurse tests'],
    ['git checkout', 'git checkout -- tests\\x.test.mjs'],
    ['pwsh -Command 안', 'pwsh -NoProfile -Command "Remove-Item tests\\x.test.mjs"']
  ])
    test(`${name} → 거절`, () => assert.ok(denied(ps(cmd))))
  for (const [name, cmd] of [
    ['Get-Content', 'Get-Content tests\\x.test.mjs'],
    ['Copy-Item 원본', 'Copy-Item tests\\x.test.mjs src\\copy.mjs'],
    ['새 시험 파일', "Set-Content tests\\brand-new.test.mjs 'z'"],
    ['변수 경로', 'Remove-Item $env:TEMP\\x'],
    ['따옴표 안 글', 'git commit -m "Remove-Item tests/x.test.mjs"']
  ])
    test(`${name} → 허용`, () => assert.equal(denied(ps(cmd)), false))
})

// 같은 파일을 다른 꼴로 적은 경로도 잠근다(hooks/lib.mjs canonPath). 맥의 임시 폴더는 /var → /private/var 링크이고,
// Windows CI 의 임시 폴더는 8.3 짧은 이름(RUNNER~1 꼴)이다. 시험 저장소는 실제 경로(realpath)에 있다.
describe('시험 파일 잠금: 다른 꼴의 경로', () => {
  test('임시 폴더를 링크나 짧은 이름 그대로 적어도 거절', () => {
    const alias = path.join(tmpdir(), path.relative(realpathSync.native(tmpdir()), repo), 'tests', 'x.test.mjs')
    assert.ok(denied(call('Edit', { file_path: alias })))
  })
})

// Windows 에서 뚫렸던 세 경우: Git Bash 꼴 경로, 8.3 짧은 이름, 대소문자 차이. 맥·리눅스에서는 건너뛴다.
describe('시험 파일 잠금: Windows 경로 꼴', { skip: !WIN && 'Windows 에서만 뜻이 있다' }, () => {
  const unix = WIN ? `${repo[0].toLowerCase()}${repo.slice(2).replace(/\\/g, '/')}/tests/x.test.mjs` : ''
  for (const pre of ['/', '/cygdrive/', '/mnt/'])
    test(`Git Bash 꼴 ${pre}c/... 경로 → 거절`, () => {
      assert.ok(denied(call('Edit', { file_path: pre + unix })))
      assert.ok(denied(bash(`rm -f ${pre + unix}`)))
    })
  // 시험이 만든 임시 저장소의 짧은 이름(예 RAIL-H~1). 드라이브가 8.3 이름을 만들지 않으면(fsutil 8dot3name 꺼짐) 짧은 이름이 없어 건너뛴다.
  const short = WIN
    ? spawnSync('powershell', ['-NoProfile', '-Command', `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${repo}').ShortPath`], { encoding: 'utf8' }).stdout.trim()
    : ''
  const noShort = WIN && (!short.includes('~') || short.toLowerCase() === repo.toLowerCase()) && `이 드라이브는 8.3 짧은 이름을 만들지 않는다 (받은 값: ${short || '없음'})`
  test('8.3 짧은 이름 경로 → 거절', { skip: noShort }, () => {
    assert.ok(denied(call('Edit', { file_path: path.join(short, 'tests', 'x.test.mjs') })))
    assert.ok(denied(call('PowerShell', { command: `Remove-Item '${short}\\fixtures\\doc.txt'` })))
  })
  test('대소문자가 다른 경로 → 거절', () => {
    assert.ok(denied(call('Edit', { file_path: repo[0].toLowerCase() + repo.slice(1) + '\\TESTS\\X.Test.MJS' })))
    assert.ok(denied(call('PowerShell', { command: 'Remove-Item Fixtures\\DOC.txt' })))
  })
  test('지워진 추적 파일을 대소문자 다르게 되살리기 → 거절 (git ls-files :(icase))', () => {
    const r = makeRepo()
    rmSync(path.join(r, 'tests', 'x.test.mjs'))
    const res = runHook('guard-tests.mjs', { hook_event_name: 'PreToolUse', cwd: r, tool_name: 'Bash', tool_input: { command: 'git checkout -- TESTS/X.TEST.MJS' } })
    assert.ok(denied(res))
  })
})

describe('마무리 검사', () => {
  const stop = (r, env = {}, extra = {}) => runHook('stop-check.mjs', { hook_event_name: 'Stop', cwd: r, stop_hook_active: false, ...extra }, env)
  const FAIL = { RAIL_STOP_CHECK_CMD: "node -e \"console.log('boom: 시험 실패'); process.exit(1)\"" }
  const PASS = { RAIL_STOP_CHECK_CMD: 'node -e "process.exit(0)"' }
  const touch = (r, f = 'src/a.mjs') => put(r, f, `changed ${Math.random()}\n`)

  test('checkCommand 가 비어 있으면(설정 없음 포함) 건너뛴다', () => {
    const r = makeRepo()
    touch(r)
    assert.equal(stop(r).code, 0)
    put(r, '.rail/config.json', '{"checkCommand": ""}')
    assert.equal(stop(r).code, 0)
    assert.equal(stop(r).stderr, '')
  })
  test('.rail/config.json 의 checkCommand 를 쓴다: 실패하면 종료 코드 2', () => {
    const r = makeRepo()
    put(r, '.rail/config.json', JSON.stringify({ checkCommand: FAIL.RAIL_STOP_CHECK_CMD }))
    touch(r)
    const res = stop(r)
    assert.equal(res.code, 2)
    assert.match(res.stderr, /boom: 시험 실패/)
  })
  test('바뀐 것이 없거나 문서만 바뀌면 돌리지 않는다', () => {
    const r = makeRepo()
    assert.equal(stop(r, FAIL).code, 0)
    touch(r, 'README.md')
    assert.equal(stop(r, FAIL).code, 0)
  })
  test('레일 상태·로그 파일만 바뀐 것은 제품 변경으로 보지 않는다', () => {
    const r = makeRepo()
    put(r, '.rail/state.json', '{}')
    put(r, '.rail/log.jsonl', '{}\n')
    assert.equal(stop(r, FAIL).code, 0)
  })
  test('통과하면 같은 상태에서는 다시 돌리지 않고, 바뀌면 다시 돌린다', () => {
    const r = makeRepo()
    touch(r)
    assert.equal(stop(r, PASS).code, 0)
    assert.equal(stop(r, FAIL).code, 0)
    touch(r)
    assert.equal(stop(r, FAIL).code, 2)
  })
  test('같은 실패는 두 번까지만 붙잡고 경고와 함께 통과시킨다', () => {
    const r = makeRepo()
    touch(r)
    assert.equal(stop(r, FAIL).code, 2)
    assert.equal(stop(r, FAIL, { stop_hook_active: true }).code, 2)
    const third = stop(r, FAIL, { stop_hook_active: true })
    assert.equal(third.code, 0)
    assert.match(third.stderr, /통과시킨다/)
  })
  test('시간 상한을 넘으면 막지 않고 경고만 한다', () => {
    const r = makeRepo()
    touch(r)
    const res = stop(r, { RAIL_STOP_CHECK_CMD: 'node -e "setTimeout(()=>{}, 30000)"', RAIL_STOP_CHECK_TIMEOUT_MS: '500' })
    assert.equal(res.code, 0)
    assert.match(res.stderr, /멈췄다/)
  })
  test('캐시 파일은 .git 아래에 둔다', () => {
    const r = makeRepo()
    touch(r)
    stop(r, PASS)
    const gitDir = git(r, 'rev-parse', '--absolute-git-dir').trim()
    assert.ok(JSON.parse(readFileSync(path.join(gitDir, 'rail-stop-check.json'), 'utf8')).passedHash)
  })
})
