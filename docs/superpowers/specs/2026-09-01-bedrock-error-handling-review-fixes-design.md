# Bedrock Error-Handling Review Fixes Design

Approved September 1, 2026.

## Goal

Close six `ddf983fd` findings for Check connection and dictation cleanup.

## Binding requirements

Allow six total attempts with exponential backoff and random jitter only for
503, 429, timeout and audited network failures. Never retry authentication,
permission, invalid-model, configuration or cancellation. Keep specific guidance.

Unwrap `RetryError.lastError`. Preserve cause, HTTP status, AWS type/request ID,
exact 503/429/timeout messages and expandable or copyable details.

Show “Original dictation pasted without AI cleanup.” separately and quietly
only after cleanup failure and actual original-text paste. Exclude checks,
eventual success and skipped/failed pastes.

## Review findings to close

1. Abort main-process cleanup and backoff.
2. Bound connection checks.
3. Preserve SDK credential errors and managed/manual context.
4. Report resolved region.
5. Distinguish onboarding no-op.
6. Retry `ENETDOWN`, `EHOSTDOWN`, `UND_ERR_HEADERS_TIMEOUT` and
   `UND_ERR_BODY_TIMEOUT`, treating both Undici codes as timeouts.

## Architecture

Registry keys combine renderer sender and request ID. Signal every attempt
and delay. Resolve credentials before model construction. Map runtime region.
Return `{ success, pasted }` from `paste-text`.

## Scope boundaries

No region failover, unrelated test fixes or changes to Azure, Vertex,
Agent streaming, translation, selection-edit or other dictation.
