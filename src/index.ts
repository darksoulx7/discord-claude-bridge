#!/usr/bin/env bun
import { DISCORD_BOT_TOKEN } from './config.js'
import { buildClient } from './discord/client.js'

process.on('unhandledRejection', err => {
  process.stderr.write(`discord-claude-bridge: unhandled rejection: ${err}\n`)
})
process.on('uncaughtException', err => {
  process.stderr.write(`discord-claude-bridge: uncaught exception: ${err}\n`)
})

const client = buildClient()
client.login(DISCORD_BOT_TOKEN)
