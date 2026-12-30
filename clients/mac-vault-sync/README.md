# mac-vault-sync

One-shot Node.js 26 agent that pulls `GET /api/export/delta` from your Optima API (over Cloudflare
Tunnel) and writes the Obsidian notes into your Helumi-synced vault folder. macOS `launchd` runs it
every 30 minutes.

## What it does

1. Reads the last cursor from `OPTIMA_SYNC_STATE_FILE`.
2. Calls `/api/export/delta?since=<cursor>` with a scoped Bearer token. Redirects are refused, so
   the token is never sent anywhere else.
3. Checks every returned path. Only `Daily|Meetings|Projects|Ideas|People|Finance/<name>.md` and
   `_backups/optima-graph.json` are accepted. If any path is absolute, contains a `..` segment, a backslash,
   or a control character, or points at a hidden file or an unknown folder, the whole run stops
   before anything is written. The vault root and managed folders must be real directories,
   not symlinks. Duplicate node IDs and paths that differ only by case or Unicode normalization
   are rejected within a delta.
4. Writes each file to a temp file and renames it into place, so Obsidian never sees a
   half-written file. When a note is renamed, the old file is removed.
5. Saves the new cursor only after every write succeeds. The API fails the delta if an
   authorized record cannot be decrypted, and the client rejects a cursor older than its
   saved cursor. Neither failure advances local state.

## Token scope

Create a dedicated token in `OPTIMA_API_TOKENS` with the `export` capability. Add only the privacy
tiers you want written to the vault. Anything outside those tiers is never decrypted on the server.

```json
{
  "name": "mac-vault",
  "token": "<openssl rand -hex 32>",
  "scopes": ["export", "tier:standard", "tier:work_confidential"]
}
```

> Notes for `personal_private`, `private_health`, or `financial` are written to the vault as
> **decrypted Markdown**. Add those tiers only if your vault storage is private to you.

## Setup

```bash
# 1. Install only this client and its workspace deps
pnpm install --filter @optima/mac-vault-sync...

# 2. Store the token in the login Keychain (it is never written to the plist)
security add-generic-password -U -s optima-vault-sync -a optima -w '<token>'

# 3. Try a manual run
OPTIMA_API_URL=https://optima.example.com \
OPTIMA_VAULT_DIR="$HOME/Helumi/Obsidian/Optima" \
pnpm --filter @optima/mac-vault-sync sync

# 4. Install the LaunchAgent: edit the placeholders first (use absolute paths; check `which node`)
mkdir -p ~/Library/Logs/Optima
cp launchd/com.optima.vault-sync.plist ~/Library/LaunchAgents/
plutil -lint ~/Library/LaunchAgents/com.optima.vault-sync.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.optima.vault-sync.plist
launchctl kickstart -k gui/$(id -u)/com.optima.vault-sync   # run now
tail -f ~/Library/Logs/Optima/vault-sync.log

# Uninstall
launchctl bootout gui/$(id -u)/com.optima.vault-sync
```

The first run may show a Keychain prompt. Choose **Always Allow** so later runs work unattended.

## Environment

| Variable                                    | Default                                                      | Purpose                                                                    |
| :------------------------------------------ | :----------------------------------------------------------- | :------------------------------------------------------------------------- |
| `OPTIMA_API_URL`                            | —                                                            | API base URL. Must be `https://`; `http://` is allowed only for localhost. |
| `OPTIMA_VAULT_DIR`                          | —                                                            | Absolute path to the Obsidian vault folder synced by Helumi.               |
| `OPTIMA_SYNC_KEYCHAIN_SERVICE` / `_ACCOUNT` | `optima-vault-sync` / `optima`                               | Where the token is stored in the Keychain.                                 |
| `OPTIMA_SYNC_TOKEN`                         | —                                                            | Optional raw token. Overrides the Keychain; meant for testing.             |
| `OPTIMA_SYNC_STATE_FILE`                    | `~/Library/Application Support/Optima/vault-sync-state.json` | Cursor plus a map of note id to path. Delete it to force a full re-sync.   |
| `OPTIMA_SYNC_TIMEOUT_MS`                    | `120000`                                                     | Request timeout.                                                           |

No Helumi? Use the server-side Git adapter instead: `pnpm --filter @optima/exporter export:git`.
See `.env.example`.
