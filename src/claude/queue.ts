// Per-channel async mutex — two messages for the same Discord channel must
// never invoke `claude -p` concurrently against the same session transcript.

import { MAX_QUEUE_DEPTH } from '../config.js'

const tails = new Map<string, Promise<unknown>>()
const depths = new Map<string, number>()

export class QueueFullError extends Error {}

export async function withChannelLock<T>(channelId: string, fn: () => Promise<T>): Promise<T> {
  const depth = depths.get(channelId) ?? 0
  if (depth >= MAX_QUEUE_DEPTH) {
    throw new QueueFullError(`already ${depth} messages queued for this channel — please wait`)
  }
  depths.set(channelId, depth + 1)

  const prevTail = tails.get(channelId) ?? Promise.resolve()
  const run = prevTail.catch(() => {}).then(fn)
  tails.set(channelId, run)

  try {
    return await run
  } finally {
    depths.set(channelId, (depths.get(channelId) ?? 1) - 1)
    if (tails.get(channelId) === run) tails.delete(channelId)
  }
}
