// Access control — ported from the sibling `discord` plugin's gate()/isMentioned()
// (server.ts:105-318), independent state (data/access.json), no shared config with
// ~/.claude/channels/discord/access.json. Pairing-mode codes are generated but this
// bot has no companion approval skill — approve manually by editing access.json
// (move the sender's ID into allowFrom, delete the pending entry). See README.

import { randomBytes } from 'crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { ChannelType, type Client, type Message } from 'discord.js'
import { ACCESS_FILE, DATA_DIR } from '../config.js'

type PendingEntry = {
  senderId: string
  chatId: string
  createdAt: number
  expiresAt: number
  replies: number
}

type GroupPolicy = {
  requireMention: boolean
  allowFrom: string[]
}

export type Access = {
  dmPolicy: 'pairing' | 'allowlist' | 'disabled'
  allowFrom: string[]
  groups: Record<string, GroupPolicy>
  pending: Record<string, PendingEntry>
}

function defaultAccess(): Access {
  return { dmPolicy: 'pairing', allowFrom: [], groups: {}, pending: {} }
}

function readAccessFile(): Access {
  try {
    const raw = readFileSync(ACCESS_FILE, 'utf8')
    const parsed = JSON.parse(raw) as Partial<Access>
    return {
      dmPolicy: parsed.dmPolicy ?? 'pairing',
      allowFrom: parsed.allowFrom ?? [],
      groups: parsed.groups ?? {},
      pending: parsed.pending ?? {},
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return defaultAccess()
    try { renameSync(ACCESS_FILE, `${ACCESS_FILE}.corrupt-${Date.now()}`) } catch {}
    process.stderr.write('discord-claude-bridge: access.json is corrupt, moved aside. Starting fresh.\n')
    return defaultAccess()
  }
}

function saveAccess(a: Access): void {
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })
  const tmp = ACCESS_FILE + '.tmp'
  writeFileSync(tmp, JSON.stringify(a, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmp, ACCESS_FILE)
}

function pruneExpired(a: Access): boolean {
  const now = Date.now()
  let changed = false
  for (const [code, p] of Object.entries(a.pending)) {
    if (p.expiresAt < now) {
      delete a.pending[code]
      changed = true
    }
  }
  return changed
}

export type GateResult =
  | { action: 'deliver' }
  | { action: 'drop' }
  | { action: 'pair'; code: string; isResend: boolean }

const recentSentIds = new Set<string>()
const RECENT_SENT_CAP = 200

export function noteSent(id: string): void {
  recentSentIds.add(id)
  if (recentSentIds.size > RECENT_SENT_CAP) {
    const first = recentSentIds.values().next().value
    if (first) recentSentIds.delete(first)
  }
}

// Shared DM allow/pairing resolution — used by both plain-message gating and
// slash-command interaction gating, so pairing-code bookkeeping lives in one place.
function resolveDm(access: Access, senderId: string, chatId: string): GateResult {
  if (access.allowFrom.includes(senderId)) return { action: 'deliver' }
  if (access.dmPolicy === 'allowlist') return { action: 'drop' }

  for (const [code, p] of Object.entries(access.pending)) {
    if (p.senderId === senderId) {
      if ((p.replies ?? 1) >= 2) return { action: 'drop' }
      p.replies = (p.replies ?? 1) + 1
      saveAccess(access)
      return { action: 'pair', code, isResend: true }
    }
  }
  if (Object.keys(access.pending).length >= 3) return { action: 'drop' }

  const code = randomBytes(3).toString('hex')
  const now = Date.now()
  access.pending[code] = { senderId, chatId, createdAt: now, expiresAt: now + 60 * 60 * 1000, replies: 1 }
  saveAccess(access)
  return { action: 'pair', code, isResend: false }
}

export async function gate(msg: Message): Promise<GateResult> {
  const access = readAccessFile()
  if (pruneExpired(access)) saveAccess(access)

  if (access.dmPolicy === 'disabled') return { action: 'drop' }

  const senderId = msg.author.id
  const isDM = msg.channel.type === ChannelType.DM

  if (isDM) return resolveDm(access, senderId, msg.channelId)

  const channelId = msg.channel.isThread() ? msg.channel.parentId ?? msg.channelId : msg.channelId
  const policy = access.groups[channelId]
  if (!policy) return { action: 'drop' }
  const groupAllowFrom = policy.allowFrom ?? []
  const requireMention = policy.requireMention ?? true
  if (groupAllowFrom.length > 0 && !groupAllowFrom.includes(senderId)) return { action: 'drop' }
  if (requireMention && !(await isMentioned(msg))) return { action: 'drop' }
  return { action: 'deliver' }
}

// Slash commands are an explicit, unambiguous trigger — no mention check needed,
// unlike plain-text guild messages. DMs still go through the same pairing/allowlist.
export type InteractionLike = {
  user: { id: string }
  channelId: string
  guildId: string | null
  channel: { isThread?: () => boolean; parentId?: string | null } | null
}

export function gateInteraction(interaction: InteractionLike): GateResult {
  const access = readAccessFile()
  if (pruneExpired(access)) saveAccess(access)

  if (access.dmPolicy === 'disabled') return { action: 'drop' }

  const senderId = interaction.user.id
  const isDM = interaction.guildId === null

  if (isDM) return resolveDm(access, senderId, interaction.channelId)

  const isThread = interaction.channel?.isThread?.() ?? false
  const channelId = isThread ? interaction.channel?.parentId ?? interaction.channelId : interaction.channelId
  const policy = access.groups[channelId]
  if (!policy) return { action: 'drop' }
  const groupAllowFrom = policy.allowFrom ?? []
  if (groupAllowFrom.length > 0 && !groupAllowFrom.includes(senderId)) return { action: 'drop' }
  return { action: 'deliver' }
}

export async function isMentioned(msg: Message): Promise<boolean> {
  const client = msg.client as Client
  if (client.user && msg.mentions.has(client.user)) return true

  const refId = msg.reference?.messageId
  if (refId) {
    if (recentSentIds.has(refId)) return true
    try {
      const ref = await msg.fetchReference()
      if (ref.author.id === client.user?.id) return true
    } catch {}
  }
  return false
}
