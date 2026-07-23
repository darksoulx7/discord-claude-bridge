// Enumerates this bot's own session transcripts for the /resume picker.
// Claude Code stores transcripts at ~/.claude/projects/<encoded-cwd>/<session-id>.jsonl,
// where every non-alphanumeric character in the absolute cwd path (not just "/" —
// confirmed empirically: the "." in ".claude" also becomes "-") is replaced with "-".

import { readdirSync, readFileSync, statSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { WORKSPACE_DIR } from '../config.js'

const PROJECT_DIR = join(homedir(), '.claude', 'projects', WORKSPACE_DIR.replace(/[^a-zA-Z0-9]/g, '-'))

export type TranscriptSummary = {
  sessionId: string
  label: string
  lastActivity: Date
}

function extractLabel(filePath: string): string | null {
  let lines: string[]
  try {
    lines = readFileSync(filePath, 'utf8').split('\n')
  } catch {
    return null
  }

  for (const line of lines) {
    if (!line.trim()) continue
    let entry: any
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry.isMeta) continue
    if (entry.type !== 'user') continue

    const content = entry.message?.content
    let text: string | undefined
    if (typeof content === 'string') {
      text = content
    } else if (Array.isArray(content)) {
      const block = content.find((b: any) => b?.type === 'text' && typeof b.text === 'string')
      text = block?.text
    }
    if (!text) continue
    const trimmed = text.trim()
    if (!trimmed || trimmed.startsWith('<local-command') || trimmed.startsWith('<command-name>')) continue

    return trimmed.length > 80 ? trimmed.slice(0, 77) + '...' : trimmed
  }
  return null
}

export function listTranscripts(sessionIds: Set<string>): TranscriptSummary[] {
  let files: string[]
  try {
    files = readdirSync(PROJECT_DIR).filter(f => f.endsWith('.jsonl'))
  } catch {
    return []
  }

  const out: TranscriptSummary[] = []
  for (const file of files) {
    const sessionId = file.replace(/\.jsonl$/, '')
    if (!sessionIds.has(sessionId)) continue
    const fullPath = join(PROJECT_DIR, file)
    let mtime: Date
    try {
      mtime = statSync(fullPath).mtime
    } catch {
      continue
    }
    const label = extractLabel(fullPath) ?? '(no message text found)'
    out.push({ sessionId, label, lastActivity: mtime })
  }

  out.sort((a, b) => b.lastActivity.getTime() - a.lastActivity.getTime())
  return out
}
