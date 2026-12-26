import { getSettings } from "../../stores/settingsStore";
import { isAgentAllowed, isLlmSelectionAllowed } from "../../stores/policyRules";
import { usePolicyStore } from "../../stores/policyStore";
import { resolveChatStreamingInference } from "../../helpers/dictationAgentInference";
import { persist, readLocal } from "./model";

type Recipient = { id: string; provider: string; label: string };
export type IdeaChat = {
  local: boolean;
  selectedId: string;
  recipients: Recipient[];
  route: string;
};

function selected() {
  const { config } = resolveChatStreamingInference(getSettings(), {
    inferenceScope: "chatIntelligence",
  });
  const mode = config.mode || "openwhispr";
  const provider = ["openwhispr", "local"].includes(mode) ? mode : config.provider;
  const policy = usePolicyStore.getState();
  if (!isAgentAllowed(policy) || !isLlmSelectionAllowed(policy, { mode, provider })) {
    throw new Error("Chat unavailable by policy.");
  }
  const host =
    mode === "self-hosted" ? config.remoteUrl : provider === "custom" ? config.cloudBaseUrl : "";
  const model = config.model.trim();
  if (
    ((mode === "providers" || mode === "enterprise") && (!provider || !model)) ||
    (mode === "self-hosted" && !host?.trim())
  ) {
    throw new Error("Finish setting up Chat in Settings, then reopen Workshop.");
  }
  return {
    config,
    mode,
    model,
    route: JSON.stringify([mode, provider, model, host]),
    label: [provider, model, host ? new URL(host).host : ""].filter(Boolean).join(" · "),
  };
}

async function installedModels(): Promise<Recipient[]> {
  const models = await window.electronAPI.modelGetAll();
  return models.flatMap((m) =>
    m.isDownloaded && !m.isDownloading && m.id.trim() && m.providerId
      ? [{ id: m.id, provider: m.providerId, label: `Local · ${m.name}` }]
      : []
  );
}

export async function ideaChat(): Promise<IdeaChat> {
  const { config, mode, model, route, label } = selected();
  const local = mode === "local";
  const recipients = local
    ? await installedModels()
    : [{ id: model, provider: config.provider, label }];
  if (!recipients.length) {
    throw new Error(
      "No local models installed. Download a model in Chat settings, then reopen Workshop."
    );
  }
  return { local, selectedId: model, recipients, route };
}

export function brainstorm(prompt: string, expected: Recipient, route: string) {
  return askChat(
    prompt,
    expected,
    route,
    "Suggest one practical product idea. Follow the requested format. No tools."
  );
}

export async function askChat(
  prompt: string,
  expected: Recipient,
  route: string,
  systemPrompt: string
) {
  const { default: reasoning } = await import("../../services/ReasoningService");
  const current = await ideaChat();
  const recipient = current.recipients.find(
    (m) => m.id === expected.id && m.provider === expected.provider && m.label === expected.label
  );
  // Check policy and settings again after the asynchronous inventory lookup.
  const { config: c, mode, route: latest } = selected();
  if (current.route !== route || latest !== route)
    throw new Error("Chat settings changed. Reopen this view and review the request again.");
  if (!recipient)
    throw new Error("That model is no longer installed. Reopen this view to choose another.");
  const messages = [{ role: "user", content: prompt }];
  const custom = mode === "providers" && c.provider === "custom";
  const stream =
    mode === "openwhispr"
      ? reasoning.processTextStreamingCloud(messages, { systemPrompt })
      : reasoning.processTextStreamingAI(messages, recipient.id, recipient.provider, {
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
  if (!result.trim()) throw new Error("No response returned.");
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
