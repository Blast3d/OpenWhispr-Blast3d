# Cogo desktop delivery

October 3, 2026 integration from `94592540cb89bc073e55f851e9273260a0bf98f9`
on `relay/desktop-connection-20261003`. Database tests, quality checks and
renderer build passed after packaging and mailbox fixes. Live delivery unverified.

Say `Clanker Cogo` in the foreground ChatGPT desktop conversation. Relay
remains an alias. Windows UI Automation binds one visible title/header,
process start, window handle and document, Message composer and Send runtime
IDs. Reselect after changes. Verify same-name chats manually because runtime
ID reuse and cloud conversation identity remain unverified.

Checks repeat before entry and Send. Keep the composer empty. Existing drafts
and uncertain targets block input without fallback. Send disabled leaves
`draft`. Enabled invokes Send. `submitted` requires visible echo and cleared
composer, always `cloudReceipt: false`. Confirm a real reply. UI races after
entry mean `uncertain`, distinct from `blocked`. Serialized requests,
dictation IDs and a hash-only journal prevent automatic retries across restarts.

No new credentials, API, service or wake-up. Historical mailbox requests
never auto-resend. Replay reads retained replies/questions without arming answers.
Dictate replies in the bound chat.

Package `src/helpers/windows-relay-desktop.ps1` unpacked. Only this app's
`app.asar/src/helpers` maps to `app.asar.unpacked/src/helpers`.
Source uses adjacent script. Mocked launches verify paths only.

Get separate approval before normal exit/relaunch with staging and rebinding.
Never kill or duplicate active capture. Validation needs no install/model call.
Reserved unsent marker `relay-ui-connectivity-20261003-9b734bfda72b43daa1461868ffb27f25`.
