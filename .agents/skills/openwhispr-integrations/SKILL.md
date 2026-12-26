---
name: openwhispr-integrations
description: "Chooses and uses the OpenWhispr CLI, hosted REST API or remote MCP for notes, spaces, folders, audio and transcriptions. Not for: developing the Electron app, desktop IPC, dictation, or ordinary npm and Git commands."
---

# OpenWhispr integrations

Choose the backend before reading or changing data.

- **Terminal or local desktop data** — read [the CLI reference](references/cli.md). Check the installed binary and its help. Pin `--local` when local data must stay local. Auto mode can select a remote backend when the bridge is down.
- **Hosted integration** — read [the REST and MCP reference](references/api.md) for scopes, team spaces, response envelopes, limits and pagination. Verify current endpoints before using examples. Do not switch to hosted access to work around a failed local connection.
- **Already connected MCP** — inspect available tools and the account or space they target. Use an existing supported read operation before proposing new integration code.

Keep credentials and bridge tokens out of output. Check scope and exact record IDs before changes. Verify the result on the same backend. A successful local request does not establish that cloud data has synchronized.
