import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { DATA_DIR, SESSIONS_FILE } from '../config.js'

export type ChannelSession = {
  sessionId: string
  createdAt: string
  lastActivity: string
  turnCount: number
  compactedFrom: string | null
}

export type SessionLogEntry = {
  sessionId: string
  channelId: string
  userId: string
  createdAt: string
}

export type SessionsFile = {
  channels: Record<string, ChannelSession>
  sessionLog: SessionLogEntry[]
}

function defaultSessions(): SessionsFile {
  return { channels: {}, sessionLog: [] }
}

function read(): SessionsFile {
  try {
    const raw = readFileSync(SESSIONS_FILE, 'utf8')
    const parsed = JSON.parse(raw) as Partial<SessionsFile>
    return { channels: parsed.channels ?? {}, sessionLog: parsed.sessionLog ?? [] }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return defaultSessions()
    try { renameSync(SESSIONS_FILE, `${SESSIONS_FILE}.corrupt-${Date.now()}`) } catch {}
    process.stderr.write('discord-claude-bridge: sessions.json is corrupt, moved aside. Starting fresh.\n')
    return defaultSessions()
  }
}

function write(s: SessionsFile): void {
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })
  const tmp = SESSIONS_FILE + '.tmp'
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmp, SESSIONS_FILE)
}

export function getChannelSession(channelId: string): ChannelSession | undefined {
  return read().channels[channelId]
}

export function upsertChannelSession(
  channelId: string,
  userId: string,
  update: { sessionId: string; compactedFrom?: string | null; incrementTurn?: boolean },
): void {
  const s = read()
  const now = new Date().toISOString()
  const existing = s.channels[channelId]
  const isNewSession = !existing || existing.sessionId !== update.sessionId

  s.channels[channelId] = {
    sessionId: update.sessionId,
    createdAt: isNewSession ? now : existing.createdAt,
    lastActivity: now,
    turnCount: isNewSession ? 1 : existing.turnCount + (update.incrementTurn === false ? 0 : 1),
    compactedFrom: update.compactedFrom !== undefined ? update.compactedFrom : (isNewSession ? null : existing.compactedFrom),
  }

  if (isNewSession) {
    s.sessionLog.push({ sessionId: update.sessionId, channelId, userId, createdAt: now })
  }

  write(s)
}

export function clearChannelSession(channelId: string): void {
  const s = read()
  delete s.channels[channelId]
  write(s)
}

export function listSessionLogForScope(channelId: string): SessionLogEntry[] {
  return read().sessionLog.filter(e => e.channelId === channelId)
}
