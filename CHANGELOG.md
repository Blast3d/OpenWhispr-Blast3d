# Changelog

Release highlights by version. Each entry keeps the original change heading or a short description, with issue numbers and contributor credits where supplied.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.10.2] - 2026-09-15

### Notes

- Generate AI Summary with your own API key or an enterprise provider no longer times out on a real transcript. Note formatting waits up to ten minutes without resending timed-out requests. Dictation cleanup keeps its 30-second deadline. (#2204)
- A recording with nothing in it gets a one-line summary instead of an error. Edited prompts stay unchanged. (#2201, thanks @Chadpiha)

### Assistant

- OpenRouter models can read screenshots again. (#2203, thanks @fthozdemir)

## [1.10.1] - 2026-09-14

### Notes

- "Enhanced" is now "AI Summary". (#2163)
- **Generate AI Summary no longer saves your transcript back as the "Enhanced" note.** With an OpenAI reasoning model such as GPT-5.6 Terra, the summary could finish with no error and an Enhanced tab that was just the raw transcript run together. Whenever the model returned no text, the OpenAI provider fell back to handing its input straight back, and the app saved that as the enhanced note. The fallback now only applies to plain dictation cleanup, which its callers already guard; a summary or any other prompted task reports an error instead, including a refusal or a response that ran out of tokens before writing anything. Every other reasoning path, bring-your-own-key, local, enterprise, and OpenWhispr Cloud alike, also reports an error on a blank result rather than saving a blank page. OpenAI's reasoning models additionally get at least 25k output tokens so hidden reasoning cannot crowd out the answer.
- Notes open on their AI Summary when one exists. (#2196)
- Detailed Notes gets a shorter, sharper prompt.
- New note is a split button in the top bar. (#2163)
- No more duplicate date headers. (#2000, thanks @hsusul)

### Meetings

- The recording timer survives switching notes. (#2162)
- A meeting that ends on its own still offers Generate AI Summary. (#2162)
- The post-meeting notification is gone. (#2192, #2197)
- Windows system-audio capture ignores a stopped helper's last words. (#2017, thanks @hsusul)

### Team spaces

- One Settings dialog per space. (#2186)
- **Members is one flat list of people.** Space settings → **Members** now shows everyone with access in a single roster whether they were added directly or through a group, with rows marked _via Design_ where a group is what grants it. Each row carries one quiet menu — **Admin** and **Member** with a line explaining each, then **Remove** for direct members; a role inherited from a group cannot be lowered here and the menu says so. **Add people** searches the workspace roster and adds someone directly, and typing an unknown email invites them to the workspace and the space in one step. Groups move to a collapsed **Groups with access** section keeping the existing assign, access-cap and unassign controls. Creating a space no longer requires a group: name and icon, then people and groups if you want them, and whoever creates it becomes its admin. Leaving drops only your direct membership and tells you when a group still grants access; removing a direct member says the same. Teams are called **Groups** in workspace copy across all 11 locales — "Teamspaces" and copy about the human team are unchanged. (#2194)
- **A built-in emoji picker replaces the OS panel.** The system emoji panel behaved differently on every platform and never worked on Linux, which only ever saw a fallback grid. The new picker is searchable and categorised, with keyboard navigation, recents and a **Remove** action, and its labels and search terms are translated into ten languages from emojibase data. Emoji the OS font cannot draw are hidden after a one-time check; country flags are hidden on Windows, which has none. (#2186)
- **Invite your team from the sidebar.** Workspace owners and admins get an **Invite your team** row above **Get a free month** that opens the existing invitation dialog for their workspace. Members, signed-out users and users with no workspace do not see it, since the invitation call requires the admin role. (#2181)
- **An existing Screen Recording grant counts as the screen-context opt-in.** Resetting onboarding on macOS no longer shows the row as disabled while the OS permission is already granted. Windows keeps its explicit Enable. (#2186)

### Dictation

- Windows pins the real microphone again. (#2180, thanks @Chadpiha)
- Dictation starts listening sooner on Windows. (#2178)
- Learned corrections skip everyday words. (#2178)
- The dictation pill stops jumping while you talk. (#2185, ported from #1995 by @hsusul)
- The Linux dictation pill stays hoverable. (#2161, thanks @boseq)
- **A cleanup reply the model cut short is no longer pasted.** When cleanup hit its output-token limit, the truncated text was pasted as if it were complete, so a long dictation could end mid-sentence with no warning. Cleanup now requires a complete reply: a truncated or empty one keeps your raw transcript, pastes that instead, and raises the **Cleanup failed** toast with a translated reason. Retrying cleanup from history reports the failure rather than saving the partial text, and Gemini's output cap is removed so a heavy-thinking model cannot trip it. (#2130)
- Gemini cleanup no longer pastes a half-finished dictation. (#2092, thanks @IdrisGit)
- Snippets whose trigger starts with the assistant's name expand instead of waking it. (#2153)
- Quick actions in the tray and the pill. (#2163)
- Windows: a dictation started from the tray pastes where you were working. (#2163)

### Transcription

- Long local dictations transcribe faster. (#2178)
- Local dictation skips a decode step after you stop. (#2179)
- Your own Deepgram key works again. (#2140, thanks @nikhilmaddirala)
- Your own AssemblyAI key works in Note Recording again. (#2140, thanks @nikhilmaddirala)
- **Local transcription no longer silently drops parts of a recording.** whisper.cpp decodes audio in 30-second windows, and the app was starting whisper-server with `--no-timestamps`. Without timestamp tokens the decoder cannot report where it stopped inside a window, so whisper.cpp skipped to the next 30-second mark regardless and the speech in between was discarded — with no gap or warning, and the surviving text still reading as a complete thought. Dictation was the most exposed, but notes and meeting recordings lost the same words whenever a passage ran up to a window boundary. The 60-character segment wrap that `--no-timestamps` was there to suppress is now switched off directly, so words still never split mid-word. (#2150)
- **Upload takes video and almost any audio container.** The Upload view refused MPEG audio, video with a speech track (`.mp4`, `.mov`, `.mkv`, `.3gp`) and lossless formats like `.aiff`, `.wma` and `.caf`, even though the bundled FFmpeg decodes every one of them, and dropping such a file did nothing at all. One shared extension list now drives the drop zone and the native file dialog; local engines already decode through FFmpeg, and for OpenWhispr Cloud and bring-your-own-key uploads a container the provider would reject is re-encoded once to mono 16 kHz MP3 on the way out, with the temp file removed afterwards. The nine formats that worked before still upload byte for byte. Files the app cannot read are listed as skipped, with the reason, instead of being ignored. (#2193, fixes #2188)
- Uploads and meetings use the local engine you chose in onboarding. (#2033, thanks @hsusul)
- The download tray says Installing once extraction starts. (#2137)
- Orukeet installs count on Hugging Face. (#2157, thanks @Nathan-Roll1)

### AI models

- Local models size their context to the request. (#2155, fixes #2142)
- OpenCode Go works as a custom OpenAI-compatible provider. (#2146, thanks @L4XB, fixes #2145)

### Settings

- **Reset app data restarts the app.** The reset closed the local database and stopped local services, then only reloaded the window, so dictations still pasted but were never saved to history and semantic search stayed down until you quit and relaunched. Reset, and Delete account with device erase, now relaunch the app through the normal quit path. The relaunch drops `--hidden` so a login-started process comes back with a window, drops a stale sign-in deep link so the session the reset just cleared is not restored, defers a downloaded update so it cannot replace the executable mid-restart, and on AppImage hands off to a shell that waits for the mount to release before starting the file again. (#2134, fixes #2132)
- The organisation-managed notice sits where it belongs. (#2163)

### CLI

- **List and search endpoints reject bad `limit` and `folder_id` values.** The local CLI bridge converted query parameters with `Number()`, so `?limit=abc` or `?folder_id=-1` became `NaN` or a negative number that flowed straight into SQL and returned an empty 200 rather than an error. Those parameters must now be positive integers and anything else is a 400 `validation_error`, in line with the bridge's error contract. (#2015, thanks @hsusul)

### Assistant

- Voice Assistant on OpenWhispr Cloud with a stray "Separate vision model" switch. (#2139)
- Assistant answers render tables. (#2131)
- Long assistant answers stream more smoothly. (#2171)

## [1.10.0] - 2026-09-11

### Look and feel

- **A new shell.** The main window's content sits in an inset, rounded container on a sunken backdrop, with a top bar carrying the sidebar toggle, the page title, and a ⌘K search for notes and transcripts. The sidebar drops its own search box and border, scrollbars are hidden on the content area and the notes tree, and the toggle glides with the sidebar when it collapses instead of jumping. Back to notes now also works with a note open in a narrow window; it only handled meeting mode before.
- **Home redesigned.** Transcriptions are grouped by day in one rounded container with hairline dividers, time on top, and Copy plus a kebab menu revealed on hover. Upcoming events show up to five day cards with weekday headers, today in brand blue, attendee stacks, and a hover-revealed Join & transcribe that fades over long titles. Events with nobody but you are hidden. Empty states are proper cards with guidance and one action.
- **Yowza and Nucleo.** The UI is set in the Yowza brand font with Yowza Soft for headings, and the lucide icons are replaced by the vendored Nucleo outline set behind the same names. The font files are licensed and fetched at build time from the private brand-assets release; builds without access fall back to Noto Sans. (#2117)
- **Brand glass.** Primary buttons, the mic and send circles, the today header, and the onboarding brand tile share one blue glass surface derived from the app icon, and the primary colour tokens follow it. Onboarding speaks the same blue as the rest of the app in both themes.
- **A contrast floor.** Labels, icons, borders, and placeholders across the control panel were raised to a minimum contrast so nothing sits below legibility.
- **Arabic.** The eleventh UI language, with full right-to-left layout, bidi isolation for user text, and localized prompts. (#1869)

### Updates

- **Automatic updates replace the update popup.** A new Automatic updates toggle under Settings → System downloads updates in the background and installs them when the app next quits. It is on for new installs; existing installs keep today's flow until they opt in: the app still checks for updates, and the sidebar Update Available button and Settings → System let you download and install by hand. The update-available popup window and the App updates notification toggle are gone. On Linux the toggle and the check only appear for AppImage installs, since deb, rpm and tar.gz packages are updated by the package manager. (#2120)
- No more update error popups.

### Enterprise

- **Managed transcription.** Workspaces on Azure OpenAI or AI Foundry can distribute a speech-to-text deployment to every member, with no API keys on user machines. Dictation, retry from history, and file upload use it; meeting recording keeps its existing lanes, and Enterprise cloud is now a selectable transcription mode when workspace policy allows it. Members need 1.10.0 or later — an older build is not offered the mode at all — so set Minimum app version to 1.10.0 before making enterprise cloud the only allowed mode. (#1964)
- Managed enterprise providers no longer require SSO. (#1964)
- AWS Bedrock failures explain themselves. (#1981)

### Transcription

- Orukeet is the recommended local model. (#2085, #2114)
- Local models are up to three times faster on Apple silicon. (#2116)
- **gpt-transcribe is the new OpenAI default.** OpenAI deprecated whisper-1, gpt-4o-transcribe and gpt-4o-mini-transcribe on 2026-08-26, with removal set for 2027-02-26. New bring-your-own-key selections land on gpt-transcribe instead. Nothing stored is rewritten — the three deprecated models stay selectable and reach the API untouched — so an existing setup keeps working until you change it. On gpt-transcribe your custom dictionary rides the model's dedicated keywords channel, one term per field, rather than being flattened into the prompt. (#2076)
- Deepgram and AssemblyAI join as streaming providers. (#2063)
- Gemini Live streams dictation. (#2062)
- **Groundwork for gpt-live-transcribe.** The realtime client can now run OpenAI's realtime successor to gpt-4o-mini-transcribe when the server mints such a session. Nothing switches yet: no picker change and no default change. Note recording cannot route onto it. (#2077)
- Cohere Transcribe runs locally. (#1949)
- Cohere Transcribe rejected some perfectly ordinary language codes. (#1967, thanks @hsusul)
- Long custom dictionaries were being cut roughly in half. (#1632)
- Local dictations that came back as pieces of your own dictionary. (#1960)
- The dictionary-echo check ran even where no dictionary was sent. (#1929, thanks @AdityaPainuli)

### Meetings

- Recording works again after a reload.
- **Smoother notification swipe.** The meeting notification card follows your pointer, fades as it goes, and leaves through the edge you dragged it toward. The window no longer shows scrollbars mid-animation, and on macOS it now sits above every other window, including OpenWhispr's own floating panels.
- Meeting recordings that went silent partway through on macOS. (#2040, thanks @alekc)
- Playback no longer raises a meeting prompt. (#2071)

### Dictation

- Push-to-talk no longer loses a dictation that hits the safety ceiling. (#2102)
- The cancel button pours out of the recording pill. (#1886)
- Copying part of an Assistant response. (#2035, thanks @dajiaohuang)
- A failed paste no longer costs you the transcript. (#1979)
- Windows and Linux media pause/resume no longer block the main process. (#2073)

### Notes

- The note editor was redesigned.
- The Transcript tab is always reachable.
- New notes start recording.
- Generate AI Summary after a recording.
- Two new built-in actions.
- **Folder search in the note header is legible again.**
- Notes created offline could take a long time to reach mobile. (#2065)
- **Granola imports silently dropped notes that shared a title and date.** Two notes with the same title on the same day collided on the same generated id, and the later one was discarded without a word. Colliding rows now get versioned ids allocated deterministically across sorted files, so a reimport produces the same result, and the identity no longer includes note content — editing a note cannot change which id it owns. (#1955, thanks @hsusul)
- Transcript scroll stopped following the live meeting. (#1896, thanks @boseq)

### Uploads

- **Uploads warned that speaker detection "couldn't be applied" without trying.** A run could have speaker detection enabled while the local speaker models were still downloading or had never been downloaded, and it reported failure without invoking the diarizer at all — on every file in a batch. Uploads now fetch the models they need and wait on an in-flight download rather than giving up. When labeling genuinely cannot be applied the transcript is still kept, the warning is localized, and the active model label is a link into the upload model settings. (#1991)

### Onboarding & accounts

- Onboarding runs dictation, then Notes, then a live assistant demo. (#2122)
- A new welcome screen.
- **Voice Assistant wording and scope.** Onboarding consistently says Voice Assistant, spoken commands run on the model chosen under Settings → Voice Assistant rather than the Chat model, and sending a screenshot as context is an explicit opt-in. (#2106)
- Onboarding was rebuilt and now keeps your progress. (#1984, thanks @boseq)
- Plus-addressed email accounts could not sign in. (#2088, thanks @boseq)

### AI models & routing

- The voice assistant can read and edit your dictionary and snippets. (#2119)
- The separate vision model override is bring-your-own-key only. (#2115)
- **Astra and Fable 5.1 are available as reasoning models.** (#2107)
- Gemini replies could come back empty. (#1969, thanks @hsusul)
- Dictation cleanup was sampling at temperature 0.7. (#2007, thanks @xlurie)
- Tinfoil selections landed on the wrong model. (#2018)

### Models & GPU

- Local models download in parallel, and progress survives closing the window. (#1267, thanks @IdrisGit)
- The GPU acceleration retry is easier to find. (#1913, thanks @IdrisGit)

### Insights

- History before Insights existed is backfilled. (#2075)
- **A usage Insights view.** A new tab summarizing your dictation activity over time, computed locally by default. Syncing insights to your account is opt-in and off unless you turn it on, activity is never attributed to an account other than the one signed in when it was recorded, and clearing history or deleting your account removes the underlying rows. A workspace that enforces local history off writes nothing at all. (#1959, thanks @boseq)
- **An opt-in leaderboard.** Compare your dictation activity with colleagues who have also joined. Joining is an explicit action that is never inherited from the Insights sync toggle, declining the sync prompt never joins you, and leaving is one button on the leaderboard header. The share card shows a name or an email local part, never a colleague's full address. (#2011, thanks @boseq)

### Transcription routing

- Signing in no longer silently reroutes dictation to OpenWhispr Cloud. (#2086)
- One consequence of that repair worth knowing: the picker is the only record of what you asked for, so a profile is moved back to what it shows even if it has been transcribing elsewhere for a while. A picker reading "Local" returns to Local, and one reading "API Keys" or a self-hosted endpoint returns to your own credential. If the local model was never downloaded, or the API key has since been removed or expired, dictation now says so instead of quietly using OpenWhispr Cloud — pick a mode again in Settings → Speech to Text to settle it. (#2086)
- **Note recordings could go to OpenWhispr Cloud for a user who is Local everywhere else.** Profiles that upgraded straight from 1.6.7 or earlier to 1.6.10 or later copied their Note Recording settings from dictation before the modes those settings are read from existed, so Note Recording fell back to OpenWhispr Cloud while every other setting said Local. Those profiles now have the mode re-derived from what was copied. Running 1.6.8 or 1.6.9 in between avoided it — a six-day window, 14 to 20 April 2026. Where the copied settings name an endpoint or provider that cannot stream, Note Recording now says so instead of quietly using OpenWhispr Cloud. (#2097)
- Note formatting could follow dictation cleanup to OpenWhispr Cloud after a local setup was skipped by the same copy. (#2097)

### CLI

- **Transcribe files from the terminal with your local models.** The CLI bridge gains `POST /v1/transcribe`, which takes a file path and runs whichever local model the app is set to use (whisper.cpp, Parakeet, Nemotron, Cohere, or Orukeet), and `GET /v1/transcribe/models`, which lists downloaded models. Audio never crosses the bridge; the app reads the file itself. Powers `openwhispr transcribe <file>` in `@openwhispr/cli` 0.3.0. (#2121)

### macOS

- Accessibility features wait for their permission. (#2101)

### Windows

- winget manifests are published from CI with tag-pinned URLs. (#2089)
- Local transcription was dead on arrival without the VC++ redistributable. (#1687)
- Parakeet failed to start on machines with an older system ONNX Runtime. (#2074)

### Linux

- Hyprland hotkeys using punctuation. (#1877, thanks @hsusul)
- Auto-paste dropped keystrokes on GNOME Wayland. (#2078)

### Security

- Two high-severity advisories in bundled dependencies were closed. (#2079)
- One advisory remains open. (#2079)

## [1.9.2] - 2026-08-29

### Windows

- Desktop sign-in works again. (#1932)

### Transcription

- Three transcription paths failed in packaged builds. (#1908)

### Meetings

- Windows meetings that recorded only your own voice. (#1935, thanks @KishenG)
- Meeting prompts kept appearing after the first call. (#1918, thanks @IdrisGit)
- Meeting prompts swipe away like desktop notifications. (#1906)

## [1.9.1] - 2026-08-27

### Meetings

- **Meeting recordings stop as soon as the call ends.** The microphone, silence, and meeting-app signals no longer open a 60-second **Keep recording** countdown first, so recordings now end about a minute sooner than before. A microphone release still waits 5 seconds of continued quiet before it counts, so a headset reconnecting or an app that drops the mic on mute cannot cut a live call short. A 30-second card then offers to restart the same note — keeping its transcript, folder, and speaker settings — and restarting holds auto-end off for five minutes. (#1898)
- Meetings that recorded you but nobody else. (#1864)
- A malformed speaker segment no longer throws. (#1798, thanks @hsusul)

### Transcription

- Gemini is a bring-your-own-key transcription provider. (#1899)

### Dictation

- A Signal glow replaces the rainbow processing beam. (#1826)
- Agent mode gets its own dictation pill. (#1867)
- Voice Assistant answers paste into the field you were typing in. (#1859)
- Recording starts without waiting on the cloud transcription config. (#1710, thanks @AdityaPainuli)
- No trailing space after Chinese or Japanese text. (#1823)

### Notes

- Import your Granola history. (#1813)
- Uploaded transcript timestamps stay in bounds. (#1800, thanks @hsusul)

### Calendar

- The assistant can find you a free slot. (#1821)
- Availability looks 31 days ahead instead of 7. (#1858)
- Recurring meetings on shared Microsoft calendars have names again. (#1835)

### Onboarding & accounts

- Screen Context is offered during setup. (#1856)
- Compact onboarding windows have real window controls. (#1857)
- **Sign-up checks whether your email already has an account** before sending you down the wrong path, through the auth service rather than the optional cloud API, and handles a duplicate-account race at submit. (#1854)

### Data safety

- Deleting one account no longer erases another account's local content. (#1812)

### Enterprise

- Buy Enterprise without talking to sales. (#1623)
- Organizations can require local models. (#1836)

### AI models & routing

- Thinking tags stop leaking, whatever their case. (#1802, #1862, thanks @hsusul)
- An Anthropic reply with no text block no longer crashes cleanup. (#1709, thanks @AdityaPainuli)

### Performance & GPU

- 1.9.0's recording-time CPU spike is fixed, and 1.8.3's deleted GPU packs heal themselves. (#1863)
- The GPU banner refreshes when you close Settings. (#1804, thanks @zhongwater123)

### Elsewhere

- Settings stays open when you dismiss a dropdown. (#1820)
- Debug logs record which release produced them. (#1688)
- Packaged builds block untrusted file navigation. (#1776, thanks @hsusul)
- Self-hosted servers across the full IPv6 link-local range are reachable. (#1733, thanks @hsusul)
- The CLI bridge handles UTF-8 correctly. (#1386, #1777, thanks @hsusul)
- **Date formatting survives null and invalid input** instead of throwing on note lists and transcripts. (#1784, thanks @hsusul)
- **Renderer stores import cleanly under partial browser environments**, closing a class of import-time crash that briefly took CI down. (#1841, #1842)
- Two CI checks no longer share a name. (#1745, thanks @AdityaPainuli)

## [1.9.0] - 2026-08-24

### Voice Assistant

- One assistant, one entry point. (#1597)
- Answers return to the focused field. (#1859)
- A pill that shows what it's doing. (#1597)
- Your dictionary reaches the assistant. (#1597)
- **Follow-ups without reopening.** Type into the panel or press the hotkey again to speak into the same conversation; Esc collapses it and cancels anything in flight; Copy takes the answer in one click. (#1597)
- Wake words work in your language. (#1604, thanks @xAlcahest)
- Selection edits no longer fail on a missing completion marker. (#1587, thanks @hsusul)
- **Assistant conversations survive the cloud migration.** (#1772, thanks @hsusul)

### Onboarding

- **Guided setup, rebuilt.** A new versioned flow walks through sign-in, permissions, language, use cases, hotkey capture, live dictation and assistant demos, and calendar connection — then branches into guided OpenWhispr Cloud, bring-your-own-key, local-model, or enterprise setup, with provider validation and models downloading in the background. Demo recordings are isolated from the rest of the app, so the floating pill and global hotkeys stay out of the way while you're being shown around. (#1670)
- Signing back in looks like signing up. (#1763)

### Notes

- A design pass over the notes surface. (#1651)
- Voice notes straight into chat. (#1651)
- @mention the people in your notes. (#1741)
- Create a note inside a folder. (#1650)
- Timestamped transcripts and SRT export for uploads. (#1727)
- Cancelling an upload actually stops it. (#1728)
- The chat panel no longer covers what you're reading. (#1769, thanks @IdrisGit)
- Uploaded notes remember their speaker detection. (#1610)
- Generated titles lose their quotes. (#1640, thanks @hsusul)
- Mirrored Markdown files stay inside your mirror folder. (#1773, thanks @hsusul)
- A line break in a title no longer destroys a note's metadata. (#1646, thanks @hsusul)
- One undeletable file no longer strands the rest. (#1649, thanks @hsusul)
- **Future timestamps show a date instead of "now".** (#1768, thanks @hsusul)
- The share dialog reads email domains correctly. (#1683, thanks @hsusul)
- **The unused workspace short name is gone from settings.** (#1660)

### Meetings & speakers

- Forgotten recordings end themselves. (#1494)
- Meeting notes know who is who. (#1741)
- In-person meetings get speaker labels. (#1726)
- Windows system-audio capture is re-checked at meeting start. (#1474, thanks @stantheman0128)

### Calendar

- Recurring Outlook meetings have names again. (#1665)
- Personal time blocks stop prompting you to record. (#1615, #1696, thanks @IdrisGit)
- Join recognizes more meeting links. (#1692, thanks @hsusul)
- All-day events sit on the right day. (#1742)
- **A mismatched sign-in fails immediately** instead of leaving Connect spinning for two minutes. (#1753, thanks @hsusul)
- **Coming up, redesigned.** Day cards with a today marker, per-event accent, an attendee avatar stack with RSVP state, and a "Join & take notes" button. (#1741)

### Speech to text

- Dictation works again on the default realtime model. (#1631)
- Local transcription stops thanking you for watching. (#1723)
- Your phone is no longer mistaken for your microphone. (#1515, thanks @xpipko)
- Parakeet is offered only where it can run. (#1720)
- The preview closes when you didn't say anything. (#1667, thanks @IdrisGit)

### GPU acceleration

- 1.8.3's multi-GPU regression is fixed. (#1609)
- **A downloaded pack is used, with or without the env flag.** A pack on disk now implies intent; the flag became an explicit opt-out instead of a required opt-in that could silently fall back to CPU forever. (#1724)
- The GPU banner only appears when cleanup actually runs locally. (#1591)

### AI models & routing

- Retired cloud models are gone. (#1722)
- A working Gemini Flash Lite again. (#1702, thanks @xAlcahest)
- gpt-oss on Tinfoil works. (#1611)
- **Request parameters have one source of truth.** Token-limit names, temperature support, and reasoning-effort values are now declared per provider and model family instead of being duplicated across five transports — the recurring cause of a new provider-and-model combination breaking in production. Local model parameters and their canaries got the same treatment. (#1620, #1714)
- A blank model reply never eats your dictation. (#1618, #1645, thanks @hsusul)
- Thinking tags stop leaking into your text. (#1619, #1644, thanks @hsusul)
- Browsing provider tabs no longer switches your model. (#1288, thanks @IdrisGit)
- Transient failures back off instead of failing. (#1734, #1682, thanks @hsusul)
- Snippets and dictionary hints can't crash a dictation. (#1672, #1708, thanks @hsusul)
- Your agent's name is matched case-insensitively in the dictionary. (#1639, thanks @hsusul)

### Linux

- **Push-to-talk on Wayland.** Hold-to-dictate now works on Hyprland, KDE, and GNOME 48+, which previously only delivered a single toggle with no press or release. (#1738, thanks @IdrisGit)
- **Hyprland's Lua config is supported.** On Hyprland 0.55+ (and Omarchy), shortcuts persisted only to the deprecated `hyprland.conf` and vanished on reload. (#1664, thanks @IdrisGit)
- Auto-paste works on non-QWERTY layouts. (#1525, thanks @IdrisGit)
- Punctuation hotkeys bind on GNOME and KDE. (#1658, #1752, thanks @hsusul)
- **Ptyxis and GNOME Console paste correctly**, like the other terminals. (#1659, thanks @hsusul)
- Paste stops stalling on KDE. (#1629)
- **Sway overlays keep your text field focused**, so auto-paste lands. (#1718)

### Windows

- Dictation pastes into the window you recorded from. (#1725)
- **Packaged builds stop printing logs to the terminal.** Use `--console-logs` if you want them. (#1719)
- Whisper models work under non-ASCII and redirected profiles. (#1514, #1721, thanks @stantheman0128)

### Elsewhere

- Turning off App updates turns off update checks. (#1662, thanks @AdityaPainuli)
- A wedged background service can't spin forever. (#1626)
- Chinese UI for `zh-Hans` and `zh-Hant` system locales. (#1691, thanks @hsusul)

## [1.8.3] - 2026-08-12

### GPU acceleration

- "GPU acceleration active" now means it. (#1578)
- Enable GPU applies immediately. (#1578)
- A GPU crash never costs you a dictation — and is remembered. (#1578)
- GTX 10-series (Pascal) cards get CUDA. (#1585)
- NVIDIA cards below the CUDA build's floor are offered a backend that works. (#1576)
- GPU packs can no longer corrupt each other. (#1577)
- An interrupted GPU install can no longer fake success. (#1577)
- GPU binaries updated (whisper.cpp pack 0.0.9). (#1584)

### Speech to text

- **Action required for some Custom endpoints.** If you selected the Custom speech-to-text provider but never changed its pre-filled URL (`https://api.openai.com/v1`), your audio and your custom key were being sent to OpenAI. That now fails with a clear error instead, so set a real endpoint under Settings → Speech to Text — or switch to the OpenAI provider, which the URL field does automatically once you re-enter it. (#1556)
- "No Audio Detected" means silence again. (#1575)
- Re-transcribing a Corti recording reaches Corti. (#1556)
- A leftover provider can no longer hijack self-hosted transcription. (#1556)
- Each provider remembers its own model. (#1556)
- Mistral file uploads authenticate correctly. (#1556)
- Azure OpenAI endpoints work on every path. (#1556)
- Uploads detect their own language again. (#1556)
- Realtime streaming waits for the transcript tail. (#1573)
- **Recordings discarded as dictionary echo are kept and surfaced.** (#1559)
- **Parakeet accepts non-PCM16 WAV uploads.** (#1376)

### AI models & routing

- Custom LLM endpoints fail closed. (#1583)
- Your cleanup key stays on the cleanup endpoint. (#1583)
- Every LLM scope remembers its model per provider. (#1583)
- The voice-agent vision override works. (#1583)
- Custom-endpoint API keys move to the OS secure store. (#1583)

### Voice agent

- Screen context, selection edits, and calendar answers are more reliable. (#1566)
- Selection edits work in apps with dormant accessibility trees. (#1593)

### Meetings & speakers

- **Your own dictation no longer triggers meeting detection.** (#1570)
- Manual speaker reassignments win. (#1569)
- **Gap segments follow the nearest speaker.** (#1423)
- **Realtime meeting streams stop cleanly.** (#1553)
- **Expected speaker counts are validated in one place.** (#1555, #1522)

### Calendar

- Large Google Calendars sync completely. (#1572)
- **Meeting reminders re-arm after a provider reset.** (#1486)
- **Calendar API failures are reported with their cause.** (#1553)
- Meeting join links tolerate malformed calendar data. (#1580)

### Startup & Linux

- Launch at login on Linux. (#1518, #1574, thanks @edwin-luu)
- **Linux text monitor builds link AT-SPI2 correctly.** (#1544, thanks @iSparsh)
- **Meeting notifications stay clickable after the first hover on Linux.** (#1562)

### macOS

- The Globe hotkey no longer also triggers the system Globe action. (#1567)

### Notes & interface

- **Meeting transcript timestamps export correctly to Markdown.** (#1560)
- **Retired default prompts are cleared from persisted settings.** (#1561)
- **Empty states close their layout gaps.** (#1565)
- The "Coming Soon" badge translates again. (#1592)
- **Hotkey parsing handles left/right modifiers and trailing `+` correctly.** (#1437, #1433)
- Retention cleanup waits for the first renderer sync. (#1558)

### Security & enterprise

- **IPv6 private and metadata addresses are blocked for enterprise endpoints.** (#1440)

### CLI

- **Validation errors return HTTP 400 with a structured body.** (#1521)

## [1.8.2] - 2026-08-11

### Voice agent

- Edit highlighted text by voice. (#1264)
- **Optional screen context.** With "Share screen context" enabled (Settings → AI Models → Voice Agent, off by default), pressing the voice agent hotkey captures the display your cursor is on and sends it with your command, so you can say things like "reply to this email" or "explain the error on screen". You can route screenshot-carrying commands to a separate vision-capable model, and a screenshot that can't be sent never costs you the command — it silently reruns text-only and tells you.
- Agent failures are no longer silent.

### Meetings & speaker identity

- Speaker labels stay put. (#1501)
- Live speaker identification on Windows. (#1502)
- Intel Mac meetings no longer fail at startup. (#1538)
- Diarization writes land on the right note. (#1539, #1495)
- **Tinfoil realtime meeting transcription.** Tinfoil joins the realtime meeting providers.
- **Live speaker identification degrades gracefully.** A missing onnxruntime binding disables live identification instead of breaking the meeting.
- **Steadier meeting prompts.** Meeting detection re-evaluates gated microphone state, prompts no longer expire early, and the countdown is scoped to its own window. (#1532)
- Speaker timestamps anchored correctly.

### Organization policy

- Every policy field is enforced. (#1074, #1506)
- **Managed Enterprise AI.** Enterprise workspaces can centrally configure Amazon Bedrock or Azure OpenAI for cleanup, voice agent, note formatting, note chat, and translation. Employees sign in with company SSO instead of entering cloud keys; short-lived credentials stay in the desktop main process and prompts go directly to the organization's cloud account. (#1530)

### Dictation

- No more clipped first words. (#845, #1493)
- Dropped transcript segments are retried and surfaced. (#1462)
- **VAD is now opt-in.** Voice activity detection is off by default, with dictionary-echo decodes rescued rather than discarded.
- **Transcripts are no longer replaced unexpectedly.** (#1461)

### Notes & sync

- **Collaboration is free.** Any signed-in account can create and join team spaces, share individual notes, and sync shared content even when personal cloud backup is off. New users who missed an invitation email can join when invited or verified through company SSO; otherwise they can request access from workspace admins. (#1549)
- Workspace invites no longer stop at prepaid capacity. (#1549)
- Idle collaboration sync backs off. (#1549)
- **Tombstones survive.** Note pulls and deletes are guarded so a tombstone can't be lost and a deleted note resurrected. (#1354, thanks @xAlcahest)
- Edits during a push are not lost.

### Account & billing

- **Edit your profile.** Change your display name in the app; email-and-password accounts can also change their password and optionally sign out other devices. Email address changes still go through support. (#1162)
- Correct plan shown for covered workspaces. (#1540, #1424)
- **Current Business pricing.** Plan cards now show $16 per user monthly or $160 per user annually. (#1551)

### Calendars

- **Apple Calendar support.** Native EventKit integration joins Google Calendar for meeting detection and reminders. (#1237)
- **Microsoft Calendar support.** Connect Outlook.com or Microsoft 365 on macOS, Windows, or Linux. Microsoft Graph sync adds scheduled-meeting prompts, titles, attendees, and join links alongside Google and Apple Calendar events. (#1251)

### Models

- **Claude Opus 5.** Added to the Anthropic provider. (#1452)
- **Retired model ids removed** from the registry. (#1482)
- **Anthropic temperature compatibility.** Models that reject a `temperature` parameter no longer fail. (#1475)

### Translations & internationalization

- **Chinese locales corrected.** Spanish and untranslated strings that leaked into the Chinese locales are fixed. (#1504)
- **Simplified vs Traditional Chinese respected** for Chinese speech-to-text. (#1226)
- **Speaker labels are translated,** including "unknown speaker" and your own voice in exported transcripts.

### Other fixes

- **Security updates.** Better Auth and affected packaged dependencies were updated to patched releases; the release dependency audit now reports no known vulnerabilities.
- More reliable cloud audio uploads. (#1496)
- **Custom STT endpoint URLs are preserved** when switching provider tabs. (#1463)
- **Hotkey slots release their accelerators** when unregistered, so a rebound hotkey no longer leaves the old one dead. (#1425, #1420, thanks @hsusul)
- **Tailscale MagicDNS works over HTTP,** and self-hosted mode is allowed for uploads.
- **Local translation models with an empty provider** route through llama.cpp correctly.
- **The dictation agent's inference mode is authoritative,** with providers normalized for local and self-hosted modes.

## [1.8.1] - 2026-07-30

A critical fix on top of 1.8.0. If you installed 1.8.0, update to 1.8.1 right away.

### Fixed

- Note content no longer leaks between notes. (#1406)

## [1.8.0] - 2026-07-30

### Team spaces & sharing

- Team spaces in the notes sidebar. (#925)
- Membership, roles, and invitations. (#925)
- **Server-enforced access with graceful revocation.** Membership checks live on the server — non-members get existence privacy, and revoked or archived spaces return typed errors the app understands. Losing access to a space removes its synced notes locally and relocates anything you never managed to sync into your private space, with a toast explaining what happened. If a teammate's edit arrives while you have unpushed changes, a conflict banner names who edited it and lets you take their copy or keep yours. (#925)
- Share notes on the web. (#925)
- Changes land live, everywhere. (#925)
- Workspace management in Settings. (#925)

### Transcription & reliability

- Local transcription no longer splits words mid-word. (#1348, #1369)
- Local transcription timeouts scale with audio length. (#1104)
- Sturdier chunked cloud uploads. (#1330)
- Your transcript survives an empty cleanup. (#938)
- Recordings are recovered when the mic disconnects. (#1261)
- Steadier NVIDIA Parakeet streaming. (#1283, #1285)
- **Cleaner AssemblyAI streaming.** Premature stream closes from AssemblyAI are now rejected rather than treated as a finished transcript. (#1240)
- Pinned, verified CUDA Whisper binaries. (#1372)

### Local models

- Gemma 4 QAT local models. (#1268, #1269)
- Local llama-server pre-warming restored. (#1363)
- Stale local model selections are cleared. (#1312)
- Download state persists across the picker. (#1052)
- Correct model download filename. (#1292)
- Canceled downloads clean up properly. (#1252)

### Translation

- Local translation routed through llama.cpp. (#1327)
- Empty translation results are handled. (#1258)

### Notes

- Chat text selection survives live transcription. (#1027)
- Cloud sync won't wipe locally-edited notes. (#1291)
- Mirrored notes are distinguished from transcripts. (#1276)
- **Fixed a note race condition.** (#1277)

### History & export

- See and copy the full raw transcript. (#1289)
- History groups by your local date. (#1272)
- Meeting participants included in exports. (#1274)
- **Cleaner exported segments.** Consecutive speaker-less segments within the gap threshold are merged, and SRT millisecond overflow rolls correctly into seconds. (#1335, #1294)

### Custom dictionary

- Manage your dictionary from the CLI. (#1366)
- Fresh dictionary on startup. (#1304)

### Privacy & security

- Configurable retention, actually enforced. (#1368)
- **Stricter private-endpoint validation.** Private HTTP endpoints (self-hosted / LAN) must use IPv4 literals, closing an SSRF-style hostname bypass. (#1318)

### AI, providers & settings

- Prompt Studio tests the right scope. (#1359)
- Clearer API error messages. (#1339)
- Pasted base URLs are parsed correctly. (#1310)
- Inherited endpoints keep their key. (#1364)

### Audio upload & import

- Opus uploads transcribe correctly. (#1249)

### Interface

- The macOS Dock icon follows the control panel. (#1202)
- The tray icon toggles the control panel. (#1133)

### Windows

- No more console window flashes. (#1228, #1232, #1233, #1234)

### Linux

- **Wayland dev/runtime parity.** The Wayland development server is aligned with packaged behavior and runs under XWayland. (#1323)
- More reliable portal paste. (#1257)
- Meeting detection degrades gracefully. (#1350)

### macOS

- Accessibility guidance when the app isn't listed. (#1302)

## [1.7.6] - 2026-07-18

### Dictation

- Translation mode with a dedicated hotkey. (#1189)
- Auto-learn no longer double-initializes at launch. (#1109)

### Transcription

- Vulkan GPU acceleration for AMD and Intel GPUs. (#1185)
- NVIDIA Nemotron streaming transcription models. (#1131)
- Streaming dictation now commits in a single pass. (#1238)
- Local transcription survives a GPU crash instead of failing the dictation. (#1192)
- Retrying a transcription from History now uses your self-hosted server. (#1154)

### Audio upload & import

- Transcribe from URLs, batch uploads, and speaker detection. (#754)
- Uploading audio files now respects self-hosted transcription mode. (#1180)
- Exported transcripts keep correct start times for merged segments. (#1194)
- Failed or cancelled URL downloads no longer leave partial files behind. (#1212)

### Reasoning & models

- Liquid AI LFM2/LFM2.5 local reasoning models. (#1176)
- **Local AI cleanup no longer freezes the whole machine.** Starting local LLM cleanup or note formatting could hard-freeze the Mac — on 16 GB machines it escalated to a watchdog kernel panic, even with a small 2 GB model. The bundled `llama-server` was spawned with no `--ctx-size` while auto-fit was disabled, so it allocated the model's full trained context (131K tokens for Llama-3.2-3B) — a ~15 GB KV cache wired into unified memory on top of the weights, which starved the OS until it panicked. Every server start now uses one bounded context policy (16,384 tokens, capped at the model's trained context) across inference, prewarm, and GPU-change restarts, and a model whose weights genuinely don't fit now fails at startup with a visible error instead of taking down the machine. (#1236)
- **Self-hosted model lists now work when the server URL is missing `/v1`.** Pointing OpenWhispr at LM Studio, Ollama, or vLLM with a bare origin like `http://127.0.0.1:1234` showed no models, and LM Studio's native `/api/v1` base "succeeded" but returned entries with no usable model ids. Those servers serve the OpenAI-compatible API under `/v1`, and while inference already normalized URLs to `/v1`, the model-list UI never did. When the entered base yields no models, the panel now tries the sibling `/v1` base and adopts the one that works — updating the saved URL and the input field so inference targets the same endpoint. (#1235)
- Mistral now works as a custom cleanup provider instead of failing with a 422. (#1213)
- Groq dictation cleanup no longer fails silently after a pointless retry wait. (#1211)
- "Disable thinking output" now actually works on self-hosted Ollama. (#1103)

### Chat

- Chat with custom BYOK providers no longer 404s. (#1181)
- Chat no longer borrows Dictation Cleanup's endpoint, and self-hosted Chat keys are kept. (#1146)

### Notes

- Generate Notes with self-hosted formatting no longer silently calls OpenAI — and note names finally regenerate. (#1156)
- Note search now works in every language. (#1178)

### Meeting notes

- Meeting reminders join the in-app overlay. (#1182)
- Ignoring a calendar meeting reminder no longer suppresses the "take notes" prompt for that call. (#1196)

### Interface

- Collapsible sidebar with hover-to-peek. (#1011)

### Hotkeys

- Fn navigation shortcuts no longer turn push-to-talk into stray dictation on macOS. (#826)

### Audio & media

- Pausing your music during dictation works again on macOS 15.4+. (#806)
- A muted microphone no longer produces silent recordings. (#1204)
- Your microphone selection survives Chromium device-ID rotation. (#1172)

### Windows

- Parakeet installation no longer hangs behind an old PATH `tar`. (#1173)
- The Windows mic-activity listener finally ships. (#1179)

### Linux

- `.deb` installs, upgrades, and removals no longer fail or eat your models. (#1160)

### Updates

- Update notifications reach windows opened after launch. (#1175)

### Dependencies

- **Dependency updates.** Routine patch bumps: vite 8.1.3 → 8.1.4, tinfoil 1.1.7 → 1.1.8, and i18next 26.3.4 → 26.3.6. (#1147, #1150, #1151)

## [1.7.5] - 2026-07-10

### Reasoning & models

- New cloud reasoning models. (#1130)
- Corti — clinical-grade AI reasoning (BYOK). (#1111, #1127)
- Clinical reasoning stays in-region. (#1128)
- OpenRouter — first-class LLM provider. (#1002)
- Enterprise: region-aware Bedrock, a live model catalog, and Agent Mode chat. (#1118)

### Transcription

- Tinfoil — confidential transcription for uploaded audio and retries. (#1120)
- Tinfoil model list is now dynamic. (#1115)
- Cloud recordings retry transient chunk failures. (#1094)
- **Local transcription no longer breaks from binaries stranded inside the app archive.** `fs.existsSync` returns true for paths inside an asar, so a missing unpacked `ffmpeg-static` binary was reported as spawnable and every local transcription failed with a cryptic spawn `ENOENT`; resolution now falls through to the system/PATH scan with an actionable error. On Windows the `ps-list` vendor executable was likewise left inside the asar, breaking meeting-app process detection on every poll. Both binaries are now unpacked, and packaging fails loudly if either is missing rather than shipping broken transcription. (#1124)

### Meeting notes

- Diarization no longer collapses every remote speaker into one. (#1126)
- Meeting streams survive the 60-minute session limit. (#830)
- Local speech is no longer silently dropped from meeting transcripts. (#1093)

### Notes & history

- **Note enhancement stops borrowing another note's transcript and renaming titled notes.** The meeting-recording transcript is global and persists after a recording stops, and the enhance action used it unguarded — enhancing any note after a meeting fed it the last recording's transcript, producing identical enhanced content across notes and leaking one meeting into another. Enhancement is now gated on the transcript belonging to the active note, auto-titling is opt-in per run and only renames empty- or default-titled notes, and the transcript is folded into the staleness hash so edits to it re-trigger enhancement. (#1119)
- Line breaks show in the history view. (#1015)

### Hotkeys

- Multiple hotkeys per action. (#1017)

### Clipboard & paste

- Dictating into Claude Desktop and claude.ai no longer breaks after the first paste. (#1116)

### Audio & media

- No more false "No audio detected" on Windows. (#1125)

### Windows

- No more Windows Firewall prompt for local Parakeet transcription. (#1090)

### Linux

- **Wayland global hotkeys no longer crash on Node 24.** The D-Bus integration for GNOME, KDE, and Hyprland global shortcuts moved off the unmaintained `dbus-next` (last updated in 2021, built on Node APIs removed in Node 24) to `@homebridge/dbus-native`. The switch also fixes the KDE pre-registration conflict check (the invoke callback delivers the unwrapped return value, not a message object, so the check never fired) and attaches an error listener to each session bus, so a stale `DBUS_SESSION_BUS_ADDRESS` can no longer take down the process with an unhandled error. (#1101)

## [1.7.4] - 2026-07-07

### Transcription

- Tinfoil — confidential cloud transcription (BYOK). (#944)
- Azure AI Foundry / Azure OpenAI speech-to-text. (#997)
- **Configurable self-hosted model.** Self-hosted / local transcription endpoints can now specify which model to request instead of being pinned to a fixed default. (#1043)
- Hardened realtime dictation streaming. (#1044)
- Local GPU model reloads after sleep. (#1032)
- Multi-GPU device selected by UUID. (#1018)
- Empty recordings no longer crash transcription. (#891)
- Bundled VAD model in packaged builds. (#1000)

### Reasoning & models

- Tinfoil — confidential AI inference (BYOK). (#875)
- **Hardened dictation cleanup and wake-word routing.** The cleanup prompt was rewritten to reliably transform — not reply to — transcripts: transcripts are framed in `<transcript>` tags with a trailing output anchor, cleanup runs deterministically at temperature 0, and cloud cleanup requests now pin `promptMode: "cleanup"` so the server can't flip them to the action prompt when the dictation agent is off. Agent routing now requires the agent to be genuinely addressed (at the start of a dictation, after a greeting cue, or opening a new sentence) instead of firing on any mention of the agent's name anywhere in the transcript. (#1073)
- **Bundled llama.cpp updated to b9763** for local LLM inference. (#995)

### Meeting notes

- Native Windows system-audio capture. (#960)

### Sync

- Ambient sync now runs in tray-only sessions. (#1070, #1072)
- Snippets sync across devices. (#1037)
- **Default folders link to existing cloud folders** instead of registering duplicates, so signing in on a new device no longer creates a second copy of your built-in folders. (#1086)

### Dictation & snippets

- Snippets match triggers containing Turkish İ and ı. (#1050)

### Onboarding & sign-in

- **Enterprise SSO sign-in.** Onboarding now offers "Sign in with SSO" alongside social and email/password: it reuses your typed work email, opens the external browser to the SSO flow, and returns via the `openwhispr://` callback. (#1034)
- API-key drafts are saved on click-outside instead of discarded. (#1039)

### Clipboard & paste

- Rich clipboard formats preserved on restore. (#1020)
- Faster macOS clipboard restore. (#1038)
- Reliable target-app focus before pasting on macOS. (the previous lookup returned `nil` under JXA, so activation silently no-op'd and #668's fix never ran) (#1000)

### Audio & media

- Mic retries on the default device when the pinned one is stale. (#978)
- Media playback resumes when recording stops, not after transcription (#1030)
- No media pause for a recording that already ended. (#1061)

### Hotkeys

- Modifier-only hotkeys work simultaneously on Windows/Linux. (#1001)

### Linux

- **Fall back to `--no-sandbox` when user namespaces are restricted**, so the app still launches on hardened kernels that disable unprivileged user namespaces. (#1042)
- RPM installable on openSUSE. (#1014)

### Updates

- No crash on the first "Install & Restart" click after an update. (#1012)

### Security & dependencies

- **Cleared all critical/high dependency alerts** (form-data, tar, undici, ws) as part of SOC 2 Type 2 secure-code remediation — 1 critical + 10 high Dependabot alerts resolved, no source changes. (#1051)
- Restored lockfile integrity hashes and added a CI guard. (#1069)

## [1.7.3] - 2026-06-23

### Transcription

- Corti — clinical-grade medical transcription (BYOK). (#929)
- **xAI speech-to-text.** Added xAI as a cloud transcription provider. (#942)
- **Corti onboarding polish.** Added the Corti provider icon, and the "Get a key" link plus the onboarding Corti links now point to the corti.ai homepage with referral UTM tracking instead of the bare console.
- **Self-hosted servers skip the API-key check** so local / self-hosted transcription endpoints work without a key. (#835)
- Dedicated Audio Upload transcription settings.
- **Cancel an in-progress audio-file transcription** from the upload screen — cancelling returns to the upload view and discards the result so nothing is saved.

### Reasoning & models

- **New models:** Claude Opus 4.8 (#884), Gemini 3.5 Flash (#837), and Gemma 4 (#892) are now selectable in their respective model pickers.
- **Correct limit-error handling for BYOK and cloud reasoning.** (#941)

### Dictation & notes

- Snippets — spoken trigger-word expansion. (#934)
- **Voice Agent hotkey.** A dedicated global hotkey that sends a dictation straight to the dictation agent as a command — no wake word — and always bypasses the cleanup model, separate from the chat-agent overlay hotkey. (#932)
- **Smart spacing around dictated text** so inserted text spaces correctly against surrounding content. (#856, #868)
- Redesigned dictionary page (#933)
- **Dictionary prompt-echo fix** so dictionary terms no longer leak into transcripts. (#852)
- Cross-device custom dictionary sync. (#966)
- Discarded dictations are preserved in history. (#964)

### Onboarding

- Intent capture up front.
- Inline Corti setup for healthcare.
- **Skippable optional steps**, onboarding progress moved into the macOS title bar, the quit button removed from the title bar, a back-to-sign-in escape on email verification, and ghost-variant styling for subtle auth actions.
- **Provider chips styling fix** on the notes onboarding screen. (#916)

### Settings & notifications

- **OS-level notification controls.** New settings to scope which OS-level interruptions OpenWhispr raises. (#781)
- **Remove button for the agent hotkey.** (#824)
- **Simpler meeting detection.** Audio-based meeting detection is now driven by the notification toggle (`notificationsEnabled && notifyMeetingDetection`) instead of a separate Audio Detection setting; the standalone setting, its UI section, and the now-dead detection translations were removed so a detector can't burn CPU while notifications are off.
- Settings no longer grabs the microphone.
- **Custom cleanup API key persists across restarts.** (#893)
- **Download progress is preserved across tab switches.** (#735)
- **Select trigger background aligned** with surrounding controls. (#825)

### Linux

- **PipeWire system-audio capture** for transcriptions via a direct PipeWire loopback (replacing the ScreenCast portal path). (#904)
- **Nix flake** for one-command install, plus a GitHub Action. (#886)
- **Paste reliability:** Shift+Insert paste for Electron app windows (#873) and when the window context is unknown (#827); the ydotool socket is now propagated to spawned clients (#962).
- **Dictation hotkey no longer dies in Hyprland** on config reload. (#919)
- **Fall back to the system journal** when the user journal has no KWin entries. (#776)

### Fixes

- **Auto-paste in Chromium-based apps on macOS.** (#668, #823)
- **Mic re-acquired when it goes silent after idle.** (#922)
- **Serialize `.env` writes** to prevent an ENOENT rename race. (#940)
- **Fall back to JS extraction** when system unzip is unavailable. (#775)
- **Localized Language Models settings** across all locales (#887); fixed zh-CN note-files description mojibake (#848).
- Local semantic search restored in packaged builds. (#981)
- **Faster local transcription:** the bundled Whisper server now auto-tunes its thread count to the machine. (#994)
- Accurate live speaker counts in note recordings (#967)
- **Cloud users no longer need to manually pick a model** for the Voice Agent hotkey or note formatting — both now reach the OpenWhispr cloud agent without an explicitly selected model.
- **No stale clipboard restores during paste**, and cloud requests that hit a stale auth token now recover via the session cookie (fixes onboarding intent silently failing to save after email/password sign-in).

## [1.7.2] - 2026-05-20

### Desktop & permissions

- No more spurious macOS Keychain prompts on first launch.

### Transcription

- Cloud transcription works again on Electron's `net.fetch`.

### Notes

- **Note Formatting selector now actually controls model routing.** The Note Formatting tab exposed model / mode / provider keys that no runtime path read — `actionProcessingStore` was overriding any caller-supplied model with `getEffectiveCleanupModel()`, so switching the selector was a no-op end-to-end. Generate Notes now resolves through the same per-scope plumbing as Cleanup, with a `dictationCleanup` fallback so users who never touched Note Formatting keep their existing behavior. Closes #784.
- Notes view state management.

### Linux

- **Wave Terminal paste.** Added Wave Terminal to the terminal allowlist so auto-paste uses `Ctrl+Shift+V` instead of the default `Ctrl+V`. Closes #814.

## [1.7.1] - 2026-05-20

### Security

- **Stronger encryption for stored secrets.** Secrets are now encrypted with AES-256-GCM using a 32-byte master key stored in the OS keychain via `@napi-rs/keyring` (Keychain on macOS, Credential Manager on Windows, libsecret on Linux). This replaces Chromium's `safeStorage` saltysalt/peanuts fallback as the trust anchor. Existing `safeStorage`-encrypted blobs are migrated transparently on first read — no prompts, no re-entry.
- **Linux without a keyring daemon** continues to fall back to `safeStorage`, matching today's behavior.
- **Key-loss protection.** When the keyring backend loads successfully, the master key is now backed up via `safeStorage` so a future native-module break can still decrypt existing blobs instead of losing them silently.

### Local Whisper: voice activity detection

- **Silero VAD is now wired end-to-end.** The 1.7.0 release exposed VAD tuning UI, but `whisper-server` was never actually started with `--vad` and the Silero model wasn't bundled. This release ships `ggml-silero-v5.1.2.bin` (~864 KB) via a new `download-whisper-vad-model.js` build step, resolves it through `WhisperManager.getVadModelPath()`, and emits the VAD flags only when both `vadEnabled` and the model path are present. Server restart now keys on the VAD model path so toggling the UI takes effect immediately.

### Hotkeys

- **macOS mouse-button hotkeys.** Bind dictation to mouse buttons 4, 5, etc. directly. Capture, validate, and re-bind are wired through the existing globe-listener with a hardened race fix so re-binding doesn't stomp the newly-spawned child process. Compound mouse hotkeys (e.g. `Cmd+MouseButton4`) are explicitly rejected — the native tap only handles bare buttons.

### Notes & dictation

- Automatic note renaming is now configurable.
- **Voice Agent rename.** The Dictation Agent tab and toggle are now labeled "Voice Agent" in all 10 locales; the internal `dictationAgent` identifiers are unchanged. The agent system prompt was compressed ~2700 → ~1200 chars now that name detection (`detectAgentName`) handles routing.
- Custom prompts sync across windows without restart.
- Side-panel layout flip is scoped to the notes view with an active note.
- Dictation overlay can't steal focus on Linux WMs.
- Meeting-detected "Start Recording" no longer races on a fresh control panel.

### Reasoning & local LLMs

- **Voice Agent only triggers when explicitly addressed.** With `useDictationAgent` on and `useCleanupModel` off, every utterance was previously routed to the agent. Now `detectAgentName` must match; otherwise the request falls back to cleanup if reachable, or skips reasoning. Closes #768.
- **Self-hosted dictation agent uses its own credentials** instead of silently falling back to the cleanup model's URL and API key.
- Qwen thinking is suppressed on local llama.cpp.
- Stop sending Ollama-only `think` field to Groq.
- `disableThinking` actually reaches every reasoning route.
- Thinking-model responses parse correctly.
- **Idle local LLM unloads from VRAM** after a timeout, freeing the GPU for other workloads.
- LAN / custom-cloud URL handling.

### Transcription

- Self-hosted STT endpoint resolution fixed.
- Language preference is preserved on retry, in meetings, and in the dictation preview.
- Custom dictionary now reaches the meeting note cleanup prompt.
- Groq Whisper prompt cap fixed.
- No more boot-time BYOK auto-default override.
- Parakeet health check no longer stalls.
- Transcription sync survives empty-text cloud rows.

### Streaming & cloud

- **OpenAI Realtime GA migration complete.** OpenAI removed the Realtime Beta API on 2026-05-12. 1.7.0 dropped the `OpenAI-Beta` header but kept the Beta wire format — transcription still broke because the GA server emits `session.created` / `session.updated` (not `transcription_session.*`) and rejects `transcription_session.update` in favor of `session.update` with `session.type=transcription` and a nested `audio.input.*` schema. The two server-event handlers and the session configuration payload are now on the GA shape. Closes #805.
- Graceful fallback when the OpenWhispr API URL is unconfigured.

### Networking & proxies

- **All GitHub, cloud, and calendar fetches now go through Electron `net.fetch`.** PR #687 swapped 23 fetch sites onto `proxyFetch` but missed pre-existing private helpers using raw `http`/`https`. Behind corporate proxies these failed with `ENOTFOUND` / `ETIMEDOUT` before the proxy-aware downloader was ever reached (e.g. "Enable GPU" hitting `connect ETIMEDOUT <IP>:443`). Covers `downloadUtils` (new shared `fetchJson`), `llamaVulkanManager` / `whisperCudaManager` (GitHub release metadata, preserving `GITHUB_TOKEN`), `ipcHandlers.postMultipart` (chunked cloud transcribe, BYOK whisper uploads, 5 callers total), Google Calendar OAuth (token exchange/refresh/revoke) and `_apiGet` with a 10s `AbortSignal.timeout`, and the legacy signed-token bearer exchange in `main.js`.

### Calendar

- **Primary-only sync toggle.** A new "Sync primary calendar only" switch on the Google Calendar integration card (defaults on for new connections) ignores events from calendars shared with you end-to-end: fetch captures Google's `primary` flag, selection is filtered, stale events from deselected calendars are purged, and the notification cache and next-meeting timer are reset. Existing connected users are fixed-forward on next launch.

### Platform fixes

- **Meeting recording falls back to mic-only on Intel Macs** when the native CoreAudio process tap fails (ScreenCaptureKit / audio HAL quirks on AMD GPU configurations). The error no longer aborts the entire session — closes #744.
- `macos-media-remote` works on macOS 15.4+.
- **Pop!OS COSMIC is forced to XWayland.** COSMIC's `XDG_CURRENT_DESKTOP=COSMIC` fell outside the relaunch allowlist, so the app ran as a native Wayland client — breaking the orb's initial placement and drag. Now handled like GNOME and KDE.
- **Terminal detection on GNOME Wayland** now uses AT-SPI2 instead of the X11 selection heuristic, restoring `Ctrl+Shift+V` auto-paste for native Wayland terminal emulators. Fixes #725.
- **Konsole on X11 auto-paste fixed.** Konsole intermittently reports no `WM_CLASS` via `xdotool`, so terminal detection went blind and fell through to `Ctrl+V` — which AI terminal agents like Codex and Claude Code interpret as image-paste, producing "No image found in clipboard" instead of pasting text. Detection now reads `/proc/<pid>/comm` as a complementary signal, and Konsole + X11 specifically routes through `xdotool windowactivate --sync key shift+Insert` (the XTest `Ctrl+Shift+V` path was being silently dropped by a long-standing focus/grab quirk). Closes #184; original patch and root-cause by @JGKle.
- **Linux launcher symlinks** (e.g. `/usr/bin/open-whispr` → `/opt/OpenWhispr/open-whispr` from deb/rpm packages) no longer fail with "No such file or directory" — the wrapper now resolves the symlink target before sourcing.
- **Windows: llama.cpp pinned to b8857** to keep `whisper-server.exe` (frozen at OpenWhispr/whisper.cpp 0.0.6) loading correctly. A llama.cpp release between b8861 and b9020 bumped ggml's ABI, leaving local Whisper users on 1.7.0 unable to transcribe; the download script now requests b8857 explicitly.
- **Port availability check probes the wildcard address (`0.0.0.0` / `::`)** so sidecars don't false-positive on a free port when something is already bound on all interfaces. Resolved with a consolidated `serverUtils.isPortAvailable` with IPv6 probe. Closes #748.

### Docs & contributor experience

- **`.github/CONTRIBUTING.md`** now points to the canonical docs site so GitHub surfaces the link in the PR-creation UI.
- **Arch Linux `ydotool` install guide** added to the Linux platform docs.

## [1.7.0] - 2026-04-30

### Sign in your way

- Sign in with Microsoft
- **Sign in with Apple** on macOS — native Apple ID flow.
- **Self-hosted authentication.** Sign-in now runs entirely on OpenWhispr infrastructure (we replaced Neon Auth with [Better Auth](https://better-auth.com) at `auth.openwhispr.com`). No third-party vendor lock-in. Self-hosters can point at their own server via `VITE_AUTH_URL`.
- **Bearer-token sessions** stored in your OS keychain replace the old browser-style cookie jar, so signed-in state survives renderer crashes and Electron session resets. Existing 1.7.x users transition silently on first launch.
- **Forgot password** opens a browser tab to `openwhispr.com/reset-password` instead of an in-app form, matching how every other reset flow works on the web.
- **Sign-in buttons disable with a tooltip** when the OS hasn't registered the `openwhispr://` callback handler, so OAuth never gets stuck without a return path.

### Security

- **API keys are now encrypted at rest.** All 12 secrets — every BYOK API key (OpenAI, Anthropic, Gemini, Groq, AssemblyAI, Deepgram, Mistral) and every enterprise cloud credential (AWS, Azure, Vertex) — moved from plaintext `.env` and `localStorage` to per-key files encrypted with the OS keychain via Electron `safeStorage` (Keychain on macOS, DPAPI on Windows, libsecret on Linux). A one-time silent migration runs on first launch with round-trip verification before any plaintext is removed; a sentinel makes it idempotent and re-tryable on partial failure. Closes #532.
- **Non-secret preferences** (regions, endpoints, hotkeys, flags) continue to live in `.env` so power users can keep editing them by hand.
- **Linux without a keyring** falls back to plaintext rather than locking you out, matching Electron's default behavior.

### Meeting recording

- **Background recording.** Meeting capture now lives in a global store with a side-effect-only mount, so the audio pipeline survives navigating to other notes, opening Settings, or any view unmount that previously killed it.
- **Floating recording pill.** When you record one note and navigate to another, a pill appears top-center showing live mic-activity bars, the recording note title, click-to-jump-back, and a stop button.
- **Side-panel layout is opt-in.** A new hotkey-only layout setting (full-width or side-panel) controls whether hotkey-triggered recordings snap the window to a 1/3 panel. Manual record-from-note and calendar joins always open full-width and auto-flip to side-panel only when the window narrows below 1024px.
- Per-note diarization preferences persist.
- Meeting metadata syncs across devices.
- Three interchangeable streaming providers
- **Cleaner mic capture.** A new acoustic gate prevents system audio from leaking into your mic during meetings. Speech onsets are protected so your voice isn't clipped at the start of a sentence.
- **Better echo cancellation** with built-in noise suppression in the same pass.
- Speaker labels capped to attendee count
- **Live diarization** stays scoped to the current note's attendees instead of pulling in profiles from unrelated meetings.
- Stable AssemblyAI / Deepgram turns
- Fewer dropped turns
- Music pause/resume on Windows is reliable again.

### AI configuration

- Per-scope language model setup
- **Self-hosted reasoning got upgraded.** The Self-Hosted card now exposes URL + API key + model picker (was URL-only), bringing it to parity with Cloud → Custom. Distinct help text on each: Cloud → Custom points at OpenRouter / Together; Self-Hosted explains it's for OpenAI-compatible servers on your local network (Ollama, LM Studio, vLLM, llama-server). Closes #661.
- **Per-scope thinking-mode toggle.** Models that support visible reasoning (e.g. GPT-5/o-series, DeepSeek-R1, Qwen-think) now expose a "show thinking" switch per scope. Defaults to suppressed so the dictation pipeline stays snappy; turn it on per scope when you want to see the model reason.
- NVIDIA Parakeet `parakeet-unified-en-0.6b`
- **Switching agent mode** between Cloud and Local no longer leaves stale provider state behind.
- **More reliable ONNX inference** (speaker embeddings, semantic search): long meetings no longer crash the app from a memory allocation failure deep in the speaker model.
- Local helpers shut down cleanly on Quit.
- Local LLM startup is more patient.
- Model downloads work behind redirects.
- **Local LLM downloads share the same plumbing** as Whisper and Parakeet (proxy-aware, resume on stall, retry with backoff), removing ~50 lines of duplicated download code.
- ONNX worker failures are now visible.

### Sync

- **Cross-device delete** propagates to other signed-in devices for all object types.
- **Folder cascade delete** with a confirmation dialog showing how many notes will be removed.
- **Folders sync immediately** on rename and create (was previously only on update).
- **Transcriptions sync on save** instead of waiting for the next app launch.
- No more duplicate transcriptions in the cloud.
- **Folder pull** no longer overwrites a freshly-renamed folder with a stale cloud copy.
- **Server stops overwriting `updated_at`** on every note push, eliminating spurious sync loops.

### CLI

- **Local HTTP bridge** for the `openwhispr` CLI: when the desktop is running, CLI commands hit it directly for note/folder/transcription operations and only fall back to the cloud API if the desktop is closed. Bearer-token auth, 127.0.0.1-only.

### Network

- **Proxy-aware fetches**: Node-side requests now honor the system proxy.
- Trusts your OS CA store
- Helpful error messages

### Other notable improvements

- **Auto-learn corrections** now works for Cyrillic, CJK, Arabic, Devanagari, and other non-Latin scripts.
- **Windows text-field detection** falls back to UIA `TextPattern` when `ValuePattern` isn't available — restoring rich-edit support in apps like RichEdit, Monaco, Qt, and Electron-hosted controls.
- **Chat — first message saved** the moment the conversation is created, eliminating a race that could orphan it.
- **Note move** keeps the active note selected and removes the source-folder entry immediately.
- **Local semantic search (Qdrant)** writes to the user data directory, not the read-only app bundle.
- **No more hotkey re-register storm** when dismissing Settings with a hotkey field focused — the IPC handler short-circuits duplicate listening-mode changes (one call per slot, not four).
- macOS native helpers bundled correctly.

### macOS / Windows: bundle identifier change

The app's bundle ID changed from `com.herotools.openwispr` to `com.gizmolabs.openwhispr` to match our new legal entity (Gizmo Labs Inc.) and fix the long-standing typo. Your notes, settings, API keys, and downloaded models carry over automatically on first launch.

**Auto-update from 1.6.x cannot reach this release.** Please download the new build manually from [openwhispr.com/download](https://openwhispr.com/download).

A one-time onboarding modal walks you through re-granting Microphone, Accessibility, and System Audio permissions on macOS.

### Upgrade notes

- 1.6.x users: download manually from [openwhispr.com/download](https://openwhispr.com/download).
- You'll be signed out and need to sign in again.
- macOS: re-grant Microphone in-app and Accessibility + Screen Recording in System Settings.
- Self-hosters: rename `VITE_NEON_AUTH_URL` → `VITE_AUTH_URL`; rename the legacy reasoning-model env vars (e.g. `REASONING_MODEL` → `CLEANUP_MODEL`); rename `AGENT_KEY` → `CHAT_AGENT_KEY`. Both old and new names work for two releases.

## [1.6.10] - 2026-04-20

### Added

- Speaker Diarization Controls
- Auto-Label 1-on-1 Speakers
- Integrations View
- Dedicated Meetings Settings
- Streaming-Only Engine Filter

### Changed

- Settings Reorganization
- Agent Hotkey Relocated
- MCP Pro Gating
- README Reframed
- **Meeting Sub-tabs Simplified**: Engine selectors now shown directly; "follow main settings" toggles dropped. A one-time migration preserves every existing user's behavior with zero breaking changes

### Fixed

- Stop Binding Random Notes to 1-on-1 Attendees
- Echo Leak Detector Pre-AEC
- Cloud Sync — Transcriptions Reappear on Restart
- Cloud Sync — Folders Reappear on Restart
- Folder Name Collision After Delete
- View Plans Deep-Link
- **MCP i18n**: Setup steps corrected from OAuth to API key auth
- Missing Integrations i18n Keys
- Legacy Prompts Deep-Link
- Japanese / Chinese Sidebar Descriptions
- **Spanish Enterprise Strings**: Aligned on "en la nube" for consistency
- Parakeet Model Cache

## [1.6.9] - 2026-04-16

### Added

- **Transcript Export**: Export transcripts to disk as TXT, SRT, or JSON files
- **Disable Auto-Paste Toggle**: New setting to disable automatic pasting after dictation
- **Cloud Sync**: Bidirectional cloud sync for notes, folders, conversations, and transcriptions
- Linux Push-to-Talk
- Agent Folder Tools
- API Keys Management UI
- **Documentation Link**: Added documentation link to the support dropdown menu
- **Notification Dismiss Circle**: Hover-reveal dismiss circle on notification overlays

### Changed

- Electron 41 & Node 24
- **Dependency Upgrades**: Bumped TipTap packages, Tailwind CSS/Vite, and other major dependencies
- **Provider Tab Redesign**: Redesigned provider tabs as compact pill buttons
- Local Model Spec Links
- **llama.cpp Endpoint Detection**: Detect llama.cpp via `/v1/models` and prefer `/chat/completions` over `/v1/responses`
- **README Overhaul**: Simplified README from 907 to ~130 lines with improved keywords, privacy messaging, and feature parity highlights

### Fixed

- Windows Hotkey After Lock/Unlock
- Windows Push-to-Talk Stuck Recording
- Speech Gate Thresholds
- **Transcription Retry Button**: Show retry button on failed transcriptions
- **Note Editor Sync**: Sync editor content when a note is updated externally
- **Speaker Diarization Thresholds**: Tuned thresholds to prevent excessive speaker creation
- Live Transcription Preview
- **Speaker Reclustering**: Added periodic speaker reclustering, unified recording modes, and autosave transcript
- **Floating Icon Position**: Persist floating icon position setting across restarts
- **TLS/Certificate Errors**: Surface TLS/certificate errors in model download UI
- **llama.cpp Probe**: Made llama.cpp probe one-shot and removed fragile hasMeta heuristic
- Agent Folder Navigation
- **Notification Window Sizing**: Fixed notification window sizing and dismiss circle visibility
- **Japanese Translations**: Added missing Japanese translations and reordered handler for consistency
- **German Locale**: Fixed invalid JSON in German locale file
- i18n Spec Links

## [1.6.8] - 2026-04-14

### Added

- Speaker Diarization
- Speaker Reassignment UI
- Voice Fingerprint Linking
- Meeting AEC Helper
- Transcript-Level Dedupe
- Live Accuracy Hint

### Changed

- Meeting AEC Helper is Prebuilt

### Fixed

- Speaker Reassignment for Own Bubbles
- Live Speaker Lock Persistence
- Meeting System Audio Handling
- Local Whisper Speech Gate
- **Transcript Merge**: Preserve prior transcript when diarization merge arrives

### Security

- CMake Quoter Escape

## [1.6.7] - 2026-04-02

### Added

- Calendar Participants on Meeting Notes
- Save Notes as Files
- Responsive Settings Dialog
- Chat Sidebar
- Chat UX Polish
- Local Semantic Search
- Agent Tool Calling
- Embedded Chat in Notes
- Per-GPU Device Selector (#539)
- **Settings Keyboard Shortcut**: Cmd+, / Ctrl+, keyboard shortcut to open Settings
- **Notes Actions Button**: Actions sidebar button with redesigned action editor dialog
- Notes Folder Picker
- **Notes Sidebar Buttons**: New note and search notes buttons in the sidebar
- Meeting Echo Cancellation
- Linux Wrapper Script (#507)

### Changed

- Vercel AI SDK Migration
- Notes Bottom Bar Redesign
- Dialog Design System Alignment
- Removed Note Word Count
- Cloud Agent Streaming

### Fixed

- **Meeting Auto-Detection**: Fix auto-detection not firing for browser meetings
- **Meeting Transcription Provider**: Use local transcription provider for notes/meeting recording (#530)
- Meeting Partial Transcript Spam
- **Meeting Notification Timing**: Resolve notification popup timing and detection lifecycle bugs
- Folder/Note Race Conditions
- **Clipboard Preservation**: Preserve images and HTML in clipboard during paste-and-restore (#381)
- **Transcription Retry Provider**: Retry transcription uses configured provider instead of forcing Parakeet
- JSON Parse Validation (#541)
- GPU Selector Polish (#539)
- Meeting Participant Saves
- Chat Duplicate Conversations
- Linux Wayland Fixes (#468, #494)
- **Mic Permission Gate**: Remove mic permission gate, fix system audio detection
- Windows Build Signing
- Dead optimizeAudio Crash (#524)
- Download URL Logging (#540)

### Security

- Google Calendar Scopes
- **picomatch**: Bump to 4.0.4
- **brace-expansion**: Bump to 1.1.13 (security backport)
- **yaml**: Bump to 2.8.3
- **tar**: Bump to 7.5.13

## [1.6.6] - 2026-03-19

### Added

- Native macOS System Audio Tap
- TipTap Rich Text Editor
- Dual-Channel Meeting Transcription
- Meeting Segment Timestamps
- Meeting-Specific AI Prompts
- KDE Wayland Native Shortcuts (#486)
- Mistral Nemo 12B and Gemma 3 12B (#483)
- Post-Login Permissions Gate

### Changed

- Unified Notes Recording
- Notes Tab Rename
- Shared Note Title Generation
- **Simplified Permission Buttons**: Consolidated permission prompts to a single "Grant Access" action (#490)
- screenRecording → systemAudio Rename
- macOS 15+ System Audio Consent
- **Improved Notes Output**: Better generate notes output format and auto-title generation
- **Update Notification Polish**: Improved update notification transparency, icon, and copy
- Permission Re-validation

### Fixed

- **Gemini Agent Streaming**: Route Gemini agent streaming to the correct API endpoint
- Windows Mic Volume Mutation (#476)
- Linux Mono Transcription
- Meeting Bluetooth Audio
- Meeting Detection Suppression
- Windows Paste Modifier Keys
- **Meeting Session Reset**: Reset meeting audio send counts between sessions
- Meeting Hotkey Behavior
- STT Config Auth Timing
- Hotkey Restore on Failure
- **KDE Wayland Hotkeys**: Force XWayland on KDE Wayland to fix hotkey registration
- **Streaming Dictation Commands**: Use TipTap editor commands for streaming dictation input
- **Google OAuth Onboarding**: Fix Google OAuth users skipping onboarding flow
- Realtime Dictation Default
- KDE Plasma Overlay (#491)
- **Cleanup Prompt Refusal**: Fix cleanup prompt refusing to output command-like transcriptions (#478)
- KDE Wayland Clipboard Paste (#455)
- GNOME Agent Hotkey (#436)
- Agent Hotkey Conflict Warning
- **Meeting Hotkey Registration**: Await async `registerSlot` for meeting hotkey registration
- Media Pause During Dictation (#419)
- Meeting Chat Scroll Overlap
- macOS Media Remote Bundle (#487)
- **NSAudioCaptureUsageDescription**: Restore plist entry and increase audio probe timeout

### Security

- **undici CVE-2026-1526**: Bump undici to 6.24.1 to fix request smuggling vulnerability

## [1.6.5] - 2026-03-17

### Added

- **Data Retention Toggle**: New privacy setting to control whether transcription text is retained in history (Privacy & Data settings)

### Fixed

- Meeting Detection Reset

## [1.6.4] - 2026-03-15

### Added

- Meeting Mode Hotkey
- **Account Deletion**: Users can now delete their account from within the app
- Qwen3.5 Local Models
- Model Descriptions in Picker
- **Meeting Detection Toggle**: New setting to enable/disable automatic meeting detection
- **Dependabot**: Automated weekly npm dependency updates via Dependabot
- **CodeQL Static Analysis**: GitHub Actions workflow for automated security scanning
- **Zod Dependency**: Added Zod for input validation and sanitization

### Changed

- Multi-Monitor Floating Icon
- **Persistent Panel Position**: Panel start position now persists across app restarts
- Compact Hotkey Tooltip
- Cross-Window Settings Sync
- Agent Chat Title
- Windows Model Preservation

### Fixed

- Meeting Hotkey Overwrite
- Meeting Snap Timing (macOS)
- Meeting Detection False Positives
- Hotkey Tooltip Display
- Silence Detection Threshold (#411)

## [1.6.3] - 2026-03-12

### Changed

- **System Audio Permission Clarity**: Renamed "Screen Recording" to "System Audio" across all permission prompts, onboarding, and settings — makes it clear that OpenWhispr captures other participants' audio, not your screen
- Improved Permission Copy
- **Electron 39**: Upgraded from Electron 36 to 39, which uses the CoreAudio Tap API by default on macOS 14.2+ — eliminates the purple "screen recording" indicator, the "Your screen is being observed" lock screen message, and the misleading "Screen & System Audio Recording" permission prompt. Users now see "System Audio Recording Only" instead
- NSAudioCaptureUsageDescription
- **better-sqlite3 12**: Upgraded from v11 to v12 for Electron 39 V8 compatibility
- Localized in all 10 languages

### Added

- Hyprland Wayland Support (#416)

### Fixed

- Soft Voice Recognition
- OpenAI Realtime VAD Sensitivity
- Speech Onset Clipping
- Wayland Clipboard Paste (#416)
- Streaming Media Resume (#429)

## [1.6.2] - 2026-03-11

### Added

- System Audio for Notes
- Event-Driven Meeting Detection (#404)
- Notes Onboarding

### Changed

- Auto-Enable System Audio
- Deferred Transcript Display

### Fixed

- Windows Hotkey Stability
- **macOS Accessibility Permission Prompt**: Detect missing accessibility trust after startup and notify users with auto-opened Privacy settings and toast guidance — fixes silent Globe key failures on fresh installs
- Realtime Streaming Warmup
- Custom Dictionary Prompt Truncation (#405)
- Parakeet bzip2 on Windows 10 (#406)
- Business Plan Past-Due Check

### Removed

- Removed the Monitor toggle button from the dictation widget (system audio mode is now automatic)

## [1.6.1] - 2026-03-08

### Added

- WebSocket Streaming for BYOK Dictation
- Unified Streaming Path

### Fixed

- Transcript Loss on Disconnect
- Dictation IPC Callbacks
- Accessibility Permission Detection (macOS) (#394)
- Custom Cloud Provider Classification (#384)
- Blocking `execSync` in Meeting Detection
- BYOK Onboarding Override (#397)
- Windows Media Pause Toggle (#402)
- Linux Wayland Portal Permissions (#389)
- Chrome Sandbox Permissions (Linux)

### Changed

- Eliminated duplication and fixed style inconsistencies in dictation streaming helpers
- Cleaned up meeting detection code after the Windows input fix

## [1.6.0] - 2026-03-06

### Added

- Agent Mode
- Google Calendar Integration
- Meeting Recording & Live Transcription
- Cloud Notes with Sync
- Audio Retention & Retry
- Cmd+K Command Search
- Auto-Pause Media Playback
- Screen Recording Permission Flow (macOS)
- Configurable Recorder Position
- Auto-Paste Toggle
- Prompt Architecture Overhaul
- Dynamic Agent Window
- Save Failed Transcriptions
- Cloud Backup Toggle

### Changed

- **Removed Input Monitoring Requirement (macOS)**: Replaced CGEvent tap with NSEvent monitor for Globe/Fn key detection, eliminating the need for Input Monitoring privacy permission
- **Unified Screen Recording Permission UX**: Consolidated screen recording permission prompts across onboarding, meetings, and integrations into a consistent experience

### Fixed

- **Agent Panel Readability**: Made agent panel fully opaque for better text readability
- Local Model Streaming
- Mic Auto-Gain
- **Meeting Audio**: Fixed simultaneous system and mic audio capture for meetings
- KDE Wayland Paste
- **Meeting Detection**: Suppressed false meeting detection when no active calendar meeting exists
- OpenAI Realtime Session
- Agent Hotkey Persistence
- **Sidebar Height**: Fixed sidebar not extending full window height
- Empty Transcription Handling
- Command Search Styling
- Onboarding Accessibility UX
- **Orphaned Trial Note**: Removed orphaned trialNote reference from free plan pricing
- **Portal-Based Tooltips**: Fixed tooltip positioning and replaced download action with reveal-in-folder
- State-Aware Media Pause
- WebSocket Audio Buffering
- Video Track Loopback

## [1.5.5] - 2026-03-01

### Added

- Mode-Aware File Size Validation
- Large File Chunking
- Gemma 3 Local Models
- **Groq Model Updates**: Added new Groq models and removed deprecated ones (Maverick, Kimi K2 Instruct)
- Notes Editor Formatting Shortcuts
- Linux Wayland Paste Improvements
- **Granular Build Scripts**: Added individual build target scripts for more flexible CI/CD

### Fixed

- Fn/Globe Hotkey
- **GPU Activation**: Fixed GPU activation flow and Vulkan fallback behavior
- Groq i18n

## [1.5.4] - 2026-02-25

### Added

- Auto-Learn Correction Monitoring
- Config-Driven STT Routing
- Live Toggle in Notes

### Fixed

- STT Metadata Forwarding
- **BYOK Transcription Logging**: Fixed BYOK reasoning incorrectly suppressing transcribe logs

## [1.5.3] - 2026-02-24

### Added

- Unified GPU Banners
- GpuStatusBadge Redesign
- Streaming Usage Tracking
- Cloud API Telemetry
- Internationalization

### Fixed

- Windows Blank Screen
- IPC Echo Loop
- GPU Banner Navigation
- AI CTA Deep Link
- **Custom Endpoint Routing** (#311): Moved `reasoningProvider === "custom"` check to the top of `getModelProvider()` so custom endpoint models are never misrouted through built-in providers; custom models now show a neutral Globe icon
- KDE Wayland Terminal Detection
- RAM Leak on Provider Switch
- Streaming Usage Session Refresh
- Duplicate Transcription Logs
- Usage Cache Invalidation
- macOS Binary Architecture
- Globe Key Listener Resilience
- Parakeet Long Recordings

## [1.5.2] - 2026-02-24

### Fixed

- Reasoning Output
- Google OAuth
- **Linux KDE Taskbar**: Prevented dictation panel from appearing in KDE taskbar
- Intel Mac CI Builds (#196)

## [1.5.1] - 2026-02-23

### Added

- GPU-Accelerated Local Inference
- CUDA GPU Acceleration for Whisper
- On-Demand Vulkan Download

### Changed

- Vulkan Llama-Server Architecture

### Fixed

- macOS Paste Failure (#313)
- Windows Sherpa-onnx Extraction (#284)
- macOS Auto-Update Architecture

## [1.5.0] - 2026-02-23

### Added

- **Notes System**: Full-featured note-taking built into the control panel
  - Create, edit, and organize notes with a rich Markdown editor
  - Organize notes into custom folders with a default Personal folder
  - Upload audio files for transcription directly into notes
  - Real-time dictation widget for transcribing directly into a note
  - Drag-and-drop to reorder notes and move between folders
  - Guided onboarding flow for first-time notes users
- AI Actions on Notes
  - Action picker with customizable processing prompts
  - Action manager dialog for creating and editing action templates
  - Processing overlay with live progress feedback
- **Sidebar Navigation**: Redesigned control panel with persistent sidebar
  - New `ControlPanelSidebar` replaces the old tab-based layout
  - Dedicated views for History, Notes, Dictionary, and Settings
  - Collapsible sidebar for more content space
- **Referral Program**: Invite friends to earn free Pro months
  - Referral dashboard with invite tracking and status badges
  - Email invitation flow
  - Animated spectrogram share card with unique referral code
- New AI Models
- Settings Store
- Note Store & Action Store

### Changed

- Control Panel Architecture
- Settings Refactor
- UI Polish
- Locale Updates

### Fixed

- macOS Auto-Update Architecture
- Linux GTK Crash (#291)
- CI Pipeline (#298)
- **Buy Me a Coffee**: Updated funding link username

## [1.4.11] - 2026-02-13

### Added

- **Japanese Locale**: Full Japanese UI and prompt translations
- Windows Paste Terminal Detection

### Changed

- Windows Push-to-Talk Refactor
- Audio Recording Reentrancy Guards
- Synchronous Activation Mode
- **Default Agent Name**: Set default agent name to OpenWhispr

### Fixed

- Hide vs Minimize
- Minimized Window Restore

## [1.4.10] - 2026-02-13

### Added

- Deepgram Streaming Liveness Check
- Batch Transcription Fallback
- Full Locale Codes

### Fixed

- Deepgram Token Expiry
- Deepgram 401 Recovery

## [1.4.9] - 2026-02-12

### Fixed

- Deepgram Nova-3 Language Fallback

## [1.4.8] - 2026-02-12

### Added

- Referral Program
- Notes System
- Folder Organization
- Internationalization v1 (#258)
- Chinese Language Split (#267)
- **Russian Interface Language**: Added Russian to interface language options
- Deepgram Token Refresh & Keyterms

### Fixed

- macOS Non-English Keyboard Paste
- **Whisper Language Auto-Detection**: Pass `--language auto` to whisper.cpp explicitly so non-English audio isn't forced to English (#260)
- Model Download Pipeline
- **Sherpa-onnx Shared Libraries**: Always overwrite shared libraries during download to prevent stale architecture-mismatched binaries, with `--force` support
- **Chinese Translation Fixes**: Minor translation corrections for Chinese interface strings
- **Neon Auth Build Config**: Fixed auth build configuration

## [1.4.7] - 2026-02-11

### Added

- Deepgram Streaming Transcription (#249)

### Fixed

- BYOK After Upgrade (#263)
- PTT Double-Fire Prevention
- Archive Extraction Retry
- Email Verification Polling
- **Auth Build Bundling**: Added @neondatabase/auth packages to rollup externals for correct production bundling (#256)
- Neon Auth Build Config (#266)

### Changed

- **Build System**: Bumped Node version in build files

## [1.4.6] - 2026-02-10

### Added

- Robust Model Downloads
- Prompt Handling Improvements
- Past-Due Subscription Handling

### Fixed

- Parakeet Long Audio
- **Plus-Addressed Emails**: Reject plus-addressed emails (e.g., user+tag@example.com) during authentication
- **Double-Click Prevention**: Prevent duplicate requests when double-clicking checkout and billing buttons
- Auth Initialization Race

### Changed

- **Startup Performance**: Preload lazy chunks during auth initialization for faster page transitions
- **Code Cleanup**: Removed excess comments and simplified window management logic

## [1.4.5] - 2026-02-09

### Added

- Dictation Sound Effects Toggle
- Toast Notification Redesign
- **Floating Icon Auto-Hide**: New setting to auto-hide the floating dictation icon
- **Loading Screen Redesign**: Branded loading screen with logo and spinner
- **Discord Support Link**: Added Discord link to the support menu
- Auth-Aware Routing

### Fixed

- **Dropdown Dark Mode**: Fixed dropdown styling in dark mode
- **Toast Dark Mode**: Fixed toast colouring in dark mode
- Globe Key Persistence
- **Globe Listener Cross-Compilation**: Cross-compiled globe listener for x64

### Changed

- Startup Performance
- **Scrollbar Styling**: Subtle transparent-track scrollbar with thinner floating thumb

## [1.4.4] - 2026-02-08

### Fixed

- AI Enhancement CTA Persistence

### Changed

- **Code Cleanup**: Removed excess comments and section dividers in ControlPanel

## [1.4.3] - 2026-02-08

### Added

- Mistral Voxtral Transcription
- **TypeScript Compilation**: Added TypeScript as an explicit dev dependency with project-level `tsconfig.json`

### Fixed

- Linux Wayland Clipboard
- **Linux Window Flickering**: Fixed transparent window flickering on Wayland and X11 compositors
- **Windows Modifier-Only Hotkeys**: Support modifier-only hotkeys on Windows via native keyboard hook
- Update Installation
- Custom System Prompts
- **Audio Cue Audibility**: Improved dictation start/stop audio cue volume
- **Language Selector**: Fixed dropdown positioning and sizing inside settings modal
- Type Safety

### Changed

- Code Cleanup

## [1.4.2] - 2026-02-07

### Fixed

- AssemblyAI Streaming Reliability

## [1.4.1] - 2026-02-07

### Added

- Runtime .env Configuration
- Settings Retention on Pro

### Fixed

- **macOS Microphone Permission**: Resolved hardened-runtime mic permission prompt by routing through main-process IPC and unifying API key cache invalidation with event-based AudioManager sync
- AudioWorklet ASAR Loading
- Google OAuth Flow
- **Auth Security Hardening**: Safe JSON parsing, guarded URL constructor, and fixed error information leaks in auth code
- Deep Link Focus
- Neon Auth Electron Compatibility
- Billing Error Visibility
- **Hotkey Persistence**: Added file-based hotkey storage for reliable startup persistence (#181)
- **Email Verification**: Disabled Neon Auth email verification step for smoother onboarding

### Changed

- **Build Optimization**: Binary dependencies are now cached during build for faster CI
- UI Polish

## [1.4.0] - 2026-02-06

### Added

- OpenWhispr Cloud
  - Google OAuth and email/password authentication via Neon Auth
  - Email verification flow with polling and resend support
  - Password reset via email magic links
- **Subscription & Billing**: Free and Pro plans with Stripe-powered payments
  - Free plan with rolling weekly word limits (2,000 words/week)
  - Pro plan with unlimited transcriptions
  - 7-day free trial for new accounts with countdown display
  - In-app upgrade prompts when approaching or reaching usage limits
  - Stripe billing portal access for Pro subscribers
- Usage Tracking
- Account Section in Settings
- Upgrade Prompt Dialog
- **Cancel Processing Button**: Cancel ongoing transcription processing mid-flight
- Dynamic Window Resizing
- Dark Mode Icon Inversion

### Changed

- **Onboarding Redesign**: Auth-first onboarding flow
  - Signed-in users get a streamlined 3-step flow (Welcome → Setup → Activation)
  - Non-signed-in users get a 4-step flow with transcription mode selection
  - Permissions merged into Setup step for signed-in users
- Transcription Mode Architecture
  - Signed-in users default to OpenWhispr Cloud
  - Non-signed-in users choose between BYOK and Local
- Design System Overhaul
  - Button component now uses `text-foreground`, `bg-muted`, `border-border` instead of hardcoded hex values
  - Removed hardcoded classes and inline styles across components
  - Improved button and badge consistency
- Settings UI Redesign
- **Dark Mode Polish**: Premium button styling, glass morphism toasts, and streamlined visuals
- App Channel Isolation

### Fixed

- Light Mode UI Visibility
  - Settings gear icon in permission cards now uses `text-foreground`
  - Troubleshoot button uses proper foreground color
  - Reset button in developer settings now correctly shows destructive color
  - Settings and Help icons in the toolbar are now properly visible
  - Check for Updates button now renders correctly in light mode
- Provider Tab Flashing
- Local Reasoning Model Persistence
- **Parakeet Model Status**: Added dedicated IPC channel for Parakeet model status checks
- **Groq Qwen3 Models**: Removed thinking tokens from Qwen3 models on Groq provider
- OAuth Session Grace Period

## [1.3.3] - 2026-01-28

### Added

- ONNX Warm-up Inference
- Startup Preferences Sync

### Changed

- **macOS Tray Behavior**: Hide to tray on macOS for consistent cross-platform behavior

### Fixed

- **macOS Launch Crash**: Added `disable-library-validation` entitlement to resolve macOS launch crash (#120)
- Reasoning Model Default
- Windows Non-ASCII Usernames
- Windows Paths with Spaces

## [1.3.2] - 2026-01-27

### Changed

- **Linux Paste Tools**: Prefer xdotool over ydotool for better compatibility

### Fixed

- Windows Zip Extraction

## [1.3.1] - 2026-01-27

### Changed

- Download System Refactor
- Throttled Progress Display

## [1.3.0] - 2026-01-26

### Added

- NVIDIA Parakeet Support
  - `parakeet-tdt-0.6b-v3`: Multilingual (25 languages), ~680MB
- Windows Push-to-Talk
  - Supports compound hotkeys like `Ctrl+Shift+F11` or `CommandOrControl+Space`
  - Prebuilt binary automatically downloaded from GitHub releases
  - Fallback to tap mode if binary unavailable
- **Custom Dictionary**: Improve transcription accuracy for specific words, names, and technical terms
  - Add custom words through Settings → Custom Dictionary
  - Words are passed as hints to Whisper for better recognition
  - Works with both local and cloud transcription
- GitHub Actions Workflow
- Shared Download Utilities

### Changed

- **Download Scripts Refactored**: All download scripts now use shared utilities for consistency
- GitHub API Authentication
- Debug Logging Cleanup

### Fixed

- GNOME Wayland Hotkey Improvements
- **Hotkey Persistence**: Fixed hotkey selection not persisting correctly
- Custom Endpoint API Keys
- Custom Endpoint State
- Linux Stale Hotkey Registrations
- **Wayland XWayland Paste**: Try xdotool on Wayland when XWayland is available
- llama-server Libraries
- **STT/Reasoning Debug Logging**: Added missing debug logging for STT and reasoning pipelines

## [1.2.16] - 2026-01-24

### Fixed

- **App Startup Hang**: Fixed app initialization timing issues with Electron 36+
- **Manager Initialization**: Deferred manager initialization until after `app.whenReady()` to prevent hangs
- **Debug Logger Initialization**: Deferred debugLogger file initialization until `app.whenReady()`
- **Config Bundling**: Fixed missing config files in production builds
- **whisper.cpp Binary Version**: Updated whisper.cpp release names and bumped binary version

## [1.2.15] - 2026-01-22

### Added

- ydotool Fallback for Linux

### Changed

- Unified Prompt System
- **whisper.cpp Remote**: Refactored remote whisper.cpp integration for better reliability

## [1.2.14] - 2026-01-22

### Added

- Troubleshooting Mode
- Custom Transcription Endpoint
- Enhanced Clipboard Debugging

### Changed

- API Key Management
- Local Network Detection
- **Electron Builder**: Updated to latest version for improved build performance

### Fixed

- Windows/Linux Taskbar
- **Single Instance Lock**: Enforced single instance lock with cleaner window state checks
- **Model Provider Consistency**: Removed redundant fallbacks and ensured consistent use of getModelProvider()
- **Cross-env Support**: Fixed Windows compatibility in pack script using cross-env
- Linux X11 Paste
- **Tray Minimize**: Fixed minimize to tray functionality

## [1.2.12] - 2026-01-20

### Added

- LLM Download Cancellation

### Changed

- **Gemini Model Updates**: Updated Gemini models to latest versions
- Linux Wayland Improvements
- **whisper.cpp CUDA Support**: Updated whisper.cpp download script to include CUDA-enabled binaries

### Fixed

- Windows Paste Delay
- Blank Audio Prevention
- **Newline Handling**: Fixed newline formatting issues in transcribed text

## [1.2.11] - 2026-01-18

### Fixed

- ASAR Path Resolution
- **Update Checker**: Fixed auto-update checker initialization
- **Build Includes**: Ensured services and models are properly included in production builds
- **OS Module Import**: Fixed OS module import ordering

## [1.2.10] - 2026-01-17

### Fixed

- **Streaming Backpressure**: Fixed proper streaming backpressure handling in audio processing
- **Quit and Install**: Fixed update installation on app quit

## [1.2.9] - 2026-01-17

### Fixed

- **Path Resolution**: Improved path resolution for better cross-platform compatibility

## [1.2.8] - 2026-01-16

### Added

- Microphone Input Selection
- Push to Talk Mode
- Hotkey Listening Mode
- Hotkey Fallback System
- **Cross-Platform Accessibility Settings**: Quick access to system accessibility settings on macOS

### Changed

- Streamlined Onboarding
- **Improved Select Styling**: Enhanced dropdown select component appearance

### Fixed

- **FFmpeg Availability Types**: Corrected type definitions and optimized whisper-cpp download process
- **Whisper Models Path**: Fixed model storage path resolution
- **Better Path Resolution**: Improved error handling for file paths
- **Open Mic Settings**: Fixed system settings link for microphone configuration

## [1.2.7] - 2026-01-13

### Added

- Whisper Server HTTP Mode
- Pipeline Timing Instrumentation
- **Whisper Server Pre-warming**: Server pre-warms on startup for faster first transcription

### Changed

- **Windows Clipboard**: Reduced clipboard delays for faster text pasting on Windows

### Fixed

- Windows Update Install
- **Mac Build Workflows**: Fixed CI/CD to run separate workflows for Mac builds
- Mac DMG Build Race Condition
- Windows Download Script

## [1.2.6] - 2026-01-13

### Changed

- Settings Layout

### Fixed

- Linux Whisper Detection

## [1.2.5] - 2026-01-13

### Added

- Model Validation
- **Download Cancellation**: Added ability to cancel in-progress model downloads in whisper pickers
- **Windows Paste Performance**: Added nircmd for faster text pasting on Windows

### Fixed

- EventEmitter Memory Leak
- FFmpeg Path Resolution

### Changed

- **UI Cleanup**: Removed redundant UI elements for a cleaner interface

## [1.2.4] - 2026-01-13

### Changed

- whisper.cpp Packaging

### Fixed

- **Package Lock Sync**: Fixed package-lock.json synchronization with package.json dependencies

## [1.2.3] - 2026-01-13

### Added

- Extended Hotkey Support
- Improved Hotkey Error Messages

### Changed

- Linux Paste Tools

### Fixed

- Hotkey Debugging

## [1.2.2] - 2026-01-13

### Fixed

- React Version Mismatch

## [1.2.1] - 2026-01-13

### Fixed

- Blank Screen on Upgrade

## [1.2.0] - 2026-01-13

### Added

- Delete All Whisper Models
- **Model Deletion Confirmation**: Added confirmation dialog when deleting models in settings

### Changed

- Migrated to whisper.cpp
  - No longer requires Python installation
  - WebM-to-WAV audio conversion built-in
  - Significantly improved startup and transcription speed
- Streamlined Onboarding
- **Download Cancellation**: Added ability to cancel in-progress model downloads
- **CI/CD Updates**: Updated build and release workflows

### Fixed

- **IPC Handler**: Fixed broken IPC handler for model operations
- **Logging**: Standardized logging across the application
- **React Hook Dependencies**: Improved React hook dependency arrays for better performance
- **Button Styling**: Fixed button styling consistency across the application

### Removed

- **Python Dependency**: Removed Python requirement and all related installation code
- **whisper_bridge.py**: Removed Python-based Whisper bridge in favor of native whisper.cpp

## [1.1.2] - 2026-01-12

### Added

- **Linux Package Dependencies**: Recommended xdotool, wtype, and python3 packages for Linux users

### Fixed

- Python Installation Race Condition

## [1.1.1] - 2026-01-12

### Added

- Cross-Platform Paste Tools Detection

### Changed

- Qwen Model Compatibility
- **Model Registry Refactor**: disableThinking flag now uses the centralized model registry
- Consolidated ColorScheme Types
- Provider Icons

### Fixed

- **Recording Cancellation**: Restored cancel recording functionality that was accidentally removed
- Model Downloads
- Incomplete Download Prevention
- **Windows PowerShell Performance**: Optimized paste startup time on Windows

## [1.1.0] - 2026-01-10

### Added

- **Compound Hotkey Support**: Use multi-key combinations like `Cmd+Shift+K` or `Ctrl+Alt+D` for dictation
- **Groq API Integration**: Ultra-fast AI inference with Groq's cloud API
- **Auto-Update UI**: Download progress bars and install button in settings
- **Recording Cancellation**: Cancel an in-progress recording without transcribing
- **Release Notes Viewer**: Markdown-rendered release notes in settings

### Changed

- Major Hotkey Refactor
- **Consolidated Model Registry**: Single source of truth for all AI models (`modelRegistryData.json`)
- **Unified Model Picker**: Reusable component for both transcription and reasoning model selection
- Improved Latency Logging
- **Reduced Paste Delay**: Lowered from 100ms to 50ms for faster text insertion
- **Code Quality**: Added ESLint, Prettier for JS/TS, and Ruff for Python

### Fixed

- **Windows 11 Compatibility**: Fixed PATH separator, cache directories, and process termination
- **Python Virtual Environment**: Fixed race condition and added Arch Linux venv support
- Microphone Detection
- **Recording State Alignment**: Recording now aligns to MediaRecorder's actual start/stop events
- Caching Optimizations
- **Window Titles**: Electron window titles now set correctly after page load

## [1.0.15] - 2026-01-05

### Added

- Button to fully quit OpenWhispr processes from the application
- Linux terminal detection with automatic paste key switching (Ctrl+Shift+V for terminals)

### Changed

- Standardized logging on log levels with renderer IPC and `.env` refresh for consistent debug output

### Fixed

- Use `kdotool` for Wayland terminal detection, improving clipboard paste reliability
- Increased delay before restoring clipboard to avoid race conditions during paste operations
- Persist OpenAI key before onboarding test to prevent key loss during setup
- Windows Python discovery now correctly handles output parsing
- Keep FFmpeg debug schema as boolean type
- Fixed OpenWhispr documentation paths
- Windows: Resolved issue #16 with WAV validation, registry-based Python detection, and normalized FFmpeg paths

## [1.0.13] - 2025-12-24

### Added

- Enhanced Linux support with Wayland compatibility, multiple package formats (AppImage, deb, rpm, Flatpak), and native window controls
- Auto-detect existing Python during onboarding and gate the installer with a recheck option
- "Use Existing Python" skip flow to onboarding with confirmation dialog

### Changed

- Reuse audio manager and stabilize dictation toggle callback to fix recording latency
- Add cleanup functions to IPC listeners to prevent memory leaks
- Make Flatpak opt-in for local builds only

### Fixed

- Optimized transcription pipeline with caching, batched reads, and non-blocking operations for improved performance
- Reference error in settings page
- Removed redundant audio listener causing unnecessary processing
- Added IPC listener cleanup to prevent memory leaks
- Performance improvements: removed duplicate useEffect, fixed blur causing re-renders

### CI/CD

- Add caching for Electron and Flatpak downloads
- Add Flatpak runtime installation to workflow
- Add Linux packaging dependencies to GitHub Actions workflow

## [1.0.12] - 2025-11-13

### Added

- Added `scripts/complete-uninstall.sh` plus a new TROUBLESHOOTING guide so you can collect arch diagnostics, clean caches, and reset permissions before reinstalling stubborn builds.
- Control Panel history now auto-refreshes through a shared store and IPC events, so new, deleted, or cleared transcripts sync instantly without a manual refresh.
- Distribution artifacts now include both Apple Silicon and Intel macOS DMG/ZIP outputs, and the README documents Debian/Ubuntu packaging along with optional `xdotool` support.

### Changed

- The onboarding flow now validates dictation hotkeys before letting you continue, remembers whether cloud auth was skipped, and only persists sanitized API keys once supplied.
- History entries normalize timestamps and no longer run the removed legacy text cleanup helper, so the UI shows the exact Whisper output that was saved.

### Fixed

- Local Whisper now finds Python on Windows more reliably by scanning typical install paths, honoring `OPENWHISPR_PYTHON`, and surfacing actionable ENOENT guidance.
- Whisper installs automatically retry pip operations that hit PEP‑668, TOML, or permission errors, sanitizing the output and falling back to `--user` + legacy resolver when needed.

## [1.0.11] - 2025-10-13

### Added

- Settings, onboarding, and the AI model selector now accept OpenAI-compatible custom base URLs for both transcription and reasoning providers, complete with validation and reset helpers.
- Windows now gets full tray behavior: closing the control panel hides it to the tray, left-click reopens it, and the UI adds a native close button.

### Changed

- ReasoningService sends both `input` and `messages` payloads and automatically falls back between `/responses` and `/chat/completions` so older OpenAI-compatible endpoints keep working.

### Fixed

- Successful endpoint detection is cached per base URL, so the app remembers whether to call `/responses` or `/chat/completions` instead of retrying the wrong path forever.
- Custom endpoint fields now enforce HTTPS (with localhost as the lone exception) across the UI and services, preventing API keys from ever leaving over plain HTTP.

## [1.0.10] - 2025-10-07

### Added

- Added a `compile:globe` build step that emits a macOS Globe listener binary into `resources/bin` before every dev, pack, or dist command so the hotkey ships with all builds.

### Fixed

- Globe key failures now raise a macOS dialog, verify the bundled binary is executable, and kill/restart the listener cleanly so the shortcut survives packaging.

## [1.0.9] - 2025-10-07

### Changed

- Simplified the release workflow by removing the bespoke GitHub release job and letting electron-builder upload draft releases directly.

## [1.0.8] - 2025-10-03

### Fixed

- Globe/Fn hotkey reliability improved by showing the dictation panel before toggling, making focus optional, and surfacing listener spawn errors instead of failing silently.

## [1.0.7] - 2025-10-03

### Added

- Settings update controls now show download progress bars, install countdowns, and clearer messaging while fetching or installing new builds.

### Changed

- Auto-update internals now track listeners, cache the last release metadata, and keep auto-download/auto-install disabled until the user explicitly triggers an update, eliminating the previous memory leaks.

### Fixed

- `Install & Restart` now emits `before-quit`, enables `autoInstallOnAppQuit`, logs progress, and calls `quitAndInstall(false, true)` so updates actually apply when quitting or pressing the button.

## [1.0.6] - 2025-09-11

### Added

- Dictation Panel Command Menu
- macOS Globe Key Support
- Globe Key Selection UI
- Hotkey Validation
- Model Cache Cleanup
- Tray Controls

### Changed

- Dictation Overlay Placement
- Dictation Overlay Canvas
- Keyboard UX

### Fixed

- macOS Window Lifecycle
- Control Panel Stability
- Always-On-Top Enforcement
- Menu Labelling
- Non-mac Hotkey Guard

## [1.0.5] - 2025-09-10

### Fixed

- **Build System**: Fixed native module signing conflicts on macOS
  - Added `npmRebuild: true` to force rebuild of native modules during packaging
  - Added `buildDependenciesFromSource: true` to compile native dependencies from source
  - Added `better-sqlite3` to `asarUnpack` array to properly unpack SQLite3 native module
  - Resolves "different Team IDs" error when launching notarized macOS apps
- **CI/CD Pipeline**: Fixed automated release workflow issues
  - Removed automatic version update step from release workflow (version should be set before tagging)
  - Added `contents: write` permission to allow workflow to create GitHub releases
  - Fixes "Resource not accessible by integration" error during releases

### Technical Details

- This is a maintenance release focusing on build reliability and deployment infrastructure
- No feature changes or user-facing functionality updates
- All changes related to packaging, signing, and automated release processes

## [1.0.4] - 2025-09-09

### Added

- **Multi-Provider AI Support**: Integrated three major AI providers for text processing
  - OpenAI: Complete model suite including:
    - GPT-5 Series (Nano/Mini/Full) - Latest generation with deep reasoning
    - GPT-4.1 Series (Nano/Mini/Full) - Enhanced coding, 1M token context, June 2024 knowledge
    - o-series (o3/o3-pro/o4-mini) - Advanced reasoning models with extended thinking time
    - GPT-4o/4o-mini - Multimodal models with vision support
  - Anthropic: Claude Opus 4.1, Sonnet 4, and 3.5 variants for frontier intelligence
  - Google: Gemini 2.5 Pro/Flash/Flash-Lite and 2.0 Flash for advanced processing
- OpenAI Responses API Integration
  - Simplified request format with `input` array instead of `messages`
  - New response parsing for `output` items with typed content
  - Automatic handling of model-specific requirements
  - Better support for GPT-5 and o-series reasoning models
- **Enhanced Reasoning Service**: Complete TypeScript rewrite with provider abstraction
  - Automatic provider detection based on selected model
  - Secure API key caching with TTL
  - Unified retry strategies across all providers
  - Provider-specific token optimization (up to 8192 for Gemini)
- **Comprehensive Debug Logging**: Enhanced reasoning pipeline with stage-by-stage logging
  - Provider selection and routing logs
  - API key retrieval and validation logs
  - Request/response details for all providers
  - Error tracking with full stack traces
- **Improved Settings UI**: Comprehensive API key management for all providers
  - Color-coded provider sections (OpenAI=green, Anthropic=purple, Gemini=blue)
  - Inline API key validation and secure storage
  - Provider-specific model selection with descriptions

### Changed

- Default AI Model
- **Model Updates**: Refreshed all AI models to their latest 2025 versions
  - OpenAI: Added GPT-5 family (released August 2025), migrated to Responses API
  - Anthropic: Updated to Claude Opus 4.1 and Sonnet 4, fixed model naming
  - Gemini: Added latest 2.5 series models, increased token limits
- **ReasoningService**: Migrated from JavaScript to TypeScript for better type safety
- **API Endpoint Updates**:
  - OpenAI: Migrated from `/v1/chat/completions` to `/v1/responses`
  - Request format simplified for better performance
  - Response parsing updated for new output structure
- **Model Configuration Improvements**:
  - Fixed Anthropic model names (using hyphens instead of dots)
  - Increased Gemini 2.5 Pro token limits (2000 minimum)
  - Removed temperature parameter for GPT-5 and o-series models
- **Documentation**: Updated CLAUDE.md, README.md with comprehensive provider information

### Fixed

- **API Key Persistence**: All provider keys now properly save to `.env` file
  - Added `saveAllKeysToEnvFile()` method for consistent persistence
  - Keys reload automatically on app restart
  - Fixed Gemini and Anthropic key storage issues
- **CORS Issues**: Anthropic API calls now route through IPC handler
  - Avoids browser CORS restrictions in renderer process
  - Proper error handling in main process
- **Empty Response Handling**: Fixed "No text transcribed" error when AI returns empty
  - Falls back to original text when API returns nothing
  - Properly handles edge cases in response parsing
- **Parameter Compatibility**: Fixed OpenAI API parameter errors
  - GPT-5 models use simplified parameters (no max_tokens)
  - o-series models configured without temperature
  - Older models retain full parameter support

### Technical Improvements

- Added Gemini API integration with proper authentication flow
- Implemented SecureCache utility for API key management
- Enhanced IPC handlers for multi-provider support
- Updated environment manager with Gemini key storage
- Improved error handling with provider-specific messages
- Added comprehensive retry logic with exponential backoff
- Enhanced error messages with detailed logging
- Better fallback strategies for API failures
- Improved response validation and parsing
- Centralized API configuration in constants file
- Unified debugging system across all providers

## [1.0.3] - 2024-12-20

### Added

- **Local AI Models**: Integration with community models for complete privacy
  - Support for Llama, Mistral, and other open-source models
  - Local model management UI with download progress
  - Automatic model validation and testing
- **Enhanced Security**: Improved API key storage and management
  - System keychain integration where available
  - Encrypted localStorage fallback
  - Automatic key rotation support

### Fixed

- Resolved issues with Whisper model downloads on slow connections
- Fixed clipboard pasting reliability on Windows 11
- Improved error messages for better debugging
- Fixed memory leaks in long-running sessions

### Changed

- Optimized audio processing pipeline for 30% faster transcription
- Reduced app bundle size by 15MB through dependency optimization
- Improved startup time by lazy-loading heavy components

## [1.0.2] - 2024-12-19

### Added

- Automatic Python Installation
  - macOS: Uses Homebrew if available, falls back to official installer
  - Windows: Downloads and installs official Python with proper PATH configuration
  - Linux: Uses system package manager (apt, yum, or pacman)
- **Enhanced Developer Experience**:
  - Added MIT LICENSE file
  - Improved documentation for personal vs distribution builds
  - Added FAQ section to README
  - Added security information section
  - Clearer prerequisites and setup instructions
  - Added comprehensive CLAUDE.md technical reference
- **Dock Icon Support**: App now appears in the dock with activity indicator
  - Changed LSUIElement from true to false in electron-builder.json
  - App shows in dock on macOS with the standard dot indicator when running

### Changed

- Updated supported language count from 90+ to 58 (actual count in codebase)
- Improved README structure for better open source experience

## [1.0.1] - 2024-XX-XX

### Added

- Agent Naming System
  - Name your agent during onboarding (step 6 of 8)
  - Address your agent directly: "Hey [AgentName], make this more professional"
  - Update agent name anytime through settings
  - Smart AI processing distinguishes between commands and regular dictation
  - Clean output automatically removes agent name references
- Draggable Interface
- Dynamic Hotkey Display
- Flexible Hotkey System

### Changed

- **[BREAKING]** Removed click-to-record functionality to prevent conflicts with dragging
- **UI Behavior**: Recording is now exclusively controlled via hotkey (no accidental triggering)
- **Tooltip Text**: Shows "Press {your-hotkey} to speak" with actual configured hotkey
- **Cursor Styles**: Changed to grab/grabbing cursors to indicate draggable interface

### Fixed

- Hotkey Bug
- **Documentation**: Updated all docs to reflect current UI behavior and hotkey system
- **User Experience**: Eliminated confusion between drag and click actions

### Technical Details

- **Agent Naming Implementation**:
  - Added centralized agent name utility (`src/utils/agentName.ts`)
  - Enhanced onboarding flow with agent naming step
  - Updated ReasoningService with context-aware AI processing
  - Added agent name settings section with comprehensive UI
  - Implemented smart prompt generation for agent-addressed vs regular text
- Added IPC handlers for dynamic hotkey updates (`update-hotkey`)
- Implemented window-level dragging using screen cursor tracking
- Added real-time hotkey loading from localStorage in main dictation component
- Updated WindowManager to support runtime hotkey changes
- Added proper drag state management with smooth 60fps window positioning
- **Code Organization**: Extracted functionality into dedicated managers and React hooks:
  - HotkeyManager, DragManager, AudioManager, MenuManager, DevServerManager
  - useAudioRecording, useWindowDrag, useHotkey React hooks
  - WindowConfig utility for centralized window configuration
  - Reduced WindowManager from 465 to 190 lines through composition pattern

## [0.1.0] - 2024-XX-XX

### Added

- Initial release of OpenWhispr (formerly OpenWispr)
- Desktop dictation application using OpenAI Whisper
- Local and cloud-based speech-to-text transcription
- Real-time audio recording and processing
- Automatic text pasting via accessibility features
- SQLite database for transcription history
- macOS tray icon integration
- Global hotkey support (backtick key)
- Control panel for settings and configuration
- Local Whisper model management
- OpenAI API integration
- Cross-platform support (macOS, Windows, Linux)

### Features

- **Speech-to-Text**: Convert voice to text using OpenAI Whisper
- **Dual Processing**: Choose between local processing (private) or cloud processing (fast)
- Model Management
- **Transcription History**: View, copy, and delete past transcriptions
- **Accessibility Integration**: Automatic text pasting with proper permission handling
- **API Key Management**: Secure storage and management of OpenAI API keys
- **Real-time UI**: Live feedback during recording and processing
- **Global Hotkey**: Quick access via customizable keyboard shortcut
- **Database Storage**: Persistent storage of transcriptions with SQLite
- **Permission Management**: Streamlined macOS accessibility permission setup

### Technical Stack

- **Frontend**: React 19, Vite, TailwindCSS, Shadcn/UI components
- **Backend**: Electron 36, Node.js
- **Database**: better-sqlite3 for local storage
- **AI Processing**: OpenAI Whisper (local and API)
- **Build System**: Electron Builder for cross-platform packaging

### Security

- Local-first approach with optional cloud processing
- Secure API key storage and management
- Sandboxed renderer processes with context isolation
- Proper clipboard and accessibility permission handling
