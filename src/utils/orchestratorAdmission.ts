import type { OrchestratorVoiceStatus } from "../types/handsFree";

export async function copyAdmissionId(
  admission: OrchestratorVoiceStatus["admission"],
  writeClipboard = window.electronAPI.writeClipboard
) {
  if (!admission?.requestId) throw new Error("No confirmed admission ID is available.");
  const result = await writeClipboard(admission.requestId);
  if (!result?.success) throw new Error("Could not copy the ID to the clipboard.");
}
