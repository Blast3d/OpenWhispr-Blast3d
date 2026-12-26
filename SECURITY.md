# Security Policy

## Supported Versions

Support covers 1.7.x and excludes earlier versions.

## Reporting a Vulnerability

Report privately through [GitHub](https://github.com/OpenWhispr/openwhispr/security/advisories/new) or security@openwhispr.com. Never open public issues. We acknowledge reports within 48 hours and target critical fixes within seven days.

## Scope

Include audio/transcript code execution, native privilege escalation, exposed credentials, renderer XSS, unsafe IPC and supply-chain attacks. Exclude unlocked-device physical access, local denial of service and social engineering.

## Security Model

- whisper.cpp and Parakeet process locally unless users configure external transcription.
- Electron `safeStorage` protects BYOK and AWS/Azure/Vertex credentials in `userData/secure-keys/` via Keychain, DPAPI or libsecret. **Linux without a keyring falls back to plaintext.** Nonsecret settings use `.env`.
- Builds compile native helpers from source. Renderer context isolation restricts access through preload.

## Disclosure Policy

We coordinate disclosure and credit reporters in the changelog after release unless they request anonymity.
