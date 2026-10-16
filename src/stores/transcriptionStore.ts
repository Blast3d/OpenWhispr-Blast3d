import { create } from "zustand";
import type { TranscriptionItem } from "../types/electron";

interface TranscriptionState {
  transcriptions: TranscriptionItem[];
  includeDiscarded: boolean;
  search: string;
  dateRange: "all" | "today" | "week";
  nextCursor: { timestamp: string; id: number } | null;
  hasMore: boolean;
  loading: boolean;
  error: string;
  windowShifted: boolean;
}

const useTranscriptionStore = create<TranscriptionState>()(() => ({
  transcriptions: [],
  includeDiscarded: false,
  search: "",
  dateRange: "all",
  nextCursor: null,
  hasMore: false,
  loading: false,
  error: "",
  windowShifted: false,
}));

let hasBoundIpcListeners = false;
const DEFAULT_LIMIT = 50;
const MAX_VISIBLE = 500;
let requestGeneration = 0;

export function historyDateBounds(range: TranscriptionState["dateRange"], now = new Date()) {
  if (range === "all") return {};
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const until = new Date(from);
  until.setDate(until.getDate() + 1);
  if (range === "week") from.setDate(from.getDate() - 6);
  return { from: from.toISOString(), until: until.toISOString() };
}

export const getHistoryState = () => useTranscriptionStore.getState();
export const useHistoryBrowser = () => useTranscriptionStore();

function ensureIpcListeners() {
  if (hasBoundIpcListeners || typeof window === "undefined") {
    return;
  }

  const disposers: Array<() => void> = [];

  if (window.electronAPI?.onTranscriptionAdded) {
    const dispose = window.electronAPI.onTranscriptionAdded((item) => {
      if (item) {
        addTranscription(item);
      }
    });
    if (typeof dispose === "function") {
      disposers.push(dispose);
    }
  }

  if (window.electronAPI?.onTranscriptionDeleted) {
    const dispose = window.electronAPI.onTranscriptionDeleted(({ id }) => {
      removeTranscription(id);
    });
    if (typeof dispose === "function") {
      disposers.push(dispose);
    }
  }

  if (window.electronAPI?.onTranscriptionUpdated) {
    const dispose = window.electronAPI.onTranscriptionUpdated((item) => {
      if (item) {
        updateTranscription(item);
      }
    });
    if (typeof dispose === "function") {
      disposers.push(dispose);
    }
  }

  if (window.electronAPI?.onTranscriptionsCleared) {
    const dispose = window.electronAPI.onTranscriptionsCleared(() => {
      clearTranscriptions();
    });
    if (typeof dispose === "function") {
      disposers.push(dispose);
    }
  }

  hasBoundIpcListeners = true;

  window.addEventListener("beforeunload", () => {
    disposers.forEach((dispose) => dispose());
  });
}

export async function initializeTranscriptions(
  _limit = DEFAULT_LIMIT,
  includeDiscarded = useTranscriptionStore.getState().includeDiscarded
) {
  ensureIpcListeners();
  const generation = ++requestGeneration;
  useTranscriptionStore.setState({
    includeDiscarded,
    loading: true,
    error: "",
    transcriptions: [],
    nextCursor: null,
    hasMore: false,
    windowShifted: false,
  });
  return fetchHistoryPage(generation, false);
}

async function fetchHistoryPage(generation: number, append: boolean) {
  const state = useTranscriptionStore.getState();
  try {
    const page = await window.electronAPI.getTranscriptionPage({
      includeDiscarded: state.includeDiscarded,
      search: state.search,
      ...historyDateBounds(state.dateRange),
      cursor: append ? state.nextCursor : null,
    });
    if (generation !== requestGeneration) return [];
    if (
      !Array.isArray(page.items) ||
      page.items.length > DEFAULT_LIMIT ||
      (page.hasMore && (!page.nextCursor || !Number.isSafeInteger(page.nextCursor.id)))
    )
      throw new Error("Invalid history page");
    const merged = append
      ? [...useTranscriptionStore.getState().transcriptions, ...page.items]
      : page.items;
    const unique = [...new Map(merged.map((item) => [item.id, item])).values()];
    useTranscriptionStore.setState({
      transcriptions: unique.slice(-MAX_VISIBLE),
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
      loading: false,
      windowShifted: state.windowShifted || unique.length > MAX_VISIBLE,
    });
    return page.items;
  } catch (error) {
    if (generation === requestGeneration)
      useTranscriptionStore.setState({
        loading: false,
        error: error instanceof Error ? error.message : "Could not load history",
      });
    throw error;
  }
}

export async function loadOlderTranscriptions() {
  const state = useTranscriptionStore.getState();
  if (state.loading || !state.hasMore) return [];
  useTranscriptionStore.setState({ loading: true, error: "" });
  return fetchHistoryPage(requestGeneration, true);
}

export async function setHistoryFilters(
  filters: Partial<Pick<TranscriptionState, "search" | "dateRange" | "includeDiscarded">>
) {
  useTranscriptionStore.setState(filters);
  return initializeTranscriptions();
}

export function addTranscription(item: TranscriptionItem) {
  if (!item) return;
  if (item.status === "discarded" && !useTranscriptionStore.getState().includeDiscarded) return;
  const state = useTranscriptionStore.getState();
  if (state.search || state.dateRange !== "all") {
    void initializeTranscriptions().catch(() => {});
    return;
  }
  const { transcriptions } = useTranscriptionStore.getState();
  const withoutDuplicate = transcriptions.filter((existing) => existing.id !== item.id);
  useTranscriptionStore.setState({
    transcriptions: [item, ...withoutDuplicate].slice(0, MAX_VISIBLE),
  });
}

export function removeTranscription(id: number) {
  if (id == null) return;
  const { transcriptions } = useTranscriptionStore.getState();
  const next = transcriptions.filter((item) => item.id !== id);
  if (next.length === transcriptions.length) return;
  useTranscriptionStore.setState({ transcriptions: next });
}

export function updateTranscription(item: TranscriptionItem) {
  if (!item) return;
  const { transcriptions, search, dateRange, includeDiscarded } = useTranscriptionStore.getState();
  if (search || dateRange !== "all") {
    void initializeTranscriptions().catch(() => {});
    return;
  }
  if (item.status === "discarded" && !includeDiscarded) {
    removeTranscription(item.id);
    return;
  }
  const next = transcriptions.map((existing) => (existing.id === item.id ? item : existing));
  useTranscriptionStore.setState({ transcriptions: next });
}

export function clearTranscriptions() {
  ++requestGeneration;
  useTranscriptionStore.setState({
    transcriptions: [],
    nextCursor: null,
    hasMore: false,
    loading: false,
    error: "",
    windowShifted: false,
  });
}

export function useTranscriptions() {
  return useTranscriptionStore((state) => state.transcriptions);
}

export function useShowDiscarded() {
  return useTranscriptionStore((state) => state.includeDiscarded);
}
