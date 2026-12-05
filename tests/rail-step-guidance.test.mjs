// 장면 확인으로 넘어가는 안내(step 이 모두 끝남)에서, 자율 모드이고 다음 마일스톤의 착수 전이 풀렸으면
// 주인이 자리를 비우기 전에 다음 표를 보여 주고 승인 말을 plan approve 에 남기라고 한 구절을 더한다(lens 이슈 #2, 주인 승인 2026-12-05).
// 초안은 대화에만 보이고 승인한 턴에 표 파일을 써서 plan approve 한다(승인 전 파일은 관문 위반이 다음 할 일을 덮는다).
// 자율이 아니거나, 이미 미리 승인됐거나, 다음 마일스톤 착수 전이 남았으면 그 구절이 없다. 설정은 모두 임시 저장소에 만든다.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { RAIL, planDoc, put, rail, tmp } from './helpers.mjs'

const HEAD = '| step | 맡는 쪽 | 할 일 | 고쳐도 되는 파일 | 기다리는 step | 완료 기준 | 상태 |\n|---|---|---|---|---|---|---|\n'
const cfg = (mode) => ({ railVersion: '2.9', commitPolicy: 'auto-local', autonomy: { mode } })

function repo({ mode = 'on', ms = [['M0'], ['M1']], approved = {} } = {}) {
  const root = tmp('railguide-')
  put(root, '.rail/config.json', JSON.stringify(cfg(mode)))
  put(root, 'docs/PLAN.md', planDoc(ms))
  put(root, 'docs/RAIL.md', '# 레일\n레일 2.9판\n')
  put(root, 'docs/plan/M0.md', `# M0\n\n${HEAD}| M0-1 | 구현 | 가 | src/a.mjs | 없음 | 기준 | ✅ 끝(2026-12-05) 됨 |\n`)
  put(root, '.rail/state.json', JSON.stringify({ project: 'demo', stage: 'milestone', milestone: 'M0', step: null, closed: [], gates: { plan_approved: approved } }))
  return root
}
function next(root) {
  const env = { ...process.env, ORCA_CLI_COMMAND: '/nonexistent/orca', CLAUDE_CODE_SESSION_ID: 'guide-leader', RAIL_ROOT: root }
  for (const k of ['ORCA_AGENT_SESSION_ID', 'ORCA_TERMINAL_HANDLE', 'NODE_TEST_CONTEXT', 'RAIL_NO_TOUCH', 'RAIL_STATUSLINE_DIR', 'RAIL_ALLOW_TEST_EDIT']) delete env[k]
  const r = spawnSync(process.execPath, [RAIL, 'status', '--json'], { encoding: 'utf8', env })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout).next
}
const ASK = /주인이 자리를 비우기 전에 M1 step 표 초안을 파일로 쓰지 말고 대화에 보여 준다\(답을 기다리며 멈추지 않는다\. 승인 전에 docs\/plan\/M1\.md 를 쓰면 status 가 관문 위반으로 알린다\)/
const PLAIN = 'M0 step 이 모두 끝났습니다. 장면 확인으로 넘어갑니다 (advance check)'

describe('장면 확인으로 넘어갈 때 다음 마일스톤 표 미리 보이기', () => {
  test('자율 모드이고 다음 마일스톤 착수 전이 풀렸으면 표를 보여 주고 승인 말을 plan approve 에 남기라고 한다', () => {
    const n = next(repo())
    assert.match(n, /^M0 step 이 모두 끝났습니다\. 자율 모드이고 M1 착수 전 결정이 끝났으니/)
    assert.match(n, ASK)
    assert.match(n, /주인이 승인한 턴에 docs\/plan\/M1\.md 를 써서 바로 plan approve M1 --said "<주인 말>" 로 남긴다\(주인이 직접 말했을 때만/)
    assert.match(n, /장면 확인으로 넘어갑니다 \(advance check\)$/)
  })

  test('자율이 아니거나, 이미 미리 승인됐거나, 다음 마일스톤 착수 전이 남았으면 그 구절이 없다', () => {
    for (const root of [repo({ mode: 'off' }), repo({ approved: { M1: { at: 'x', said: '승인' } } }), repo({ ms: [['M0'], ['M1', 'D-02']] })])
      assert.equal(next(root), PLAIN)
  })

  test('승인 전에는 다음 표 파일이 없어 advance check 안내가 그대로 나오고, 승인한 턴에 파일을 써서 plan approve 하면 구절이 빠진다', () => {
    const root = repo()
    assert.ok(!existsSync(path.join(root, 'docs/plan/M1.md')))
    assert.match(next(root), /장면 확인으로 넘어갑니다 \(advance check\)$/)
    // 승인 전에 파일을 쓰면 관문 위반이 다음 할 일을 덮는다. 그래서 초안은 대화에만 보인다.
    put(root, 'docs/plan/M1.md', `# M1\n\n${HEAD}| M1-1 | 기능 | 다음 기능 | src/b.mjs | 없음 | 기준 | |\n`)
    assert.match(next(root), /^관문 위반 — docs\/plan\/M1\.md: 지금은 M0 입니다\. 다음 마일스톤 밖의 step 표는 만들지 않습니다/)
    const r = rail(root, 'plan', 'approve', 'M1', '--said', '이 표대로 가')
    assert.equal(r.code, 0, r.err + r.out)
    assert.equal(next(root), PLAIN)
  })
})
