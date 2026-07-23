import { Client, GatewayIntentBits, Partials, type Interaction, type Message } from 'discord.js'
import { gate, gateInteraction, noteSent } from './gate.js'
import { AskFailure, handleAsk } from './commands/ask.js'
import { handleClear } from './commands/clear.js'
import { handleResume, handleResumeSelect, isResumeSelect } from './commands/resume.js'
import { handleCompact } from './commands/compact.js'
import { QueueFullError } from '../claude/queue.js'

export function buildClient(): Client {
  const client = new Client({
    intents: [
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    // DMs arrive as partial channels — messageCreate never fires without this.
    partials: [Partials.Channel],
  })

  client.on('messageCreate', msg => {
    if (msg.author.bot) return
    handleMessage(msg).catch(err => process.stderr.write(`discord-claude-bridge: handleMessage failed: ${err}\n`))
  })

  client.on('interactionCreate', interaction => {
    handleInteraction(interaction).catch(err =>
      process.stderr.write(`discord-claude-bridge: handleInteraction failed: ${err}\n`),
    )
  })

  client.once('clientReady', c => {
    process.stderr.write(`discord-claude-bridge: gateway connected as ${c.user.tag}\n`)
  })

  return client
}

async function handleMessage(msg: Message): Promise<void> {
  const result = await gate(msg)
  if (result.action === 'drop') return

  if (result.action === 'pair') {
    const lead = result.isResend ? 'Still pending' : 'Pairing required'
    try {
      await msg.reply(
        `${lead} — pairing code \`${result.code}\`. Ask the bot operator to add your Discord user ID ` +
        `to allowFrom in this bot's data/access.json.`,
      )
    } catch (err) {
      process.stderr.write(`discord-claude-bridge: failed to send pairing code: ${err}\n`)
    }
    return
  }

  if (!msg.content.trim()) return

  if ('sendTyping' in msg.channel) {
    void msg.channel.sendTyping().catch(() => {})
  }

  try {
    const chunks = await handleAsk(msg.channelId, msg.author.id, msg.content)
    await sendChunks(msg, chunks)
  } catch (err) {
    const text = err instanceof AskFailure
      ? err.message
      : err instanceof QueueFullError
        ? `You already have messages queued in this channel — ${err.message}.`
        : 'Unexpected error talking to Claude.'
    if (!(err instanceof AskFailure) && !(err instanceof QueueFullError)) {
      process.stderr.write(`discord-claude-bridge: unexpected ask error: ${err}\n`)
    }
    try { await msg.reply(text) } catch {}
  }
}

async function sendChunks(msg: Message, chunks: string[]): Promise<void> {
  const channel = msg.channel
  for (let i = 0; i < chunks.length; i++) {
    const text = chunks[i]!
    if (i === 0) {
      const sent = await msg.reply(text)
      noteSent(sent.id)
    } else if ('send' in channel) {
      const sent = await channel.send(text)
      noteSent(sent.id)
    }
  }
}

async function handleInteraction(interaction: Interaction): Promise<void> {
  if (interaction.isChatInputCommand()) {
    const result = gateInteraction({
      user: { id: interaction.user.id },
      channelId: interaction.channelId,
      guildId: interaction.guildId,
      channel: interaction.channel,
    })

    if (result.action === 'drop') {
      await interaction.reply({ content: 'Not authorized to use this bot here.', ephemeral: true })
      return
    }
    if (result.action === 'pair') {
      const lead = result.isResend ? 'Still pending' : 'Pairing required'
      await interaction.reply({
        content: `${lead} — pairing code \`${result.code}\`. Ask the bot operator to add your Discord user ID to allowFrom in this bot's data/access.json.`,
        ephemeral: true,
      })
      return
    }

    try {
      switch (interaction.commandName) {
        case 'ask': {
          await interaction.deferReply()
          const message = interaction.options.getString('message', true)
          try {
            const chunks = await handleAsk(interaction.channelId, interaction.user.id, message)
            await interaction.editReply(chunks[0] ?? '(empty response)')
            for (const extra of chunks.slice(1)) {
              await interaction.followUp(extra)
            }
          } catch (err) {
            const text = err instanceof AskFailure
              ? err.message
              : err instanceof QueueFullError
                ? `You already have messages queued in this channel — ${err.message}.`
                : 'Unexpected error talking to Claude.'
            if (!(err instanceof AskFailure) && !(err instanceof QueueFullError)) {
              process.stderr.write(`discord-claude-bridge: unexpected ask error: ${err}\n`)
            }
            await interaction.editReply(text)
          }
          break
        }
        case 'clear':
          await handleClear(interaction)
          break
        case 'resume':
          await handleResume(interaction)
          break
        case 'compact':
          await handleCompact(interaction)
          break
      }
    } catch (err) {
      process.stderr.write(`discord-claude-bridge: command ${interaction.commandName} failed: ${err}\n`)
      const text = 'Something went wrong handling that command.'
      try {
        if (interaction.deferred || interaction.replied) await interaction.editReply(text)
        else await interaction.reply({ content: text, ephemeral: true })
      } catch {}
    }
    return
  }

  if (interaction.isStringSelectMenu() && isResumeSelect(interaction)) {
    const result = gateInteraction({
      user: { id: interaction.user.id },
      channelId: interaction.channelId,
      guildId: interaction.guildId,
      channel: interaction.channel,
    })
    if (result.action !== 'deliver') {
      await interaction.reply({ content: 'Not authorized to use this bot here.', ephemeral: true })
      return
    }
    await handleResumeSelect(interaction)
  }
}
