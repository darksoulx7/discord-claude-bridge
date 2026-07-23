# discord-claude-bridge

A standalone Discord bot that gives Discord users real Claude Code CLI parity —
genuine `/clear`, `/resume`, and a best-effort `/compact` — by spawning the
actual `claude` binary in headless mode (`claude -p`) per message, not by
relaying chat text into an already-running interactive session.

This is a **separate bot** from the `discord` plugin (`~/.claude/plugins/cache/claude-plugins-official/discord/`).
It needs its own Discord Application and bot token; nothing about your
existing plugin bot changes.

## How it works

Every message this bot receives spawns a fresh, one-shot `claude -p "<message>" --resume <sessionId>`
(or `--session-id <newId>` for the first message in a channel) child process,
parses its JSON output, and replies with the result. A `channelId -> sessionId`
mapping in `data/sessions.json` gives the headless CLI real conversation
continuity across those separate process invocations — this is Anthropic's own
documented pattern for headless multi-turn chaining, not a hack.

`claude -p` has no headless equivalent of `/compact` (it's an interactive-TUI-only
feature) — this bot's `/compact` is a summarize-and-restart approximation, and
says so when you run it.

## Setup

1. **Discord Developer Portal** (https://discord.com/developers/applications):
   - New Application → **Bot** tab → copy the token → put it in `.env` as `DISCORD_BOT_TOKEN`.
   - Bot tab → enable **Message Content Intent** (privileged intent — required to read plain message text).
   - **General Information** tab → copy the Application ID → `.env` as `DISCORD_APPLICATION_ID`.
   - **OAuth2 → URL Generator** → scopes: `bot` **and** `applications.commands` (the second one is what makes slash commands work at all). Bot permissions: View Channels, Send Messages, Send Messages in Threads, Read Message History, Embed Links. Open the generated URL and invite the bot to your server.
   - Optional, for instant command propagation during development: copy your test server's ID into `.env` as `DISCORD_GUILD_ID`. Leave unset for global (production) commands — those take up to ~1h to appear everywhere.

2. **Install & register commands:**
   ```sh
   cd ~/.claude/discord-claude-bridge
   bun install
   cp .env.example .env   # then fill it in
   bun run register:commands
   ```

3. **Allow yourself access.** `data/access.json` already has this machine's
   known Discord user ID in `allowFrom`, so DMs work immediately. To use it in
   a server channel, add that channel's ID under `groups`:
   ```json
   { "groups": { "<channel_id>": { "requireMention": true, "allowFrom": [] } } }
   ```
   Mentioning the bot (or replying to one of its messages) in that channel
   then works the same way the existing plugin bot's channels do. There's no
   pairing-approval skill for this bot (unlike `/discord:access` for the
   plugin) — approve a pairing code by hand: move the sender's ID from
   `pending` into `allowFrom` in `data/access.json`.

4. **Run it:**
   ```sh
   bun src/index.ts
   ```

## Commands

- `/ask <message>` — send a message to Claude Code (same pipeline as mentioning/DMing the bot with plain text).
- `/clear` — drop this channel's session mapping; the next message starts a brand-new conversation.
- `/resume` — pick from this channel's previous sessions (ephemeral select menu) and continue one.
- `/compact` — summarize the current session and restart in a fresh one seeded with that summary. **Approximation only** — headless mode has no real compaction; the original conversation stays on disk and is reachable via `/resume`.

Plain-text messages (DM, or `@mention`/reply in an opted-in channel) go
through the same pipeline as `/ask`.

## Permissions

Every `claude -p` call runs with `--permission-mode dontAsk` from a fixed,
deliberately empty `workspace/` directory, with `workspace/.claude/settings.json`
allowing only read-only tools (`Read`, `Grep`, `Glob`) and denying
`Bash`/`Edit`/`Write`/`WebFetch`/`WebSearch` by default. This is a chat/Q&A
surface, not an autonomous coding agent. Loosen the allowlist deliberately if
you want the bot to do more — understand the tradeoff before you do (a bot
with unattended `Bash`/`Edit` access has no human in the loop to catch a bad
tool call).

## Running in the background (launchd)

Installed at `~/Library/LaunchAgents/com.elitewaresolutions.discord-claude-bridge.plist`.
`RunAtLoad` means it starts automatically on login/reboot; `KeepAlive` means
launchd restarts it automatically if it ever crashes. Logs go to `logs/out.log`
and `logs/err.log` (not the terminal — there's nothing to watch live, see
"How it works" above).

> Before relying on this: launchd's environment is much sparser than your
> shell's (no custom PATH, and Keychain-based OAuth login can fail from a
> background daemon). Both bit us in initial setup — see **Troubleshooting**
> below, specifically `CLAUDE_BIN` and the Keychain Access Control fix.

**Service management commands:**

| Action | Command |
|---|---|
| Start it (load + run now) | `launchctl load -w ~/Library/LaunchAgents/com.elitewaresolutions.discord-claude-bridge.plist` |
| Restart it (e.g. after a code change) | `launchctl kickstart -k gui/$UID/com.elitewaresolutions.discord-claude-bridge` |
| Stop it but keep it registered (won't restart on login until re-loaded) | `launchctl unload ~/Library/LaunchAgents/com.elitewaresolutions.discord-claude-bridge.plist` |
| Fully uninstall (stop + deregister) | `launchctl bootout gui/$UID/com.elitewaresolutions.discord-claude-bridge` |
| Check whether it's running | `launchctl list \| grep discord-claude-bridge` (shows PID and last exit status — `0` is clean) |
| Watch live logs | `tail -f ~/.claude/discord-claude-bridge/logs/out.log ~/.claude/discord-claude-bridge/logs/err.log` |

If you edit source files, the running service is still executing the old
code until you restart it — `launchctl kickstart -k ...` after every change.
`bun run register:commands` is separate and only needed when the *slash
command definitions themselves* change (name/description/options), not on
every restart.

## Troubleshooting

Two environment gotchas showed up going from "works when I run it by hand" to
"works as a launchd background service" — both are macOS/launchd-specific and
worth knowing before you hit them again (e.g. on a fresh machine, or moving to
a different service manager).

### Bot replies "Claude CLI not available on this host — contact the bot operator"

`err.log` will show `claude binary not found on PATH`. launchd services don't
source your shell profile, so PATH customizations (Homebrew, `~/.local/bin`,
nvm, etc.) aren't visible to them — a bare `spawn('claude', ...)` fails even
though `claude` works fine when you type it in Terminal.

**Fix:** set `CLAUDE_BIN` in `.env` to the absolute path from `which claude`
(e.g. `/Users/elitewaresolutions/.local/bin/claude`) instead of relying on
PATH lookup. `src/config.ts` already reads this override. Restart the service
after changing it.

### Bot replies with an error and logs show `"result":"Not logged in · Please run /login"`

This can happen even after fixing the PATH issue above — it's a *second*,
unrelated problem. Claude Code's OAuth login is read from macOS Keychain (item
`Claude Code-credentials`). Keychain access-control lists are scoped to the
requesting process/binary; a background `launchd` daemon apparently doesn't
qualify as an already-trusted context the way an interactive Terminal session
does, so the keychain read is denied immediately (no prompt, no hang — it just
fails fast) even though the same `claude -p` command works perfectly when run
by hand.

**Fix:**
1. Open **Keychain Access** → search `Claude Code` → double-click
   **Claude Code-credentials** → **Access Control** tab.
2. Either add the specific `claude` binary as an always-allowed app, or (more
   durable, since the binary lives at a version-specific path like
   `~/.local/share/claude/versions/<version>/` that changes on every update)
   select **"Allow all applications to access this item."**
3. **Save Changes** — macOS will prompt for your account password.
4. Restart the service: `launchctl kickstart -k gui/$UID/com.elitewaresolutions.discord-claude-bridge`.

If you'd rather not touch Keychain ACLs at all, the alternative is setting
`ANTHROPIC_API_KEY` (a real Anthropic Console API key) so the CLI authenticates
via API key instead of OAuth/Keychain — simpler and keychain-independent, but
billed separately via Anthropic Console pay-as-you-go rather than your existing
Claude subscription. Not needed here since the Keychain fix above worked.

## Known limitations

- **No real `/compact`** — see above, it's a summarize-and-restart approximation.
- **`/resume` is scoped per-channel/user** — it won't show sessions started from a different channel, even though they physically share one `~/.claude/projects/<...>/` transcript folder. This is deliberate (privacy), not a bug.
- **One message at a time per channel** — a per-channel queue (depth 3) prevents concurrent `claude -p` calls from racing the same session transcript; a 4th queued message gets a "please wait" reply instead of piling up unboundedly.
