import { SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js'
import { clearChannelSession, getChannelSession } from '../../claude/sessionStore.js'
import { withChannelLock } from '../../claude/queue.js'

export const clearCommandData = new SlashCommandBuilder()
  .setName('clear')
  .setDescription('Start a brand-new Claude Code conversation in this channel')

export async function handleClear(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply()
  const channelId = interaction.channelId

  await withChannelLock(channelId, async () => {
    const existing = getChannelSession(channelId)
    if (!existing) {
      await interaction.editReply('Nothing to clear — this channel has no active conversation yet.')
      return
    }
    clearChannelSession(channelId)
    await interaction.editReply('Conversation cleared. Your next message starts a brand-new session.')
  })
}
