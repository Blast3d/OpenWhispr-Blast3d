import { useCallback, useRef } from "react";
import SearchPalette, { type Hit } from "./SearchPalette";
import { views, workspaceTools, type ControlSection, type Section } from "./model";
import type { ControlPanelNavItem, ControlPanelView } from "../controlPanelNav";
import type { NoteItem } from "../../types/electron";
export interface Actions {
  open: (section: Section, target?: ControlSection) => void;
  workspace: (id: string) => void;
  view: (id: ControlPanelView) => void;
  settings: (id?: string) => void;
  note: (item: NoteItem) => void;
  classic: () => void;
}
export default function UniversalSearch(props: {
  query: string;
  close: () => void;
  nav: ControlPanelNavItem[];
  actions: Actions;
  run: string;
}) {
  const source = useRef(props);
  source.current = props;
  const search = useCallback(async (value: string): Promise<Hit[]> => {
    const { nav, actions, run } = source.current;
    const term = value.trim().toLowerCase();
    const api = window.electronAPI;
    const options: Hit[] = [
      ...views.map((title) => ({
        kind: "Tab",
        title,
        text: "Mission Control",
        action: () => actions.open(title),
      })),
      ...nav.map(({ id, label }) => ({
        kind: "Page",
        title: label,
        text: "OpenWhispr",
        action: () => actions.view(id),
      })),
      ...([
        ["conversation", "Saved conversation"],
        ["review", "Run review and acceptance"],
        ["workers", "Worker details"],
        ["readiness", "Bot readiness and CLI versions"],
        ["settings", "Run settings, automation and lead"],
      ] as const).map(([id, title]) => ({
        kind: "Run controls",
        title,
        text: "Orchestrator",
        action: () => actions.open("Run controls", id),
      })),
      ...Object.entries(workspaceTools).map(([id, title]) => ({
        kind: "Workspace",
        title,
        text: id === "brain" ? "Brain memories" : "Workspace",
        action: () => actions.workspace(id),
      })),
      ...Object.entries({
        "": "Settings",
        handsFreeReadback: "Voice and readback",
        privacyData: "Privacy and data",
        account: "Account",
      }).map(([id, title]) => ({
        kind: "Settings",
        title,
        text: "Open preferences",
        action: () => actions.settings(id || undefined),
      })),
      {
        kind: "Search",
        title: "Browse notes, folders and transcripts",
        text: "Open the original search",
        action: actions.classic,
      },
    ];
    if (!term) return options;
    const matches = options.filter((h) => (h.title + " " + h.text).toLowerCase().includes(term));
    const sources: Promise<Hit[]>[] = [
      api
        .getTranscriptionPage({ search: value.trim() })
        .then((r) =>
          r.items.map((i) => ({ kind: "Dictation", title: i.text.slice(0, 95), text: i.text }))
        ),
      api
        .searchNotes(value.trim(), 30)
        .then((notes) =>
          notes.map((n) => ({
            kind: "Note",
            title: n.title || "Untitled",
            text: n.content || "",
            action: () => actions.note(n),
          }))
        ),
      api.missionSnapshot({ run, search: value.trim() }).then((r) => r.results),
    ];
    if (nav.some((x) => x.id === "chat") && api.searchAgentConversations)
      sources.push(
        api
          .searchAgentConversations(value, 25)
          .then((rows) =>
            rows.map((c) => ({
              kind: "Chat",
              title: c.title || "Chat",
              text: c.last_message || "",
            }))
          )
      );
    (await Promise.allSettled(sources)).forEach((res, i) => {
      if (res.status === "fulfilled") matches.push(...res.value);
      else
        matches.push({
          kind: "Unavailable",
          title: ["Dictations", "Notes", "Workspace", "Chat"][i],
          text: "Could not search this source. Try again.",
        });
    });
    const rank = (h: Hit) =>
      h.kind === "Unavailable"
        ? 4
        : h.title.toLowerCase().startsWith(term)
          ? 0
          : h.title.toLowerCase().includes(term)
            ? 1
            : 2;
    return matches.sort((a, b) => rank(a) - rank(b));
  }, []);
  return <SearchPalette query={props.query} search={search} close={props.close} />;
}
