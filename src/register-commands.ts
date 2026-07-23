#!/usr/bin/env bun
// One-off registration script — run manually (`bun run register:commands`)
// whenever command definitions change. Not run automatically on every boot,
// to avoid rate-limit churn on frequent restarts.

import { REST, Routes } from 'discord.js'
import { DISCORD_APPLICATION_ID, DISCORD_BOT_TOKEN, DISCORD_GUILD_ID } from './config.js'
import { askCommandData } from './discord/commands/ask.js'
import { clearCommandData } from './discord/commands/clear.js'
import { resumeCommandData } from './discord/commands/resume.js'
import { compactCommandData } from './discord/commands/compact.js'

const commands = [askCommandData, clearCommandData, resumeCommandData, compactCommandData].map(c => c.toJSON())

const rest = new REST({ version: '10' }).setToken(DISCORD_BOT_TOKEN)

const route = DISCORD_GUILD_ID
  ? Routes.applicationGuildCommands(DISCORD_APPLICATION_ID, DISCORD_GUILD_ID)
  : Routes.applicationCommands(DISCORD_APPLICATION_ID)

process.stdout.write(
  `Registering ${commands.length} commands ${DISCORD_GUILD_ID ? `for guild ${DISCORD_GUILD_ID}` : 'globally (may take up to ~1h to propagate)'}...\n`,
)

const result = await rest.put(route, { body: commands })
process.stdout.write(`Done — ${Array.isArray(result) ? result.length : 0} commands registered.\n`)
