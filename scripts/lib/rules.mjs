// 파일별 규칙: .claude/rules/<이름>.md(머리말 paths: 에 glob)와 하위 폴더 CLAUDE.md. Claude 는 그 경로 파일을 만질 때 스스로 읽지만
// Codex 는 읽지 않으므로, 마지막 리뷰(Codex) 지시서에 이번 마일스톤 변경이 닿는 규칙을 붙인다(workers.mjs). paths 가 없는 규칙은 늘 붙인다.
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, gitIn, read, walk } from './core.mjs'
import { readEvents } from './state.mjs'

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const GLOB = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' }
export const globRe = (g) => new RegExp(`^${g.replace(/^\.?\//, '').split(/(\*\*\/|\*\*|\*|\?|\{[^}]*\})/).map((t, i) => (i % 2 ? GLOB[t] ?? `(?:${t.slice(1, -1).split(',').map(esc).join('|')})` : esc(t))).join('')}$`)
// 머리말의 paths: 한 줄 목록("a, b" 또는 ["a", "b"])이나 아래 "- a" 줄들. 없으면 null(늘 읽히는 규칙).
export function rulePaths(text) {
  const fm = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
  const lines = fm.split('\n')
  const i = lines.findIndex((l) => /^paths\s*:/.test(l))
  if (i < 0) return null
  const inline = lines[i].replace(/^paths\s*:/, '').trim()
  const list = inline ? inline.replace(/^\[|\]$/g, '').split(',') : lines.slice(i + 1).filter((l, j, a) => a.slice(0, j + 1).every((x) => /^\s*-\s/.test(x))).map((l) => l.replace(/^\s*-\s*/, ''))
  return list.map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
}
// 이번 마일스톤에 바뀐 파일: 마일스톤을 시작할 때(advance milestone) 이미 있던 커밋부터 지금 작업 폴더까지, 그리고 새 파일.
export function milestoneFiles(m) {
  const t = readEvents().find((e) => e.event === 'stage_advance' && e.to === 'milestone' && e.milestone === m)?.t
  const base = t ? gitIn(['rev-list', '-1', `--before=${t}`, 'HEAD']).out.trim() : ''
  return [...gitIn(base ? ['diff', '--name-only', base] : ['ls-files']).out.split('\n'), ...gitIn(['ls-files', '--others', '--exclude-standard']).out.split('\n')].filter(Boolean)
}
export function rulesFor(files) {
  const dir = path.join(ROOT, '.claude/rules')
  const rules = (fs.existsSync(dir) ? walk(dir).filter((f) => f.endsWith('.md')) : []).map((f) => ({ file: `.claude/rules/${f}`, text: read(path.join(dir, f)) }))
  rules.push(...gitIn(['ls-files', '*/CLAUDE.md']).out.split('\n').filter(Boolean).map((f) => ({ file: f, text: read(path.join(ROOT, f)), paths: [`${path.posix.dirname(f)}/**`] })))
  return rules.map((r) => ({ ...r, paths: r.paths ?? rulePaths(r.text ?? '') })).filter((r) => r.text && (!r.paths || files.some((f) => r.paths.some((g) => globRe(g).test(f)))))
}
export const RULES_MARK = '(레일이 붙임: Codex 는 .claude/rules 와 하위 폴더 CLAUDE.md 를 읽지 않는다)'
export const rulesText = (m) => rulesFor(milestoneFiles(m)).map((r) => `### ${r.file}${r.paths ? ` (paths: ${r.paths.join(', ')})` : ' (늘 읽히는 규칙)'}\n${r.text.replace(/^---\n[\s\S]*?\n---\n?/, '').trim()}`).join('\n\n')
