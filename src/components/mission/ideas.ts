import { getSettings } from "../../stores/settingsStore";
import { isAgentAllowed, isLlmSelectionAllowed } from "../../stores/policyRules";
import { usePolicyStore } from "../../stores/policyStore";
import { resolveChatStreamingInference } from "../../helpers/dictationAgentInference";
import { persist, readLocal } from "./model";

function selected() {
  const { config } = resolveChatStreamingInference(getSettings(), {
    inferenceScope: "chatIntelligence",
  });
  const mode = config.mode || "openwhispr";
  const provider = ["openwhispr", "local"].includes(mode) ? mode : config.provider;
  const policy = usePolicyStore.getState();
  const allowed = isAgentAllowed(policy) && isLlmSelectionAllowed(policy, { mode, provider });
  const host =
    mode === "self-hosted" ? config.remoteUrl : provider === "custom" ? config.cloudBaseUrl : "";
  return {
    config,
    mode,
    allowed,
    label: allowed
      ? [provider, config.model, host ? new URL(host).host : ""].filter(Boolean).join(" · ")
      : "Chat unavailable by policy",
  };
}
export function ideaModel() {
  try {
    return selected().label || "Set up Chat first";
  } catch {
    return "Set up Chat first";
  }
}
export async function brainstorm(prompt: string, expected: string) {
  const { default: reasoning } = await import("../../services/ReasoningService");
  const { config: c, mode, allowed, label } = selected();
  if (!allowed || !label || label !== expected)
    throw new Error("Check the selected Chat provider and review the prompt again.");
  const messages = [{ role: "user", content: prompt }];
  const systemPrompt = "Suggest one practical product idea. Follow the requested format. No tools.";
  const custom = mode === "providers" && c.provider === "custom";
  const stream =
    mode === "openwhispr"
      ? reasoning.processTextStreamingCloud(messages, { systemPrompt })
      : reasoning.processTextStreamingAI(messages, c.model, c.provider, {
          systemPrompt,
          inferenceScope: "chatIntelligence",
          lanUrl: mode === "self-hosted" ? c.remoteUrl : undefined,
          baseUrl: custom ? c.cloudBaseUrl : undefined,
          customApiKey: custom || mode === "self-hosted" ? c.customApiKey : undefined,
          disableThinking: c.disableThinking,
        });
  let result = "";
  for await (const chunk of stream) {
    if (chunk.type === "content") result += chunk.text || "";
  }
  if (!result.trim()) throw new Error("No proposal returned.");
  return result.trim();
}

export type Draft = {
  id: string;
  brief: string;
  status: "Ready" | "Working" | "Done";
  created: string;
};
export function drafts(project: string): Draft[] {
  const rows = readLocal<Draft[]>("mc.drafts." + project, []);
  return Array.isArray(rows)
    ? rows.filter((r) => r && typeof r.brief === "string" && typeof r.id === "string")
    : [];
}
export function saveDrafts(project: string, items: Draft[]) {
  return persist("mc.drafts." + project, items);
}
