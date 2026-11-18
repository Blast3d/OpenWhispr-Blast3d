import { companionNative, nativeAudioAvailable } from "./audio";

export interface CompanionCredentials { endpoint: string; token: string; deviceId: string }
const KEY = "openwhispr.companion.pairing.v1";

function parseCredentials(value: string | null | undefined): CompanionCredentials | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.endpoint !== "string" || typeof record.token !== "string" || typeof record.deviceId !== "string") return null;
    if (!record.token || record.token.length > 512 || record.deviceId.length > 128 || record.endpoint.length > 2048) return null;
    const url = new URL(record.endpoint);
    const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
    if (url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) return null;
    return { endpoint: url.origin, token: record.token, deviceId: record.deviceId };
  } catch { return null; }
}

export async function loadCredentials(): Promise<CompanionCredentials | null> {
  if (nativeAudioAvailable()) return parseCredentials((await companionNative.loadCredentials()).value);
  try { return parseCredentials(sessionStorage.getItem(KEY)); }
  catch { return null; }
}

export async function saveCredentials(credentials: CompanionCredentials): Promise<void> {
  const valid = parseCredentials(JSON.stringify(credentials));
  if (!valid) throw new Error("Invalid companion pairing response.");
  const value = JSON.stringify(valid);
  if (nativeAudioAvailable()) await companionNative.saveCredentials({ value });
  else sessionStorage.setItem(KEY, value);
}

export async function clearCredentials(): Promise<void> {
  if (nativeAudioAvailable()) await companionNative.clearCredentials();
  else sessionStorage.removeItem(KEY);
}
