import {
  ActionRowBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js'
import { listSessionLogForScope, upsertChannelSession } from '../../claude/sessionStore.js'
import { listTranscripts } from '../../claude/transcripts.js'
import { withChannelLock } from '../../claude/queue.js'

export const resumeCommandData = new SlashCommandBuilder()
  .setName('resume')
  .setDescription('Pick a previous conversation to continue in this channel')

const RESUME_SELECT_ID = 'discord-claude-bridge:resume'

function relativeTime(d: Date): string {
  const diffMs = Date.now() - d.getTime()
  const mins = Math.round(diffMs / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return `${days}d ago`
}

export async function handleResume(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ ephemeral: true })
  const channelId = interaction.channelId

  const scoped = listSessionLogForScope(channelId)
  const sessionIds = new Set(scoped.map(e => e.sessionId))
  const candidates = listTranscripts(sessionIds).slice(0, 25)

  if (candidates.length === 0) {
    await interaction.editReply('No previous sessions found for this channel.')
    return
  }

  const menu = new StringSelectMenuBuilder()
    .setCustomId(RESUME_SELECT_ID)
    .setPlaceholder('Pick a conversation to resume')
    .addOptions(
      candidates.map(c => ({
        label: c.label.slice(0, 100),
        description: `Last active ${relativeTime(c.lastActivity)}`.slice(0, 100),
        value: c.sessionId,
      })),
    )

  const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)
  await interaction.editReply({ content: 'Choose a conversation to resume in this channel:', components: [row] })
}

export function isResumeSelect(interaction: StringSelectMenuInteraction): boolean {
  return interaction.customId === RESUME_SELECT_ID
}

export async function handleResumeSelect(interaction: StringSelectMenuInteraction): Promise<void> {
  const channelId = interaction.channelId
  const sessionId = interaction.values[0]
  if (!sessionId) return

  await withChannelLock(channelId, async () => {
    upsertChannelSession(channelId, interaction.user.id, { sessionId, incrementTurn: false })
    await interaction.update({ content: `Resumed. New messages in this channel continue that conversation.`, components: [] })
  })
}
