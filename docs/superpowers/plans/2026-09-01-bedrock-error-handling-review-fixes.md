# Bedrock Error-Handling Review Fixes Implementation Plan

September 1, 2026 plan for six review findings. The original worker workflow
required superpowers:subagent-driven-development (preferred) or
superpowers:executing-plans. Follow current project instructions for execution.
See `docs/superpowers/specs/2026-09-01-bedrock-error-handling-review-fixes-design.md`.

Stack covers Electron IPC, TypeScript/JavaScript, React, Vercel AI SDK 6,
`@ai-sdk/amazon-bedrock` 4, AWS SDK v3 and Node tests.

## Global Constraints

- Use strict TDD. Observe each expected failure before the smallest production
  change, then verify green without new warnings. Run `npm run typecheck && npm run lint`
  after each task. Commit examples require explicit authorization and only named files.
- Keep six attempts with exponential backoff and random jitter for 503, 429,
  timeouts and audited safe-network failures only. Never retry authentication,
  permission, invalid-model, configuration or user cancellation. No region failover.
- Preserve `RetryError.lastError`, original error, HTTP status, AWS type/request ID,
  exact 503/429/timeout copy, and expandable/copyable details.
- Keep “Original dictation pasted without AI cleanup.” visually secondary,
  separate and conditional on cleanup failure followed by actual original-text
  paste. Suppress for checks, eventual success, disabled auto-paste, failure,
  no-op, translation, Agent and selection edits.
- Preserve Azure, Vertex, Agent streaming, translation, selection edits and
  non-cleanup dictation.

### Task 1: Abortable Bedrock request lifecycle

- [ ] Inject 503 and a sleep that signals entry, then waits for abort. Cancel
  during backoff. Assert original abort reason, one operation, no subsequent
  attempt.
- [ ] Expect failure from uninterruptible sleep.

```bash
node --import tsx --test test/helpers/bedrockRequestPolicy.test.js
```

- [ ] Extend `runBedrockRequest(operation, { signal, ...retryOptions })`.
  Call `signal?.throwIfAborted()` before each operation and before classifying
  exceptions. Pass signal to sleep. Reject with `signal.reason` and remove
  listeners on either outcome.
- [ ] Capture `ipcMain.on` listeners. Fake sender integer `id`, `once`,
  `removeListener` and `isDestroyed`. Make `generateText` reject on
  `options.abortSignal` timeout. Check connection with short `timeoutMs` must
  attempt six times with exact timeout copy. Cancel pending cleanup/backoff
  only for that sender. Verify preload forwarding.
- [ ] Expect missing timeout and cancellation failures.

```bash
node --import tsx --test test/helpers/bedrockEnterpriseIpc.test.js test/helpers/preloadAuthBridge.test.js
```

- [ ] Use dedicated `AgentStreamRequestRegistry.begin(senderId, requestId)`
  with fresh UUID. Destruction and `enterprise-reasoning-cancel` invoke
  `cancelSender` for that sender only. Pass controller signal through retries,
  combined with fresh per-attempt timeouts for AI calls. Complete only that
  controller in `finally`. For connection checks use
  `AbortSignal.timeout(config?.timeoutMs || 30_000)` and `maxRetries: 0`.
  Forward and type optional `window.electronAPI.cancelEnterpriseReasoning()`.
  Invoke beside `cancelCloudReason()` in `ReasoningService.cancelAllRequests()`.
  Preserve `processEnterpriseReasoning(...)` result shape.
- [ ] Verify focused regressions.
- [ ] Check types/lint and review the scoped commit.

```bash
node --import tsx --test test/helpers/bedrockRequestPolicy.test.js test/helpers/bedrockEnterpriseIpc.test.js test/helpers/preloadAuthBridge.test.js test/helpers/audioManagerCancelLifecycle.test.js test/services/enterpriseInferenceErrors.test.js
git add src/helpers/enterpriseProviderErrors.js src/helpers/ipcHandlers.js src/services/ReasoningService.ts preload.js src/types/electron.ts test/helpers/bedrockRequestPolicy.test.js test/helpers/bedrockEnterpriseIpc.test.js test/helpers/preloadAuthBridge.test.js
git commit -m "fix(enterprise): cancel Bedrock cleanup requests"
```

### Task 2: Preserve real AWS credential errors and resolved region

- [ ] Throw a managed provider error with `name`, `$metadata.httpStatusCode`,
  `$metadata.requestId` and `cause`. Assert identical rejected object. Successful
  real SDK construction must reach fetch without repeat credential resolution.
  Await Azure tests and preserve URLs/authorization headers.
- [ ] Expect SDK wrapping to lose identity.

```bash
node --import tsx --test test/helpers/enterpriseAiProviders.test.js
```

- [ ] Make `getEnterpriseAIModel(provider, model, apiKey, enterprise): Promise<LanguageModel>`
  and `createBedrockModel` asynchronous. Await managed provider or
  `fromNodeProviderChain` profile before `createAmazonBedrock`. Pass resolved
  `accessKeyId`, `secretAccessKey` and optional `sessionToken`. Keep static
  keys, environment fallback and `us-east-1` default. Await all three IPC callers.
- [ ] Resolve managed `us-west-2` against missing/conflicting renderer settings.
  Require that region in permission/model/configuration errors. Managed
  `ExpiredTokenException` must preserve metadata without `aws sso login --profile default`.
- [ ] Test `AI_APICallError` causes for `ENETDOWN`, `EHOSTDOWN`,
  `UND_ERR_HEADERS_TIMEOUT` and `UND_ERR_BODY_TIMEOUT`. All retry. First two
  use network copy, last two exact timeout copy.
- [ ] Expect stale region/profile and missing classification failures.

```bash
node --import tsx --test test/helpers/bedrockRequestPolicy.test.js test/helpers/bedrockEnterpriseIpc.test.js
```

- [ ] Carry runtime across catch, merging only resolved `bedrockRegion`.
  In `mapBedrockError` use `config.managedContext` for company sign-out/sign-in
  guidance without commands. Manual profiles retain `aws sso login --profile <profile>`.
  Add all four safe codes and both Undici timeout classifications.
- [ ] Verify focused tests including Azure and exact messages.
- [ ] Check types/lint and review the scoped commit.

```bash
node --import tsx --test test/helpers/enterpriseAiProviders.test.js test/helpers/bedrockRequestPolicy.test.js test/helpers/bedrockEnterpriseIpc.test.js test/services/enterpriseInferenceErrors.test.js test/services/managedEnterpriseRouting.test.js
git add src/helpers/enterpriseAiProviders.js src/helpers/enterpriseProviderErrors.js src/helpers/ipcHandlers.js test/helpers/enterpriseAiProviders.test.js test/helpers/bedrockRequestPolicy.test.js test/helpers/bedrockEnterpriseIpc.test.js
git commit -m "fix(enterprise): preserve Bedrock credential diagnostics"
```

### Task 3: Report cleanup fallback only after a real paste

- [ ] Create `ipcPasteOutcome.test.js` around real `paste-text`. Onboarding must
  return `{ success: true, pasted: false }` without clipboard calls. Normal
  success returns `{ success: true, pasted: true }` after exactly one paste.
- [ ] Use preload-shaped mocks. Require false from `AudioManager.safePaste`
  for no-op and record fallback only after affirmative paste.
- [ ] Expect implicit success failures.

```bash
node --import tsx --test test/helpers/ipcPasteOutcome.test.js test/helpers/audioManagerCleanupFallback.test.js test/helpers/useAudioRecordingCleanupFallback.test.js
```

- [ ] Return true only after `clipboardManager.pasteText` resolves. Type
  `window.electronAPI.pasteText(...)` as `Promise<{ success: true; pasted: boolean }>`.
  Keep preload transparent, ignored-result callers, selection replacement and
  toast rendering unchanged.

```js
const result = await window.electronAPI.pasteText(text, options);
return result?.pasted === true;
```

- [ ] Verify no fallback on failed, disabled or no-op paste.
- [ ] Check types/lint and review the scoped commit.

```bash
node --import tsx --test test/helpers/ipcPasteOutcome.test.js test/helpers/audioManagerCleanupFallback.test.js test/helpers/useAudioRecordingCleanupFallback.test.js test/helpers/cleanupFailureToast.test.js test/helpers/audioManagerCancelLifecycle.test.js
git add src/helpers/ipcHandlers.js src/helpers/audioManager.js preload.js src/types/electron.ts test/helpers/ipcPasteOutcome.test.js test/helpers/audioManagerCleanupFallback.test.js test/helpers/useAudioRecordingCleanupFallback.test.js
git commit -m "fix(dictation): report only completed fallback pastes"
```

### Final verification

- [ ] Run all focused regressions above.
- [ ] Run `npm run typecheck`.
- [ ] Run `npm run lint`.
- [ ] Run `npm run format:check`.
- [ ] Run `npm run build:renderer`.
- [ ] Run `npm test`, compare failures with baseline and rerun affected files.
- [ ] Request fresh whole-branch review of
  `abfaf2ba010a7a122a70eb7ec4541324eebaf33d..HEAD` against all requirements.
