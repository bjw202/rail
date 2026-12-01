// GitHub 이슈 1번(Windows 에서 작업자 실행이 멈춤) 시험: orca 실제 파일 찾기(resolveWin)와 exe·cmd 부르기,
// 작업자 권한 모드(agentCommand 의 skip·auto 문자열, 관리 정책 파일로 고르기).
import assert from 'node:assert/strict'
import { copyFileSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { WIN, put, tmp } from './helpers.mjs'
import { bypassBlocked, policyFiles, workerPermission } from '../scripts/lib/config.mjs'
import { orca, resolveWin } from '../scripts/lib/orca.mjs'
import { agentCommand } from '../scripts/lib/workers.mjs'

describe('Windows 에서 orca 실제 파일 찾기', () => {
  const EXT = '.COM;.EXE;.BAT;.CMD'
  const has = (...files) => (f) => files.includes(f)
  test('orca.exe 만 있으면 그 exe 를 준다(셸 없이 바로 부를 파일)', () => {
    assert.equal(resolveWin('orca', 'C:\\a;C:\\b', EXT, has('C:\\b\\orca.EXE')), 'C:\\b\\orca.EXE')
  })
  test('orca.cmd 만 있으면 그 cmd 를 준다(cmd 를 거칠 파일)', () => {
    assert.equal(resolveWin('orca', 'C:\\a;C:\\b', EXT, has('C:\\a\\orca.CMD')), 'C:\\a\\orca.CMD')
  })
  test('같은 폴더에 둘 다 있으면 PATHEXT 순서대로 고른다', () => {
    const both = has('C:\\a\\orca.EXE', 'C:\\a\\orca.CMD')
    assert.equal(resolveWin('orca', 'C:\\a', EXT, both), 'C:\\a\\orca.EXE')
    assert.equal(resolveWin('orca', 'C:\\a', '.CMD;.EXE', both), 'C:\\a\\orca.CMD')
  })
  test('앞 폴더에 cmd, 뒤 폴더에 exe 면 앞 폴더의 cmd 다(폴더가 먼저)', () => {
    assert.equal(resolveWin('orca', 'C:\\a;C:\\b', EXT, has('C:\\a\\orca.CMD', 'C:\\b\\orca.EXE')), 'C:\\a\\orca.CMD')
  })
  test('못 찾았거나 경로·확장자가 든 이름이면 null(지금 동작 그대로)', () => {
    assert.equal(resolveWin('orca', 'C:\\a;;C:\\b', EXT, () => false), null)
    for (const bin of ['C:\\a\\orca', './orca', 'orca.cmd', 'orca.exe']) assert.equal(resolveWin(bin, 'C:\\a', EXT, () => true), null)
  })
  // 실제 Windows 에서 두 길을 다 부른다. 이름마다 찾은 결과를 기억하므로 이름을 달리한다(ORCA_CLI_COMMAND 에도 같은 규칙).
  const real = (name, make) => {
    const dir = tmp('rail-orca-')
    make(dir)
    const keep = { PATH: process.env.PATH, ORCA_CLI_COMMAND: process.env.ORCA_CLI_COMMAND }
    process.env.PATH = `${dir};${keep.PATH}`
    process.env.ORCA_CLI_COMMAND = name
    try {
      return orca(['-p', 'JSON.stringify({ok:true,result:process.argv.slice(1)})', 'terminal', 'a b', 'x&y'], 30_000)
    } finally {
      process.env.PATH = keep.PATH
      if (keep.ORCA_CLI_COMMAND === undefined) delete process.env.ORCA_CLI_COMMAND
      else process.env.ORCA_CLI_COMMAND = keep.ORCA_CLI_COMMAND
    }
  }
  test('실제 Windows: PATH 에 exe 만 있으면 셸 없이 불러 인자가 ^ 없이 그대로 간다', { skip: !WIN }, () => {
    const r = real('railfakeexe', (dir) => copyFileSync(process.execPath, path.join(dir, 'railfakeexe.exe')))
    assert.deepEqual([r.ok, r.json?.result], [true, ['terminal', 'a b', 'x&y']], r.text)
  })
  test('실제 Windows: PATH 에 cmd 만 있으면 지금처럼 cmd 를 거쳐 인자가 그대로 간다', { skip: !WIN }, () => {
    const r = real('railfakecmd', (dir) => put(dir, 'railfakecmd.cmd', `@"${process.execPath}" %*\r\n`))
    assert.deepEqual([r.ok, r.json?.result], [true, ['terminal', 'a b', 'x&y']], r.text)
  })
})

describe('작업자 권한 모드', () => {
  test('agentCommand 는 skip 이면 --dangerously-skip-permissions, auto 면 --permission-mode auto 를 넣는다(기본 skip, Codex 는 그대로)', () => {
    assert.equal(agentCommand('claude', 'x', false, { win: false, permission: 'skip' }), `claude --model opus --dangerously-skip-permissions --name 'x'`)
    assert.equal(agentCommand('claude', 'x', false, { win: false, permission: 'auto' }), `claude --model opus --permission-mode auto --name 'x'`)
    assert.equal(agentCommand('claude', 'x', false, { win: true, permission: 'auto', model: 'sonnet' }), `claude --model sonnet --permission-mode auto --name 'x'`)
    assert.equal(agentCommand('claude', 'x', false, { win: false }), agentCommand('claude', 'x', false, { win: false, permission: 'skip' }))
    assert.equal(agentCommand('codex', 'x', false, { win: false, permission: 'auto' }), 'codex --dangerously-bypass-approvals-and-sandbox -c check_for_update_on_startup=false')
  })
  test('관리 정책 파일이 권한 끄기를 막았으면 auto, 안 막았거나 없거나 깨졌으면 skip 을 고른다', () => {
    const dir = tmp('rail-policy-')
    const pick = (d) => workerPermission(undefined, () => bypassBlocked(policyFiles(d)))
    assert.equal(pick(path.join(dir, 'none')), 'skip')
    put(dir, 'open/managed-settings.json', JSON.stringify({ permissions: { allow: ['Bash(npm test)'] } }))
    assert.equal(pick(path.join(dir, 'open')), 'skip')
    put(dir, 'broken/managed-settings.json', '{ 깨진 파일')
    assert.equal(pick(path.join(dir, 'broken')), 'skip')
    put(dir, 'blocked/managed-settings.json', JSON.stringify({ permissions: { disableBypassPermissionsMode: 'disable' } }))
    assert.equal(pick(path.join(dir, 'blocked')), 'auto')
    put(dir, 'dropin/managed-settings.json', '{}')
    put(dir, 'dropin/managed-settings.d/10-security.json', JSON.stringify({ permissions: { disableBypassPermissionsMode: 'disable' } }))
    assert.equal(pick(path.join(dir, 'dropin')), 'auto')
  })
  test('config 의 workerPermission 이 skip·auto 면 정책을 보지 않고 그 값을 쓰고, 그 밖의 값은 자동으로 고른다', () => {
    assert.equal(workerPermission('skip', () => true), 'skip')
    assert.equal(workerPermission('auto', () => false), 'auto')
    assert.equal(workerPermission('아무 값', () => true), 'auto')
    assert.equal(workerPermission(undefined, () => false), 'skip')
  })
})
