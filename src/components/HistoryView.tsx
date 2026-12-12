import { Fragment, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "./lib/utils";
import { useUiLocale } from "../hooks/useUiLocale";
import { Button } from "./ui/button";
import { Loader2, Sparkles, X, Mic, Trash2, Archive, RefreshCw, Search } from "./icons";
import TranscriptionItem from "./ui/TranscriptionItem";
import EmptyStateCard from "./ui/EmptyStateCard";
import type { TranscriptionItem as TranscriptionItemType } from "../types/electron";
import { formatHotkeyLabel, parseHotkeyList } from "../utils/hotkeys";
import { formatDateGroup } from "../utils/dateFormatting";
import { useUpcomingEvents } from "../hooks/useUpcomingEvents";
import UpcomingMeetings from "./UpcomingMeetings";
import { useSettingsStore } from "../stores/settingsStore";
import { effectiveLocalHistoryEnabled } from "../stores/policyRules";
import { usePolicyStore } from "../stores/policyStore";
import {
  useHistoryBrowser,
  setHistoryFilters,
  loadOlderTranscriptions,
  initializeTranscriptions,
} from "../stores/transcriptionStore";

const EMPTY_PREVIEW_WIDTHS = ["w-full", "w-4/5", "w-3/5"];

interface HistoryViewProps {
  history: TranscriptionItemType[];
  isLoading: boolean;
  hotkey: string;
  aiCTADismissed: boolean;
  setAiCTADismissed: (dismissed: boolean) => void;
  useCleanupModel: boolean;
  copyToClipboard: (text: string) => void;
  deleteTranscription: (id: number) => void;
  clearAllTranscriptions: () => void;
  onOpenSettings: (section?: string) => void;
  onOpenIntegrations: () => void;
  onShowAudioInFolder: (id: number) => void;
  onRetryTranscription: (id: number, options?: { isRecover?: boolean }) => Promise<void>;
  showDiscarded: boolean;
  onToggleDiscarded: () => void;
}

export default function HistoryView({
  history,
  isLoading,
  hotkey,
  aiCTADismissed,
  setAiCTADismissed,
  useCleanupModel,
  copyToClipboard,
  deleteTranscription,
  clearAllTranscriptions,
  onOpenSettings,
  onOpenIntegrations,
  onShowAudioInFolder,
  onRetryTranscription,
  showDiscarded,
  onToggleDiscarded,
}: HistoryViewProps) {
  const { t } = useTranslation();
  const locale = useUiLocale();
  const browser = useHistoryBrowser();
  const personalDataRetentionEnabled = useSettingsStore((s) => s.dataRetentionEnabled);
  const dataRetentionEnabled = usePolicyStore((policyState) =>
    effectiveLocalHistoryEnabled(policyState, personalDataRetentionEnabled)
  );
  const { events, isLoading: eventsLoading, isConnected } = useUpcomingEvents();

  const groupedHistory = useMemo(() => {
    if (history.length === 0) return [];

    const groups: { label: string; items: TranscriptionItemType[] }[] = [];
    let currentLabel: string | null = null;

    for (const item of history) {
      const label = formatDateGroup(item.timestamp, t, locale);

      if (label !== currentLabel) {
        groups.push({ label, items: [item] });
        currentLabel = label;
      } else {
        groups[groups.length - 1].items.push(item);
      }
    }

    return groups;
  }, [history, t, locale]);

  const filtered = Boolean(browser.search || browser.dateRange !== "all");
  const discardedToggle = (
    <button
      type="button"
      aria-pressed={showDiscarded}
      onClick={onToggleDiscarded}
      className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:bg-surface-3 aria-pressed:bg-surface-raised aria-pressed:text-foreground"
    >
      <Archive size={14} />
      <span>
        {showDiscarded
          ? t("controlPanel.history.discarded.hide")
          : t("controlPanel.history.discarded.show")}
      </span>
    </button>
  );

  return (
    <div className="ow-content ow-history">
      <div className="mx-auto max-w-5xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="ow-heading">{t("controlPanel.history.sectionTitle")}</h2>
          <div className="flex flex-wrap gap-1">
            {discardedToggle}
            {history.length > 0 && (
              <button
                type="button"
                onClick={clearAllTranscriptions}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10"
              >
                <Trash2 size={14} />
                {t("controlPanel.history.clearAll")}
              </button>
            )}
          </div>
        </div>
        <div
          className="ow-filters mb-4 flex flex-wrap gap-2 items-center"
          role="search"
          aria-label="History filters"
        >
          <label className="relative flex-1 min-w-0">
            <span className="sr-only">Search dictation text</span>
            <Search
              aria-hidden="true"
              size={16}
              className="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              dir="auto"
              type="search"
              value={browser.search}
              maxLength={500}
              placeholder="Search dictation text"
              className="ow-input w-full ps-9 pe-3"
              onChange={(event) =>
                void setHistoryFilters({ search: event.target.value }).catch(() => {})
              }
            />
          </label>
          <label className="min-w-0">
            <span className="sr-only">Date range</span>
            <select
              value={browser.dateRange}
              className="ow-input w-full px-3"
              onChange={(event) =>
                void setHistoryFilters({
                  dateRange: event.target.value as "all" | "today" | "week",
                }).catch(() => {})
              }
            >
              <option value="all">All dates</option>
              <option value="today">Today</option>
              <option value="week">Last 7 days</option>
            </select>
          </label>
          {filtered && (
            <button
              className="px-2 py-1 text-xs font-medium text-[color:var(--ow-accent)]"
              onClick={() =>
                void setHistoryFilters({ search: "", dateRange: "all" }).catch(() => {})
              }
            >
              Reset filters
            </button>
          )}
          <Button
            variant="outline"
            className="h-9 rounded-lg! text-xs!"
            disabled={browser.loading}
            onClick={() => void initializeTranscriptions().catch(() => {})}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {browser.windowShifted
              ? "Newest results"
              : t("common.refresh", { defaultValue: "Refresh" })}
          </Button>
        </div>
        {browser.error && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            {browser.error}
          </p>
        )}
        {browser.windowShifted && (
          <p role="status" className="mb-3 text-xs text-muted-foreground">
            Showing a window of up to 500 results. Load older pages to continue, or return to newest
            results.
          </p>
        )}
        {!useCleanupModel && !aiCTADismissed && (
          <div className="mb-3 relative rounded-lg border border-primary/20 bg-primary/5 dark:bg-primary/10 p-3">
            <button
              onClick={() => {
                localStorage.setItem("aiCTADismissed", "true");
                setAiCTADismissed(true);
              }}
              aria-label={t("common.close")}
              className="absolute top-2 end-2 p-1 rounded-sm text-muted-foreground hover:text-foreground hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            >
              <X size={14} />
            </button>
            <div className="flex items-start gap-3 pe-6">
              <div className="shrink-0 w-8 h-8 rounded-md bg-primary/10 dark:bg-primary/20 flex items-center justify-center">
                <Sparkles size={16} className="text-primary" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-foreground mb-0.5">
                  {t("controlPanel.aiCta.title")}
                </p>
                <p className="text-xs text-muted-foreground mb-2">
                  {t("controlPanel.aiCta.description")}
                </p>
                <Button
                  variant="default"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => onOpenSettings("intelligence")}
                >
                  {t("controlPanel.aiCta.enable")}
                </Button>
              </div>
            </div>
          </div>
        )}

        <div className="ow-history-body flex gap-6">
          <div className="min-w-0 flex-1">
            {!dataRetentionEnabled && (
              <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/5 dark:bg-amber-500/10 px-3.5 py-2.5 flex items-center gap-2.5">
                <span className="text-amber-600 dark:text-amber-400 shrink-0 text-sm">⊘</span>
                <p className="text-xs text-amber-700 dark:text-amber-300/90 leading-relaxed">
                  {t("controlPanel.history.dataRetentionDisabled")}
                </p>
              </div>
            )}
            {isLoading && history.length === 0 ? (
              <div className="rounded-2xl border border-border/70 bg-card/50 dark:border-white/10 dark:bg-surface-2/60">
                <div className="flex items-center justify-center gap-2 py-10">
                  <Loader2 size={14} className="animate-spin text-primary" />
                  <span className="text-sm text-muted-foreground">{t("controlPanel.loading")}</span>
                </div>
              </div>
            ) : history.length === 0 && filtered ? (
              <EmptyStateCard
                icon={Search}
                title="No matching transcriptions"
                description="Try different words or reset the date range."
              />
            ) : history.length === 0 ? (
              <>
                <EmptyStateCard
                  icon={Mic}
                  title={t("controlPanel.history.empty")}
                  description={
                    dataRetentionEnabled ? t("controlPanel.history.emptyDescription") : undefined
                  }
                >
                  {/* Ghost rows preview the list this card becomes. */}
                  <div aria-hidden="true" className="mb-1 w-56 max-w-full space-y-2">
                    {EMPTY_PREVIEW_WIDTHS.map((width) => (
                      <span
                        key={width}
                        className={cn(
                          "block h-2 rounded-full bg-foreground/6 dark:bg-white/8",
                          width
                        )}
                      />
                    ))}
                  </div>
                  <span className="inline-flex flex-wrap min-h-[30px] items-center gap-1.5 rounded-full bg-surface-3 px-3 text-xs font-medium text-foreground/70 dark:bg-surface-3">
                    {t("controlPanel.history.press")}
                    <span dir="ltr" className="inline-flex items-center gap-1">
                      {parseHotkeyList(hotkey).map((hk, index) => (
                        <Fragment key={hk}>
                          {index > 0 && <span className="text-foreground/45">/</span>}
                          <kbd className="rounded-md bg-background px-1.5 py-px font-sans text-[11px] font-medium text-foreground/80 shadow-sm dark:bg-surface-2">
                            {formatHotkeyLabel(hk)}
                          </kbd>
                        </Fragment>
                      ))}
                    </span>
                    {t("controlPanel.history.toStart")}
                  </span>
                </EmptyStateCard>
              </>
            ) : (
              <div className="group">
                {groupedHistory.map((group, index) => (
                  <div key={group.label} className={index > 0 ? "mt-6" : ""}>
                    <div className="sticky top-0 z-10 pt-1 pb-2 bg-background flex items-center gap-2">
                      <h3 className="text-[13px] font-semibold text-muted-foreground">
                        {group.label}
                      </h3>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {group.items.length}
                      </span>
                    </div>
                    <div className="relative z-0 overflow-clip rounded-2xl border border-border/70 bg-card/50 divide-y divide-border/60 dark:border-white/10 dark:bg-surface-2/60">
                      {group.items.map((item) => (
                        <TranscriptionItem
                          key={item.id}
                          item={item}
                          onCopy={copyToClipboard}
                          onDelete={deleteTranscription}
                          onShowAudioInFolder={onShowAudioInFolder}
                          onRetryTranscription={onRetryTranscription}
                          onOpenSettings={() => onOpenSettings("transcription")}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="ow-calendar min-w-0">
            <UpcomingMeetings
              events={events}
              isLoading={eventsLoading}
              isConnected={isConnected}
              onConnectCalendar={onOpenIntegrations}
            />
          </div>
        </div>
      </div>
      <div className="mt-4 flex justify-center">
        {browser.hasMore && (
          <Button
            variant="outline"
            disabled={browser.loading}
            onClick={() => void loadOlderTranscriptions().catch(() => {})}
          >
            {browser.loading ? "Loading older results…" : "Load older results"}
          </Button>
        )}
      </div>
    </div>
  );
}
