// .rail/config.json 읽기: 커밋 정책, 자율 모드 설정, 검증기 목록, 작업자 모델. 그리고 설치한 레일 커밋.
import fs from 'node:fs'
import path from 'node:path'
import { F, WIN, read, strList } from './core.mjs'

// isolation: worktree 면 만드는 역할의 작업자가 저마다 git worktree 에서 일한다(worktree.mjs). 사람만 바꾼다(--said).
export const POLICIES = { commit: { key: 'commitPolicy', values: ['ask', 'auto-local'], default: 'ask' }, isolation: { key: 'isolation', values: ['shared', 'worktree'], default: 'shared' } }
export function loadConfig() {
  try {
    const c = JSON.parse(read(F.config) ?? '{}')
    return c && typeof c === 'object' && !Array.isArray(c) ? c : {}
  } catch {
    return {}
  }
}
export const commitPolicy = (v = loadConfig()[POLICIES.commit.key]) => (POLICIES.commit.values.includes(v) ? v : POLICIES.commit.default)
// 작업자 역할별 Claude 모델(workerModels): 역할 → default → opus. 생각 깊이(workerEfforts): 역할 → default → medium, 빈 문자열이면 넘기지 않는다(Claude Code 설정을 따름). --effort 값은 low·medium·high·xhigh·max(claude --help 2.1.354), 공식 문서 cli-reference 는 ultracode 도 적는다. Codex 작업자는 codex 칸의 모델·생각 깊이: 칸이 없으면 기본값, 빈 문자열이면 넘기지 않는다(~/.codex/config.toml 을 따름).
export const workerModel = (role, m = loadConfig().workerModels ?? {}) => [m[role], m.default].find((v) => typeof v === 'string' && v.trim())?.trim() ?? 'opus'
export const workerEffort = (role, e = loadConfig().workerEfforts ?? {}) => [e[role], e.default, 'medium'].find((v) => typeof v === 'string').trim()
export const codexModel = (c = loadConfig().codex ?? {}) => ({ model: typeof c.model === 'string' ? c.model.trim() : 'gpt-6.2-sol', effort: typeof c.effort === 'string' ? c.effort.trim() : 'medium' })
// Orca worker-start 인자. Orca 는 --effort 에 --model 을 요구해 모델이 비면 effort 도 뺀다.
export const codexOrcaArgs = ({ model, effort } = codexModel()) => (model ? ['--model', model, ...(effort ? ['--effort', effort] : [])] : [])
// 역할의 에이전트: codexRoles(없으면 final-review)에 있으면 Codex. 감사(audit)는 workerModels 에 그 역할의 Claude 모델을 적지 않았으면 Codex 다.
export const agentOf = (role, c = loadConfig()) => ((strList(c.codexRoles) ?? ['final-review']).includes(role) || (role === 'audit' && !c.workerModels?.audit) ? 'codex' : 'claude')
// 작업자 권한 모드(workerPermission): skip 은 권한 확인 끄기, auto 는 Claude Code 의 auto 모드. 칸이 없으면 관리 정책 파일이 권한 끄기를 막았을 때만 auto 다.
// 파일 위치와 키는 Claude Code 문서대로다(managed-settings "Place the file on each machine", permissions "Permission modes").
// 레지스트리·MDM·서버로 내린 정책은 읽지 않는다. 그런 PC 는 칸에 auto 를 적는다.
const MANAGED = WIN ? 'C:\\Program Files\\ClaudeCode' : process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : '/etc/claude-code'
export const policyFiles = (dir = MANAGED) => { try { return [path.join(dir, 'managed-settings.json'), ...fs.readdirSync(path.join(dir, 'managed-settings.d')).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, 'managed-settings.d', f))] } catch { return [path.join(dir, 'managed-settings.json')] } }
export const bypassBlocked = (files = policyFiles()) => files.some((f) => { try { return JSON.parse(read(f)).permissions?.disableBypassPermissionsMode === 'disable' } catch { return false } })
export const workerPermission = (v = loadConfig().workerPermission, blocked = bypassBlocked) => (v === 'skip' || v === 'auto' ? v : blocked() ? 'auto' : 'skip')
export const isolation = () => (loadConfig().isolation === 'worktree' ? 'worktree' : 'shared')
// 자율 모드. 커밋 정책처럼 사람만 바꾼다(policy set autonomy on|off). 기본 off. 예산 규칙(autonomy.budget)은 한 번도 멈춘 적이 없어 뺐다(설치가 알린다).
export const AUTONOMY_DEFAULT = {
  mode: 'off',
  maxSameFailure: 2, // 마무리 검사 훅이 같은 실패로 붙잡는 횟수와 같은 값(hooks/stop-check.mjs)
  busyMinutes: 20,
  alertWorkerMinutes: 60
}
export function autonomy() {
  const a = loadConfig().autonomy ?? {}
  const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d)
  return {
    mode: a.mode === 'on' ? 'on' : 'off',
    maxSameFailure: num(a.maxSameFailure, AUTONOMY_DEFAULT.maxSameFailure),
    busyMinutes: num(a.busyMinutes, AUTONOMY_DEFAULT.busyMinutes),
    alertWorkerMinutes: num(a.alertWorkerMinutes, AUTONOMY_DEFAULT.alertWorkerMinutes)
  }
}
// 커밋 정책이 auto-local 이 아니면 켜져 있어도 쓰지 않는다(자율인데 커밋마다 물으면 멈춘다).
export const autonomyOn = () => autonomy().mode === 'on' && commitPolicy() === 'auto-local'
// 바깥 정답 검증기: [{ name, command, why }]. 종료 코드 0 통과, SKIP_CODE 건너뜀(실제 기록 없음 등), 그 밖은 실패.
export const SKIP_CODE = 3
export const verifiers = () => {
  const v = loadConfig().verify
  return Array.isArray(v) ? v.filter((x) => x && typeof x.name === 'string' && typeof x.command === 'string' && x.command.trim()) : []
}
// 화면에 보이는 레일 판: 설치 도구가 .rail/installed.json 에 적은 레일 커밋(짧은 해시). 손으로 쓴 번호는 두지 않는다. 없으면 null.
export const railVersion = () => { try { const i = JSON.parse(read(F.installed)); return typeof i?.commit === 'string' ? `${i.commit}${i.dirty ? ' 고친 판' : ''}` : null } catch { return null } }
export const versionLabel = () => (railVersion() ? `레일 ${railVersion()}` : '레일 설치 기록 없음')
