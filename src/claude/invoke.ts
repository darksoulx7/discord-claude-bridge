// Spawns the real `claude` CLI in headless mode per message. Array-form spawn
// (no shell) means arbitrary Discord message content can never be interpreted
// as shell syntax — it's passed straight to execve as a single argv element.

import { spawn } from 'child_process'
import { randomUUID } from 'crypto'
import { CLAUDE_BIN, CLAUDE_TURN_TIMEOUT_MS, WORKSPACE_DIR } from '../config.js'

export type InvokeResult = {
  result: string
  sessionId: string
  isError: boolean
  totalCostUsd?: number
  numTurns?: number
}

export class ClaudeBinaryMissingError extends Error {}
export class ClaudeInvokeError extends Error {
  readonly stderr: string
  readonly exitCode: number | null
  constructor(message: string, stderr: string, exitCode: number | null) {
    super(message)
    this.stderr = stderr
    this.exitCode = exitCode
  }
}
export class ClaudeTimeoutError extends Error {}

export type InvokeOptions = {
  content: string
  resumeSessionId?: string
  sessionId?: string
  /** Pass '' to deny all tools (e.g. a pure-summarization turn). Omit to use the workspace default. */
  allowedTools?: string
  timeoutMs?: number
}

export function newSessionId(): string {
  return randomUUID()
}

export async function invokeClaude(opts: InvokeOptions): Promise<InvokeResult> {
  const sessionArgs = opts.resumeSessionId
    ? ['--resume', opts.resumeSessionId]
    : ['--session-id', opts.sessionId ?? newSessionId()]

  const argv = [
    '-p', opts.content,
    ...sessionArgs,
    '--permission-mode', 'dontAsk',
    '--output-format', 'json',
    ...(opts.allowedTools !== undefined ? ['--allowedTools', opts.allowedTools] : []),
  ]

  const timeoutMs = opts.timeoutMs ?? CLAUDE_TURN_TIMEOUT_MS

  return new Promise<InvokeResult>((resolve, reject) => {
    // stdin: 'ignore' — the CLI otherwise waits ~3s hoping for piped input before proceeding.
    const child = spawn(CLAUDE_BIN, argv, { cwd: WORKSPACE_DIR, stdio: ['ignore', 'pipe', 'pipe'] })

    let stdout = ''
    let stderr = ''
    let timedOut = false
    let killTimer: ReturnType<typeof setTimeout> | undefined
    let settled = false

    const termTimer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), 5000)
    }, timeoutMs)

    const cleanup = () => {
      clearTimeout(termTimer)
      if (killTimer) clearTimeout(killTimer)
    }

    child.on('error', err => {
      if (settled) return
      settled = true
      cleanup()
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        reject(new ClaudeBinaryMissingError(`${CLAUDE_BIN} binary not found on PATH`))
      } else {
        reject(new ClaudeInvokeError(err.message, stderr, null))
      }
    })

    child.stdout?.on('data', d => { stdout += d })
    child.stderr?.on('data', d => { stderr += d })

    child.on('close', code => {
      if (settled) return
      settled = true
      cleanup()

      if (timedOut) {
        reject(new ClaudeTimeoutError(`claude invocation exceeded ${timeoutMs}ms timeout`))
        return
      }
      if (code !== 0) {
        reject(new ClaudeInvokeError(`claude exited with code ${code}`, stderr, code))
        return
      }
      try {
        const parsed = JSON.parse(stdout)
        resolve({
          result: parsed.result ?? '',
          sessionId: parsed.session_id,
          isError: Boolean(parsed.is_error),
          totalCostUsd: parsed.total_cost_usd,
          numTurns: parsed.num_turns,
        })
      } catch (err) {
        reject(new ClaudeInvokeError(`failed to parse claude JSON output: ${err}`, stderr, code))
      }
    })
  })
}
