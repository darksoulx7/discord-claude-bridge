// Headless mode has no real /compact — this is a documented approximation:
// summarize the existing session, then start a fresh one seeded with that
// summary. The original conversation is untouched and still resumable.

import { SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js'
import { invokeClaude, newSessionId } from '../../claude/invoke.js'
import { getChannelSession, upsertChannelSession } from '../../claude/sessionStore.js'
import { withChannelLock } from '../../claude/queue.js'

export const compactCommandData = new SlashCommandBuilder()
  .setName('compact')
  .setDescription('Best-effort compact: summarize and continue in a fresh session (approximation only)')

const SUMMARY_PROMPT =
  'Summarize this conversation so far in enough detail that a new conversation could continue it ' +
  'seamlessly, preserving essential context, decisions, and open threads. Do not add commentary ' +
  'outside the summary.'

export async function handleCompact(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply()
  const channelId = interaction.channelId

  await withChannelLock(channelId, async () => {
    const existing = getChannelSession(channelId)
    if (!existing) {
      await interaction.editReply('Nothing to compact yet — this channel has no active conversation.')
      return
    }

    let summary: string
    try {
      const summarized = await invokeClaude({
        content: SUMMARY_PROMPT,
        resumeSessionId: existing.sessionId,
        allowedTools: '',
      })
      summary = summarized.result
    } catch (err) {
      process.stderr.write(`discord-claude-bridge: compact summarize step failed: ${err}\n`)
      await interaction.editReply('Compact failed — your existing conversation is unaffected.')
      return
    }

    try {
      const fresh = await invokeClaude({
        content: `Context summary from a prior conversation — continue from here:\n\n${summary}`,
        sessionId: newSessionId(),
      })
      upsertChannelSession(channelId, interaction.user.id, {
        sessionId: fresh.sessionId,
        compactedFrom: existing.sessionId,
      })
      await interaction.editReply(
        '_Compacted (approximation — headless mode has no real /compact; I summarized the prior ' +
        'conversation and started a fresh session seeded with that summary). The original conversation ' +
        'is still on disk and resumable via /resume if you need the full history._',
      )
    } catch (err) {
      process.stderr.write(`discord-claude-bridge: compact reseed step failed: ${err}\n`)
      await interaction.editReply(
        'Summarized the conversation but failed to start the new session — your existing conversation is unaffected. Try again.',
      )
    }
  })
}
