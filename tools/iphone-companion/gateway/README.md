# Private companion gateway

This dedicated service copies current OpenWhispr speech into a bounded, temporary
reply queue for the paired phone. It only reads the desktop visualizer link. It
has no assistant submission, desktop control, arbitrary proxy or file-read route.

From the companion directory:

```powershell
node gateway/cli.mjs serve
```

The service binds **127.0.0.1:5188 only** and prints a one-use pairing code. Open
the local browser preview, enter `http://127.0.0.1:5188` and that code. For an iPhone,
use the PC's separately configured private Tailscale HTTPS endpoint and start with
its exact origin:

```powershell
node gateway/cli.mjs serve --public-origin https://YOUR-PC.YOUR-TAILNET.ts.net
```

The hostname above is a placeholder. This command does not enable Tailscale Serve,
change tailnet grants, install software or publish the service. Serve must point
to this gateway's loopback port, and tailnet access should be limited to the intended
devices. The existing desktop visualizer/CLI services remain private to this PC.

The gateway checks the actual Host header against its loopback addresses and the
configured Tailscale hostname; forwarded headers grant no access. Browser origins
are explicitly limited to `capacitor://localhost`, the two local preview origins
on port 5187, and the configured HTTPS origin. Native requests without Origin may
use the same bearer authentication. Cookies and URL query tokens are unsupported.
Header and request timeouts are five seconds, with one-second connection checks;
pairing-body reads have their own three-second deadline.

Manage pairing while the gateway runs, using the same data directory:

```powershell
node gateway/cli.mjs pair
node gateway/cli.mjs devices
node gateway/cli.mjs revoke --id DEVICE_ID
```

`pair` rotates the code; it expires after ten minutes or five wrong attempts.
At most ten pairing requests are accepted per minute. A successful exchange
consumes the code and returns a separate random device bearer. Only its SHA-256
hash is stored on the PC. The `.companion-runtime/` directory contains device
names, IDs, credential hashes and the pairing-code hash; keep it out of source
control and transfer bundles. File permissions inherit the parent Windows
directory ACL. `--data-dir PATH` can select another private directory, and must
match across the serve/pair/devices/revoke commands.

Credential mutations use an exclusive filesystem lock across the running gateway
and management commands. A concurrent command reports busy and must be retried;
it cannot silently overwrite a successful revocation. After an interrupted write,
the lock is deliberately not taken over automatically. Stop the gateway, verify
no management command is still running, then remove only
`.companion-runtime/credentials.lock` before restarting. Do not delete the device
database to repair a stale lock.

Revocation is checked on every request and applies immediately without restarting
the gateway. It cannot recall audio a phone already downloaded. A phone can revoke
itself with authenticated `POST /disconnect`. Revoking one phone does not delete
the shared PC readback queue for other paired phones.

## HTTP contract

| Request | Result |
|---|---|
| `GET /health` | Public service name and protocol version only |
| `POST /pair` with JSON `{code,name}` | `{token,deviceId}`; name must be 1–80 characters |
| `GET /state` with `Authorization: Bearer TOKEN` | Gateway instance ID, desktop connection, retained replies, unavailable-clip notices, bounded activity summaries |
| `GET /audio/REPLY_ID` with bearer | Complete `audio/wav`, or HTTP 410 after expiration/eviction |
| `POST /disconnect` with bearer | `{revoked:true}` |

Replies are ordered oldest to newest and have a gateway-generated ID, text,
speaker identity, creation timestamp, duration in seconds and audio byte count.
At most two captures may be pending or waiting for an earlier capture. A later
completed download stays unpublished until the earlier one succeeds or fails;
the phone never sees reversed playback order caused by download timing.
The phone must use the reply ID and gateway instance ID to avoid unwanted replay
on polling/reconnect. It owns playback position; the desktop playback timestamp
is deliberately not forwarded as the phone clock.

Audio stays in memory only: up to 20 complete replies, 50 MiB total, 16 MiB per
reply, five minutes per reply and 15 minutes retention. Supported PCM/float WAV
uses one or two channels, 8–96 kHz, and 8/16/24/32-bit PCM or 32-bit float.
A gateway restart clears
the queue and changes the gateway instance ID, while device pairings persist.
Audio that finished before capture, vanished during fetching, exceeded a limit,
or was not a complete supported WAV is reported unavailable. The gateway does not
retrieve historical readbacks or promise capture of every fast desktop turn.

Captions are capped at 24,000 characters and 16,000 encoded JSON bytes per reply;
`textTruncated` identifies shortening. Audio is never truncated to meet a limit.
Activity summaries contain the selected session label and last observed status,
not full desktop transcripts or workspace paths. They describe observed activity,
not a guarantee that a task is still executing.

The PC bearer is read only from the existing local visualizer discovery file and
is sent only to `127.0.0.1`. That link is rediscovered after connection failures.
Its combined desktop change feed allows 8 MiB of JSON because the existing desktop
protocol includes all four activity channels and does not support scoped reads.
That upstream bound is separate from the phone's small summarized state response
and the unchanged 16 MiB audio cap.
The gateway does not log transcripts or credentials other than the deliberate
terminal pairing-code display.

## Validation

```powershell
node --test test/gateway*.mjs
```

The tests use temporary credential directories, synthetic WAVs and loopback mock
desktop servers. They cover pairing, revocation, Host/Origin checks, body/response
bounds, retention, missing audio, malformed WAVs and upstream cancellation. They
do not prove physical iPhone playback, Tailscale connectivity, or capture from the
user's currently running OpenWhispr instance.
