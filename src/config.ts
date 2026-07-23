import { chmodSync, readFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ENV_FILE = join(ROOT, '.env')

// Load .env into process.env. Real env wins. No dependency — same tiny
// line-parser idiom the sibling discord plugin uses.
try {
  chmodSync(ENV_FILE, 0o600)
  for (const line of readFileSync(ENV_FILE, 'utf8').split('\n')) {
    const m = line.match(/^(\w+)=(.*)$/)
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]
  }
} catch {}

function required(name: string): string {
  const v = process.env[name]
  if (!v) {
    process.stderr.write(`discord-claude-bridge: ${name} required — set it in ${ENV_FILE}\n`)
    process.exit(1)
  }
  return v
}

export const DISCORD_BOT_TOKEN = required('DISCORD_BOT_TOKEN')
export const DISCORD_APPLICATION_ID = required('DISCORD_APPLICATION_ID')
export const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || undefined

export const DATA_DIR = join(ROOT, 'data')
export const ACCESS_FILE = join(DATA_DIR, 'access.json')
export const SESSIONS_FILE = join(DATA_DIR, 'sessions.json')
export const WORKSPACE_DIR = join(ROOT, 'workspace')

export const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude'
export const CLAUDE_TURN_TIMEOUT_MS = Number(process.env.CLAUDE_TURN_TIMEOUT_MS) || 5 * 60 * 1000
export const MAX_QUEUE_DEPTH = 3
export const DISCORD_MESSAGE_LIMIT = 2000
export const CHUNK_TARGET = 1900
