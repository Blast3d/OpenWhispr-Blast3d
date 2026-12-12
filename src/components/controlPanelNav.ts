import type React from "react";
import { useTranslation } from "react-i18next";
import {
  Home,
  BarChart3,
  MessageSquare,
  NotebookPen,
  BookOpen,
  Upload,
  Blocks,
  Monitor,
} from "./icons";
import { Headphones, History } from "lucide-react";
import { getCachedPlatform } from "../utils/platform";
import { isAgentAllowed, isPolicyActionAllowed } from "../stores/policyRules";
import { usePolicyStore } from "../stores/policyStore";

export type ControlPanelView =
  | "home"
  | "history"
  | "insights"
  | "chat"
  | "personal-notes"
  | "dictionary"
  | "upload"
  | "integrations"
  | "workspace"
  | "hands-free";

export interface ControlPanelNavItem {
  id: ControlPanelView;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}

export function isMissionControlEnabled() {
  return getCachedPlatform() === "win32" && !!window.electronAPI?.missionSnapshot;
}

/**
 * Single source of truth for main-window navigation. The sidebar renders these
 * rows and the top bar shows the active item's label as the page title, so the
 * two can never disagree.
 */
export function useControlPanelNavItems(): ControlPanelNavItem[] {
  const { t } = useTranslation();
  const agentAllowed = usePolicyStore(isAgentAllowed);
  const policyActionsAllowed = usePolicyStore((state) => isPolicyActionAllowed(state));

  return [
    { id: "home", label: isMissionControlEnabled() ? "Mission Control" : t("sidebar.home"), icon: Home },
    ...(getCachedPlatform() === "win32"
      ? [{ id: "hands-free" as const, label: "Hands Free", icon: Headphones }]
      : []),
    ...(getCachedPlatform() === "win32" ? [{ id: "history" as const, label: "History", icon: History }] : []),
    { id: "workspace", label: t("sidebar.workspace"), icon: Monitor },
    { id: "insights", label: t("sidebar.insights"), icon: BarChart3 },
    ...(agentAllowed
      ? [{ id: "chat" as const, label: t("sidebar.chat"), icon: MessageSquare }]
      : []),
    { id: "personal-notes", label: t("sidebar.notes"), icon: NotebookPen },
    ...(policyActionsAllowed
      ? [{ id: "upload" as const, label: t("sidebar.upload"), icon: Upload }]
      : []),
    { id: "dictionary", label: t("sidebar.dictionary"), icon: BookOpen },
    { id: "integrations", label: t("sidebar.integrations"), icon: Blocks },
  ];
}
