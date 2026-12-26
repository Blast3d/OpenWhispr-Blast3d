# Private companion gateway

Read-only visualizer feed. No submission, control, proxy or arbitrary file access. From companion root run

```powershell
node gateway/cli.mjs serve
```

Pair preview at `http://127.0.0.1:5188` with printed code. Substitute the PC’s private HTTPS origin for iPhone.

```powershell
node gateway/cli.mjs serve --public-origin https://YOUR-PC.YOUR-TAILNET.ts.net
```

Configure Tailscale Serve separately on loopback port 5188. Limit device grants. Keep desktop services private.

- Binds `127.0.0.1:5188` only. Actual Host must match loopback or configured Tailscale host. Forwarded headers grant nothing.
- Allowed browser origins are `capacitor://localhost`, local previews on port 5187 and configured HTTPS. Native requests may omit Origin. No cookies or query tokens.
- Headers/requests time out after 5 seconds, pairing bodies after 3. Connection checks run every second.

Manage live with matching `--data-dir PATH` if set.

```powershell
node gateway/cli.mjs pair
node gateway/cli.mjs devices
node gateway/cli.mjs revoke --id DEVICE_ID
```

`pair` rotates the code. It expires after ten minutes, five failures or one success (ten requests/minute). PC stores SHA-256 hashes of codes and random device bearers. Keep `.companion-runtime/` private, including names and IDs. Windows inherits parent ACLs. Exclude from Git and transfers.

Retry busy credential commands. After interrupted writes, stop gateway and confirm no management process remains. Remove only `.companion-runtime/credentials.lock`, preserve database and restart.

Check revocation per request. Downloads and shared queue persist.

## HTTP contract

- `GET /health` — public service/version.
- `POST /pair` — `{code,name}` (1–80 characters) returns `{token,deviceId}`.

Remaining routes require `Authorization: Bearer TOKEN`.

- `GET /state` — instance ID, connection, replies, unavailable notices and activity.
- `GET /audio/REPLY_ID` — complete `audio/wav` or 410 after expiry/eviction.
- `POST /disconnect` — self-revoke, `{revoked:true}`.

Two pending captures maximum. Publish oldest first, including ID, text, speaker, timestamp, seconds and bytes. Track reply and instance IDs against replay. Use phone playback clock. Restart clears audio and changes instance ID, preserving pairings.

RAM holds 20 replies/50 MiB/15 minutes. Each WAV allows 16 MiB/5 minutes, 1–2 channels, 8–96 kHz, 8/16/24/32-bit PCM or 32-bit float. Missed, vanished, oversized or invalid clips report unavailable. No truncation or historical retrieval.

`textTruncated` flags captions shortened at 24,000 characters or 16,000 JSON bytes. Activity shows session label and last status only. Rediscover desktop bearer locally on failure and send only to `127.0.0.1`. Combined four-channel feed allows 8 MiB JSON upstream. Never log transcripts or credentials beyond terminal pairing code.

## Validation

```powershell
node --test test/gateway*.mjs
```

Loopback fixtures test access, limits, malformed WAVs and cancellation. Check phone playback, Tailscale and live capture separately.
