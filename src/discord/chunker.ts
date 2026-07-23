// Discord caps messages at 2000 chars. Split long replies on paragraph/line/word
// boundaries (ported from the sibling plugin's chunk(), server.ts:373-392), then
// track ``` fences across chunk boundaries so a split mid-code-block still renders
// as valid (closed) code in each message instead of leaking unclosed formatting.

import { CHUNK_TARGET } from '../config.js'

function splitOnBoundary(text: string, limit: number): string[] {
  if (text.length <= limit) return [text]
  const out: string[] = []
  let rest = text
  while (rest.length > limit) {
    const para = rest.lastIndexOf('\n\n', limit)
    const line = rest.lastIndexOf('\n', limit)
    const space = rest.lastIndexOf(' ', limit)
    const cut = para > limit / 2 ? para : line > limit / 2 ? line : space > 0 ? space : limit
    out.push(rest.slice(0, cut))
    rest = rest.slice(cut).replace(/^\n+/, '')
  }
  if (rest) out.push(rest)
  return out
}

export function chunkForDiscord(text: string, limit: number = CHUNK_TARGET): string[] {
  const raw = splitOnBoundary(text, limit)
  const out: string[] = []
  let fenceOpen = false
  for (const part of raw) {
    const prefix = fenceOpen ? '```\n' : ''
    const toggles = (part.match(/```/g) || []).length
    const nowOpen: boolean = toggles % 2 === 0 ? fenceOpen : !fenceOpen
    const suffix = nowOpen ? '\n```' : ''
    out.push(prefix + part + suffix)
    fenceOpen = nowOpen
  }
  return out
}
