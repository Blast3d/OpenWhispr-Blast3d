# Cogo desktop delivery

Source integration: October 3, 2026. The original candidate used baseline
`94592540cb89bc073e55f851e9273260a0bf98f9` on isolated branch
`relay/desktop-connection-20261003`. Its packaging and historical-question
guidance repairs are included in the current source. Final required-database
tests, quality checks and renderer build pass; live UI delivery remains unverified.

`Clanker Cogo` binds one visible Cogo document/header and its Message composer
and Send button in the existing ChatGPT desktop app. The legacy Relay command
and title are also recognized. Ordinary Cogo dictation
uses Windows UI Automation text entry. With the existing send setting disabled,
it leaves an unsent draft. With it enabled, it invokes that composer's Send button.
The app must remain in the foreground, with an initially empty composer.

No API endpoint, credentials, network service, mailbox replay, or agent wake-up is
introduced. Historical mailbox replies retain their existing readback handling.
Historical questions are labeled as mailbox questions. Replay reads their saved
text; it neither arms the former mailbox-answer route nor enters text into chat.
To answer in desktop chat, open the intended Cogo conversation, select Cogo,
and manually dictate the answer. Historical requests remain retained and are
never resent automatically.
Binding covers the selected view's actual title, process start time, window handle and
document/composer/Send runtime IDs. An immutable parent/cloud conversation UUID
has not been verified. Changed bound controls invalidate the binding and require
selecting Cogo again. Whether navigation between same-name conversations reuses
those runtime IDs remains unverified; check the intended view before
dictating.

Input is refused when the destination, focus, controls or draft cannot be checked.
After input starts, a lost or incomplete receipt is uncertain and cannot trigger
an automatic retry. Per-dictation IDs and a hash-only journal also retain that
restriction across restart. Concurrent requests are serialized. Existing drafts
are preserved, and there is no generic paste or passive mailbox fallback.

The external Windows helper lives at `src/helpers/windows-relay-desktop.ps1`.
The builder includes the helper directory and explicitly unpacks this script.
Source runs use the adjacent helper; packaged runs resolve only this app's exact
`app.asar/src/helpers` directory to `app.asar.unpacked/src/helpers`. A similarly
named source directory is not redirected. The packaging path tests mock the
process launch and verify source/packaged file closure without operating the UI.

`submitted` requires an observed UI echo and cleared composer. It always reports
`cloudReceipt: false`; an actual response in the selected conversation is
required for the end-to-end proof. `draft`, `blocked` and `uncertain` remain
distinct. A draft is not sent. No Windows UI operation is atomic against a person
changing the UI at the same instant; checks occur again immediately before entry
and Send, and an ambiguous later result remains uncertain.

The running app has not been replaced. Activation requires its normal exit and
relaunch with the integrated source, preserving the staging
profile, followed by opening Cogo in the foreground and selecting it again.
Approve that disruptive action separately. Do not kill the app or start a second
instance while it is capturing audio. Existing dependencies can be used read-only
for validation; no install or model call is necessary.

Synthetic live-test marker reserved, not yet sent:
`relay-ui-connectivity-20261003-9b734bfda72b43daa1461868ffb27f25`.
