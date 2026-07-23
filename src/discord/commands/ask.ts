// Core "send a message to Claude" pipeline — shared by the /ask slash command
// and plain mention/DM text handling, so there's exactly one code path that
// talks to the CLI and manages session continuity.

import { SlashCommandBuilder } from 'discord.js'
import {
  ClaudeBinaryMissingError,
  ClaudeInvokeError,
  ClaudeTimeoutError,
  invokeClaude,
} from '../../claude/invoke.js'
import { getChannelSession, upsertChannelSession } from '../../claude/sessionStore.js'
import { withChannelLock } from '../../claude/queue.js'
import { chunkForDiscord } from '../chunker.js'

export const askCommandData = new SlashCommandBuilder()
  .setName('ask')
  .setDescription('Send a message to Claude Code')
  .addStringOption(o => o.setName('message').setDescription('What do you want to ask?').setRequired(true))

export class AskFailure extends Error {}

export async function handleAsk(channelId: string, userId: string, content: string): Promise<string[]> {
  return withChannelLock(channelId, async () => {
    const existing = getChannelSession(channelId)

    try {
      const result = await invokeClaude({ content, resumeSessionId: existing?.sessionId })
      upsertChannelSession(channelId, userId, { sessionId: result.sessionId })
      return chunkForDiscord(result.result)
    } catch (err) {
      if (err instanceof ClaudeBinaryMissingError) {
        process.stderr.write(`discord-claude-bridge: ${err.message}\n`)
        throw new AskFailure('Claude CLI not available on this host — contact the bot operator.')
      }
      if (err instanceof ClaudeTimeoutError) {
        throw new AskFailure('That took too long and was cancelled. Your session is unaffected — try again.')
      }
      if (err instanceof ClaudeInvokeError && existing?.sessionId) {
        // Resume target may be missing/expired — self-heal with a fresh session.
        process.stderr.write(
          `discord-claude-bridge: resume failed for channel ${channelId} (exit ${err.exitCode}): ${err.stderr}\n`,
        )
        try {
          const fresh = await invokeClaude({ content })
          upsertChannelSession(channelId, userId, { sessionId: fresh.sessionId })
          return [
            "_Your previous session couldn't be resumed (it may have expired) — I started a new one._",
            ...chunkForDiscord(fresh.result),
          ]
        } catch (err2) {
          process.stderr.write(`discord-claude-bridge: fresh-session retry also failed: ${err2}\n`)
          throw new AskFailure('Claude hit an error and a retry also failed. Please try again in a moment.')
        }
      }
      if (err instanceof ClaudeInvokeError) {
        process.stderr.write(`discord-claude-bridge: claude exited ${err.exitCode}: ${err.stderr}\n`)
        throw new AskFailure(`Claude exited with an error (code ${err.exitCode}).`)
      }
      process.stderr.write(`discord-claude-bridge: unexpected error invoking claude: ${err}\n`)
      throw new AskFailure('Unexpected error talking to Claude.')
    }
  })
}
