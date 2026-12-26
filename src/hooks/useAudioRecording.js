import { useState, useEffect, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import AudioManager from "../helpers/audioManager";
import logger from "../utils/logger";
import { playStartCue, playStopCue } from "../utils/dictationCues";
import { getSettings, useSettingsStore } from "../stores/settingsStore";
import { expandSnippets } from "../utils/snippets";
import { getRecordingErrorTitle, getRecordingErrorDescription } from "../utils/recordingErrors";
import { isAccessibilitySkipped } from "../utils/permissions";
import { needsSttConfigBeforeStart } from "../helpers/sttConfigPolicy";
import {
  isAgentAllowed,
  isScreenContextAllowed,
  isTranscriptionContextAllowed,
} from "../stores/policyRules";
import { isManagedTranscriptionActive } from "../services/managedTranscription";
import { usePolicyStore } from "../stores/policyStore";
import { getOnboardingDemoKind } from "../utils/onboardingDemo";
import {
  buildLiveTranscriptionPreview,
  shouldShowByokStreamingPreview,
} from "../utils/transcriptionPreview";
import { canStartDictation } from "../utils/dictationReadiness";
import {
  REARM_MAX_ATTEMPTS,
  REARM_RETRY_DELAY_MS,
  resolveRearmAction,
  shouldRecycleIdleCapture,
} from "../utils/alwaysListeningWatchdog";
import { waitForVisualFrames } from "../utils/visualFrame";
import { captureBudget, captureSafetyReason } from "../utils/captureSafety";
import { createPriorityReadbackQueue } from "../utils/priorityReadbackQueue";
import { createDesktopVoiceCapture } from "../helpers/desktopVoiceCapture";
import {
  resolveSpokenTranscriptCommand,
  shouldStopForSpokenPreviewCommand,
  trimSpokenCommandBody,
} from "../helpers/spokenCommands";
import { getProfilePiperOutputDevice, resolveProfileMicrophone } from "../helpers/audioProfiles";

import { resolveLifecycleInputKind } from "../helpers/dictationRouting";
import { createAssistantResponseDelivery } from "../helpers/assistantResponseDelivery";
import { recordCleanupFailure } from "../stores/cleanupFailureStore";

// Maps a failed selection-replacement code to its `selectionEditing.*` toast
// detail key; unlisted codes fall back to the generic "unavailable" message.
const SELECTION_EDIT_DETAIL_KEY_BY_CODE = {
  target_changed: "changed",
  selection_changed: "changed",
  session_expired: "expired",
  paste_failed: "pasteFailed",
};
const COMPANION_AUDIO_LEVEL_INTERVAL_MS = 80;

const HANDS_FREE_AUTO_STOP_POLL_MS = 150;
const HANDS_FREE_AUTO_STOP_MIN_RECORDING_MS = 1800;
const HANDS_FREE_AUTO_STOP_SILENCE_MS = 2400;
const HANDS_FREE_AUTO_STOP_SPEECH_RMS = 0.006;
const HANDS_FREE_AUTO_STOP_ACTIVE_RMS = 0.004;
const ALWAYS_LISTENING_RESTART_DELAY_MS = 900;
const READBACK_INTERRUPT_REARM_DELAY_MS = 150;

export const useAudioRecording = (toast, options = {}) => {
  const { t } = useTranslation();
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isAssistantVoice, setIsAssistantVoice] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [isHandsFreePaused, setIsHandsFreePaused] = useState(false);
  const [micCaptureStatus, setMicCaptureStatus] = useState("inactive");
  const [transcript, setTranscript] = useState("");
  const [partialTranscript, setPartialTranscript] = useState("");
  const audioManagerRef = useRef(null);
  const startLockRef = useRef(false);
  const stopRequestedDuringStartRef = useRef(false);
  const forceStoppedRef = useRef(false);

  const pushForceStoppedRef = useRef(false);

  const stopLockRef = useRef(false);
  const previewCommandTextRef = useRef("");
  const pendingSpokenCommandRef = useRef(null);
  const autoStopRequestedRef = useRef(false);
  const dictationSubmissionIdRef = useRef(null);
  const autoStopIntervalRef = useRef(null);
  const autoStopRecordingStartedAtRef = useRef(0);
  const autoStopSpeechStartedRef = useRef(false);
  const autoStopLastVoiceAtRef = useRef(0);
  const alwaysListeningRestartTimerRef = useRef(null);
  const alwaysListeningRestartGenerationRef = useRef(0);
  const alwaysListeningOutputInFlightRef = useRef(false);
  const handsFreePausedRef = useRef(false);
  const responseReadbackGenerationRef = useRef(0);
  const responseReadbackTokensRef = useRef({ response: {}, discord: {} });
  const responseReadbackWaitingRef = useRef(false);
  const responseReadbackQueueRef = useRef(null);
  const completionConversationRef = useRef(false);
  const ringingCallRef = useRef(null);
  const callCaptureIdRef = useRef(null);
  const activeCallIdRef = useRef(null);
  const automaticCaptureRef = useRef(false);
  const activeReadbackRef = useRef(null);
  const appServicesShuttingDownRef = useRef(false);
  const preparationGenerationRef = useRef(0);
  const wasRecordingRef = useRef(false);
  const wasMicUnavailableRef = useRef(false);
  const demoKindRef = useRef("dictation");
  const onDemoEventRef = useRef(options.onDemoEvent);
  const reportedLifecycleRef = useRef(null);
  const lastStartOptionsRef = useRef({
    voiceAgentRequested: false,
    translationRequested: false,
  });
  const {
    onToggle,
    onAssistantCommand,
    onOnboardingAssistantCommand,
    dismissDictationError,
    onDictationError,
    getAssistantSelectionContext,
    onShowTranscript,
    onDemoEvent,
    assistantOpenRef,
  } = options;

  useEffect(() => {
    onDemoEventRef.current = onDemoEvent;
  }, [onDemoEvent]);

  // Read through a ref so a re-render never tears down the AudioManager
  // (the mount effect below must not depend on this callback).
  const onAssistantCommandRef = useRef(onAssistantCommand);
  useEffect(() => {
    onAssistantCommandRef.current = onAssistantCommand;
  });
  const onOnboardingAssistantCommandRef = useRef(onOnboardingAssistantCommand);
  useEffect(() => {
    onOnboardingAssistantCommandRef.current = onOnboardingAssistantCommand;
  });
  const onShowTranscriptRef = useRef(onShowTranscript);
  useEffect(() => {
    onShowTranscriptRef.current = onShowTranscript;
  });
  const getAssistantSelectionContextRef = useRef(getAssistantSelectionContext);
  useEffect(() => {
    getAssistantSelectionContextRef.current = getAssistantSelectionContext;
  });

  const clearAlwaysListeningRestart = useCallback(() => {
    alwaysListeningRestartGenerationRef.current++;
    if (alwaysListeningRestartTimerRef.current) {
      clearTimeout(alwaysListeningRestartTimerRef.current);
      alwaysListeningRestartTimerRef.current = null;
    }
  }, []);

  const clearHandsFreeAutoStop = useCallback(() => {
    if (autoStopIntervalRef.current) {
      clearInterval(autoStopIntervalRef.current);
      autoStopIntervalRef.current = null;
    }
    autoStopRecordingStartedAtRef.current = 0;
    autoStopSpeechStartedRef.current = false;
    autoStopLastVoiceAtRef.current = 0;
  }, []);

  const speakFeedback = useCallback(
    async (message, settings = getSettings(), speechOptions = {}) => {
      if (
        appServicesShuttingDownRef.current ||
        !settings.handsFreeSpokenCommands ||
        !settings.spokenFeedbackEnabled ||
        !message
      ) {
        return;
      }
      const { onlyWhenIdle = false, ...playbackOptions } = speechOptions;
      if (onlyWhenIdle) {
        const state = audioManagerRef.current?.getState?.();
        if (
          state?.isRecording ||
          state?.isProcessing ||
          state?.isStreamingStartInProgress ||
          state?.isFinalizingStreaming ||
          startLockRef.current ||
          stopLockRef.current ||
          alwaysListeningOutputInFlightRef.current ||
          responseReadbackWaitingRef.current
        ) {
          return { success: false, skipped: true };
        }
      }
      try {
        return await window.electronAPI?.speakText?.(message, {
          interrupt: true,
          ...(!playbackOptions.backend && (!playbackOptions.queue || playbackOptions.announcement)
            ? { announcement: "feedback", readbackVoiceProvider: settings.readbackVoiceProvider }
            : {}),
          piperOutputDevice: getProfilePiperOutputDevice(settings.audioProfile),
          ...playbackOptions,
        });
      } catch (error) {
        logger.warn("Spoken feedback failed", { error: error?.message }, "clipboard");
        return { success: false, error: error?.message };
      }
    },
    []
  );

  useEffect(() => {
    let previousProfile = getSettings().audioProfile;
    let requestGeneration = 0;
    let disposed = false;
    const unsubscribe = useSettingsStore.subscribe((next) => {
      const profile = next.audioProfile;
      if (profile === previousProfile) return;
      previousProfile = profile;
      const generation = ++requestGeneration;
      if (profile === "custom") return;

      void (async () => {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (disposed || generation !== requestGeneration || getSettings().audioProfile !== profile)
          return;
        const microphone = resolveProfileMicrophone(devices, profile);
        if (!microphone) {
          useSettingsStore.getState().setAudioProfile("custom");
          await speakFeedback("That audio profile's microphone is unavailable.", getSettings(), {
            onlyWhenIdle: true,
          });
          return;
        }
        const store = useSettingsStore.getState();
        store.setSelectedMicDevice(microphone.deviceId, microphone.label);
        store.setMicrophoneSelectionMode("specific");
        await speakFeedback(
          profile === "away" ? "Away audio active." : "Home audio active.",
          getSettings(),
          { onlyWhenIdle: true }
        );
      })().catch((error) =>
        logger.warn("Audio profile switch failed", { error: error?.message }, "audio")
      );
    });
    return () => {
      disposed = true;
      requestGeneration++;
      unsubscribe();
    };
  }, [speakFeedback]);

  // Keep each cancelled attempt's disposition until its async work settles.
  // Soft pause and readback-off preserve unread replies; explicit interruption
  // still discards them. Separate tokens keep the Discord toggle independent.
  const invalidateResponseReadback = useCallback((status = "skipped", kind = null) => {
    const reading = activeReadbackRef.current;
    if (
      reading?.kind === "codex" &&
      reading.responseType === "question" &&
      reading.id &&
      (!kind || kind === "question")
    )
      window.electronAPI?.reportHandsFreeReadback?.(reading, status);
    for (const channel of kind ? [kind] : ["response", "discord", "question"]) {
      if (responseReadbackTokensRef.current[channel])
        responseReadbackTokensRef.current[channel].status = status;
      responseReadbackTokensRef.current[channel] = {};
    }
    if (!kind) {
      // Only a hard interruption/lifecycle teardown cancels the eventual rearm.
      // Turning spoken feedback off still needs to return to dictation.
      if (status === "skipped") responseReadbackGenerationRef.current += 1;
      responseReadbackWaitingRef.current = false;
    }
  }, []);

  const setHandsFreePaused = useCallback(
    (paused) => {
      handsFreePausedRef.current = paused;
      setIsHandsFreePaused(paused);
      if (paused) {
        invalidateResponseReadback("pending");
        clearHandsFreeAutoStop();
        clearAlwaysListeningRestart();
        void window.electronAPI?.stopDiscordContactReadback?.();
      } else {
        const settings = getSettings();
        if (
          settings.handsFreeSpokenCommands &&
          settings.spokenFeedbackEnabled &&
          settings.discordReadbackEnabled
        ) {
          void window.electronAPI?.startDiscordContactReadback?.();
        }
      }
    },
    [clearAlwaysListeningRestart, clearHandsFreeAutoStop, invalidateResponseReadback]
  );

  const syncDiscordContactReadback = useCallback(async (settings = getSettings()) => {
    const shouldWatch =
      settings.handsFreeSpokenCommands &&
      settings.spokenFeedbackEnabled &&
      settings.discordReadbackEnabled &&
      !handsFreePausedRef.current;
    const result = shouldWatch
      ? await window.electronAPI?.startDiscordContactReadback?.()
      : await window.electronAPI?.stopDiscordContactReadback?.();
    logger.debug(
      shouldWatch
        ? "Discord contact readback sync started"
        : "Discord contact readback sync stopped",
      { success: result?.success, error: result?.error },
      "clipboard"
    );
  }, []);

  useEffect(() => {
    const sync = (settings) => {
      void syncDiscordContactReadback(settings);
      void Promise.resolve(
        window.electronAPI?.setAutoFocusQuestions?.(
          settings.autoFocusQuestions !== false &&
            settings.questionReadbackEnabled !== false &&
            settings.handsFreeSpokenCommands &&
            settings.spokenFeedbackEnabled
        )
      ).catch((error) =>
        logger.warn("Could not sync automatic question focus", { error: error?.message })
      );
    };
    sync(getSettings());
    const unsubscribe = useSettingsStore.subscribe((next, previous) => {
      const disabledAll =
        (previous.handsFreeSpokenCommands && !next.handsFreeSpokenCommands) ||
        (previous.spokenFeedbackEnabled && !next.spokenFeedbackEnabled);
      const disabledResponse = previous.responseReadbackEnabled && !next.responseReadbackEnabled;
      const disabledDiscord = previous.discordReadbackEnabled && !next.discordReadbackEnabled;
      const disabledQuestions =
        previous.questionReadbackEnabled !== false && next.questionReadbackEnabled === false;
      if (disabledAll) invalidateResponseReadback("pending");
      else {
        if (disabledResponse) invalidateResponseReadback("pending", "response");
        if (disabledDiscord) invalidateResponseReadback("pending", "discord");
        if (disabledQuestions) invalidateResponseReadback("pending", "question");
      }
      const active = activeReadbackRef.current;
      if (
        active &&
        (disabledAll ||
          (active.responseType === "question" && active.kind === "codex"
            ? disabledQuestions
            : active.kind === "discord"
              ? disabledDiscord
              : disabledResponse))
      ) {
        void window.electronAPI
          ?.stopSpeech?.()
          .catch((error) =>
            logger.warn("Could not cancel disabled readback", { error: error?.message })
          );
      }
      if (
        next.handsFreeSpokenCommands !== previous.handsFreeSpokenCommands ||
        next.spokenFeedbackEnabled !== previous.spokenFeedbackEnabled ||
        next.discordReadbackEnabled !== previous.discordReadbackEnabled ||
        next.questionReadbackEnabled !== previous.questionReadbackEnabled ||
        next.autoFocusQuestions !== previous.autoFocusQuestions
      ) {
        sync(next);
      }
    });
    return () => {
      unsubscribe();
      void window.electronAPI?.stopDiscordContactReadback?.();
    };
  }, [invalidateResponseReadback, syncDiscordContactReadback]);

  const setResponseReadbackActive = useCallback(
    async (enabled, settings = getSettings(), channel) => {
      const store = useSettingsStore.getState();
      const scope = channel || "agent";
      if (scope === "all" || scope === "agent") {
        store.setResponseReadbackEnabled?.(enabled);
      }
      if (scope === "all" || scope === "discord") {
        store.setDiscordReadbackEnabled?.(enabled);
      }
      if (scope === "all") store.setQuestionReadbackEnabled?.(enabled);

      logger.info(
        enabled
          ? "Response readback enabled by voice command"
          : "Response readback disabled by voice command",
        { channel: channel || "agent" },
        "clipboard"
      );

      if (enabled) {
        const message = !channel
          ? "Readback on."
          : channel === "discord"
            ? "Discord readback on."
            : channel === "all"
              ? "All readback on."
              : "Agent readback on.";
        await speakFeedback(message, {
          ...settings,
          ...(scope === "agent" || scope === "all" ? { responseReadbackEnabled: true } : {}),
          ...(scope === "discord" || scope === "all" ? { discordReadbackEnabled: true } : {}),
        });
      }
    },
    [speakFeedback]
  );

  const handleSpokenTranscriptCommand = useCallback(
    async (text, settings, rawText = text) => {
      if (!settings.handsFreeSpokenCommands) return { text };

      // Cleanup may rewrite a target ("tod code" -> "to code"). Only raw
      // recognition may select a command; cleanup can improve its message body.
      const detectedCommand = resolveSpokenTranscriptCommand(rawText, settings);
      const cleanedCommand =
        text === rawText ? detectedCommand : resolveSpokenTranscriptCommand(text, settings);
      const sameCommand =
        detectedCommand?.type === cleanedCommand?.type &&
        detectedCommand?.commandText === cleanedCommand?.commandText;
      const pendingCommand = pendingSpokenCommandRef.current;
      pendingSpokenCommandRef.current = null;
      // Only the capture-bound raw final may authorize desktop actions.
      if (detectedCommand?.type === "desktop" || pendingCommand?.type === "desktop") {
        return { discard: true };
      }
      const command =
        (detectedCommand && {
          ...detectedCommand,
          body: sameCommand ? cleanedCommand.body : detectedCommand.body,
        }) ||
        (pendingCommand
          ? {
              ...pendingCommand,
              body: trimSpokenCommandBody(text),
            }
          : null);

      if (command?.type === "questionControl") {
        const { enabled, focusOnly } = command;
        const store = useSettingsStore.getState();
        if (focusOnly) store.setAutoFocusQuestions(enabled);
        else store.setQuestionReadbackEnabled(enabled);
        await speakFeedback(
          focusOnly
            ? `Automatic question focus ${enabled ? "on" : "off"}.`
            : `Question readback ${enabled ? "on" : "off"}.`,
          settings
        );
        return { discard: true };
      }
      if (command?.type === "notificationMode") {
        const notificationMode = command.mode;
        try {
          const status = await window.electronAPI.setCompletionMode(notificationMode);
          if (status?.settings?.mode !== notificationMode) throw new Error("Mode not confirmed");
          await speakFeedback(
            notificationMode === "message"
              ? "Busy mode. Results and questions will go to Discord."
              : notificationMode === "call"
                ? "Completion calls enabled."
                : "Completion notifications off.",
            settings
          );
        } catch {
          await speakFeedback(
            "Completion notifications need setup. Check your approved contact.",
            settings
          );
        }
        return { discard: true };
      }

      const mission = detectedCommand?.mission;
      if (mission) {
        if (handsFreePausedRef.current) return { discard: true, paused: true };
        try {
          if (mission.type === "navigate") {
            if (!settings.responseReadbackEnabled || !settings.spokenFeedbackEnabled)
              throw new Error("Readback is disabled");
            await window.electronAPI.handsFreeAction(mission);
          } else if (!(await window.electronAPI.missionCommand(mission))) {
            throw new Error("Open the control panel first");
          }
        } catch {
          await speakFeedback(mission.type === "navigate"
            ? "No eligible agent reply. Check agent readback in Hands Free."
            : "Open the control panel and try again.", settings, { backend: "piper-only" });
        }
        return { discard: true };
      }
      if (command?.type === "incompleteCommand") {
        await speakFeedback(
          "I only heard part of that command. Please say the full command again.",
          settings
        );
        return { discard: true };
      }

      // The words after `Clanker` were a control phrase the recognizer garbled,
      // not a person. Nothing is pasted or sent; say so and let the user retry.
      if (command?.type === "unrecognizedCommand") {
        logger.info(
          "Hands-free command not recognized",
          { prefixed: command.prefixed },
          "clipboard"
        );
        await speakFeedback(
          command.suggestion
            ? "Did you mean Clanker " + command.suggestion + "? Please say it again."
            : "I didn't catch that command. Please say the full command again.",
          settings
        );
        return { discard: true };
      }

      if (command?.type === "stopReadback" || command?.type === "startReadback") {
        await setResponseReadbackActive(
          command.type === "startReadback",
          settings,
          command.channel
        );
        return { discard: true };
      }

      if (command?.type === "pause" || command?.type === "unpause") {
        const wasPaused = handsFreePausedRef.current;
        const paused = command.type === "pause";
        setHandsFreePaused(paused);
        logger.info(
          paused ? "Hands-free dictation paused" : "Hands-free dictation resumed",
          { wasPaused },
          "clipboard"
        );
        await speakFeedback(paused ? "Paused." : "Listening resumed.", settings);
        return { discard: true, paused };
      }

      if (command?.type === "channelStatus") {
        const status = await window.electronAPI?.getChannelStatus?.().catch(() => null);
        const message = status?.spoken || "I couldn't tell which channel you're in.";
        logger.info("Hands-free channel status spoken", status || {}, "clipboard");
        await speakFeedback(message, settings);
        return { discard: true };
      }

      if (command?.type === "audioProfile") {
        useSettingsStore.getState().setAudioProfile(command.profile);
        logger.info("Hands-free audio profile requested", { profile: command.profile }, "audio");
        return { discard: true };
      }

      if (command?.type === "finish") {
        logger.info(
          "Hands-free explicit send command handled",
          { hasBody: !!command.body },
          "clipboard"
        );
        if (!command.body) {
          await speakFeedback("Nothing to send.", settings);
          return { discard: true };
        }
        return { text: command.body, autoSubmitCommand: true };
      }

      if (handsFreePausedRef.current) {
        logger.info(
          "Hands-free dictation paused; transcript discarded",
          { textLength: String(text || "").length },
          "clipboard"
        );
        return { discard: true, paused: true };
      }

      if (!command) return { text };

      if (command.type === "spotify") {
        let message;
        try {
          message = await window.electronAPI.spotifyCommand(command.action);
        } catch {
          message = "Spotify control is unavailable. Check the Windows Spotify helper.";
        }
        await speakFeedback(message, settings, { backend: "piper-only" });
        return { discard: true };
      }

      if (detectedCommand?.type === "visualizerCommands") {
        const shown = await window.electronAPI?.setVisualizerCommands?.({
          show: detectedCommand.show,
          feedback: !!settings.spokenFeedbackEnabled,
          readback: !!settings.responseReadbackEnabled,
          discord: !!settings.discordReadbackEnabled,
          questions: !!settings.questionReadbackEnabled,
          focus: !!settings.autoFocusQuestions,
        }).catch(() => false);
        if (!shown) await speakFeedback("I couldn't update the visualizer commands.", settings);
        return { discard: true };
      }

      if (command.type === "openWorkspaceDashboard") {
        const label = {
          tasks: "Tasks",
          brain: "Memory",
          orchestrator: "Orchestrator",
          "skills-video": "video skills",
          "skills-modeling": "Blender skills",
          "skills-engineering": "coding skills",
        }[command.id];
        const requested = await window.electronAPI?.openVscodeWorkspaceDashboard?.(command.id)
          .catch(() => false);
        await speakFeedback(
          requested ? `Opening ${label} in VS Code.` : `I couldn't open ${label} in VS Code.`,
          settings
        );
        return { discard: true };
      }

      if (command.type === "answerQuestion") {
        const result = await window.electronAPI?.pasteText?.("Clanker answer question", {
          spokenCommandOnly: true,
        });
        await speakFeedback(
          result?.message || "I couldn't select a Codex question answer field.",
          settings
        );
        return { discard: true };
      }

      if (command.type === "autoSubmit") {
        const result = await window.electronAPI?.pasteText?.("Clanker " + command.commandText, {
          spokenCommandOnly: true,
        });
        logger.info(
          "Hands-free spoken target command handled",
          { prefixed: command.prefixed, hasBody: !!command.body, result },
          "clipboard"
        );
        if (result?.contactSelected) {
          void syncDiscordContactReadback(settings);
        } else if (result?.autoSubmitCommand) {
          void window.electronAPI?.stopDiscordContactReadback?.();
        }
        if (result?.message) {
          await speakFeedback(result.message, settings);
        }
        // e.g. a Discord contact that isn't on the allow list - the main
        // process already refused to touch the target or open anything, so
        // the dictated body must be discarded here too, not pasted into
        // whatever window happens to have focus.
        if (result?.blocked || result?.success !== true) return { discard: true };
        // A generic `Clanker switch to dax` selects a contact only. The short
        // `Clanker dax <message>` and legacy `Clanker message dax <message>`
        // forms are the explicit, approved-contact send paths.
        if (result?.contactSelected && !command.contactMessage) return { discard: true };
        if (!command.body) return { discard: true };
        return { text: command.body, autoSubmitCommand: true };
      }

      return { text };
    },
    [setHandsFreePaused, setResponseReadbackActive, speakFeedback, syncDiscordContactReadback]
  );

  // Reads only refs and the global electronAPI bridge, so a single stable
  // instance is safe to share between the mount effect (recording/processing
  // transitions) and performStartRecording (the toggle path's own "preparing"
  // report).
  const reportLifecycle = useCallback((state, inputKindOverride) => {
    const inputKind =
      inputKindOverride ??
      resolveLifecycleInputKind({
        voiceAgentRequested: audioManagerRef.current?.voiceAgentRequested,
        translationRequested: audioManagerRef.current?.translationRequested,
      });
    const signature = `${state}:${inputKind}`;
    if (reportedLifecycleRef.current === signature) return;
    reportedLifecycleRef.current = signature;
    window.electronAPI?.dictationLifecycleStateChanged?.(state, inputKind);
  }, []);

  const performStartRecording = useCallback(
    async ({
      voiceAgentRequested = false,
      translationRequested = false,
      automatic = false,
    } = {}) => {
      if (
        appServicesShuttingDownRef.current ||
        startLockRef.current ||
        (automatic && (handsFreePausedRef.current || ringingCallRef.current))
      ) {
        return false;
      }
      lastStartOptionsRef.current = { voiceAgentRequested, translationRequested };
      const startAttempt = {};
      startLockRef.current = startAttempt;
      const manager = audioManagerRef.current;
      const preparationGeneration = ++preparationGenerationRef.current;
      const ownsStart = () =>
        preparationGeneration === preparationGenerationRef.current &&
        audioManagerRef.current === manager &&
        !appServicesShuttingDownRef.current &&
        (!automatic || !handsFreePausedRef.current);
      stopRequestedDuringStartRef.current = false;
      previewCommandTextRef.current = "";
      pendingSpokenCommandRef.current = null;
      autoStopRequestedRef.current = false;
      dictationSubmissionIdRef.current =
        typeof crypto?.randomUUID === "function"
          ? crypto.randomUUID()
          : `dictation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      clearHandsFreeAutoStop();
      clearAlwaysListeningRestart();

      pushForceStoppedRef.current = false;

      let recordingStarted = false;
      try {
        if (!manager) return false;
        const canResume = await (manager.resumeAfterCaptureSafety?.() ?? true);
        if (!ownsStart() || !canResume) return false;
        const policyState = usePolicyStore.getState();
        if (
          (!isManagedTranscriptionActive() &&
            !isTranscriptionContextAllowed(policyState, getSettings(), "dictation")) ||
          (voiceAgentRequested && !isAgentAllowed(policyState))
        ) {
          toast({ title: t("common.managedByOrg"), variant: "default" });
          return false;
        }

        if (!canStartDictation(audioManagerRef.current.getState())) return false;
        manager.desktopVoiceCapture?.begin(dictationSubmissionIdRef.current);
        automaticCaptureRef.current = automatic;
        callCaptureIdRef.current = automatic ? activeCallIdRef.current : null;

        forceStoppedRef.current = false;

        const assistantSelectionContext = voiceAgentRequested
          ? (getAssistantSelectionContextRef.current?.() ?? null)
          : null;

        setIsStopping(false);
        setIsPreparing(true);
        // Preserve the requested identity while Windows is still opening the
        // microphone; AudioManager confirms the same value once recording.
        setIsAssistantVoice(voiceAgentRequested);
        await waitForVisualFrames();
        if (!ownsStart()) return false;

        // Start acquisition only after the compact thinking frame has reached
        // the compositor. startRecording() joins this prepared capture, so the
        // device still opens exactly once.
        void audioManagerRef.current.prepareMicCapture?.();

        // The floating dictation panel is non-focusable, so the foreground app is
        // still the user's actual editing target here. Refresh it for recordings
        // started from the panel itself as well as from global hotkeys; otherwise
        // paste can reactivate a stale target from the preceding dictation.
        try {
          await window.electronAPI.captureDictationTarget?.();
        } catch (error) {
          logger.warn("Failed to refresh dictation target", { error: error?.message });
        }
        if (!ownsStart()) return false;

        demoKindRef.current = getOnboardingDemoKind(voiceAgentRequested);
        audioManagerRef.current.setVoiceAgentRequested(voiceAgentRequested);
        audioManagerRef.current.setAssistantSelectionContext(assistantSelectionContext);
        audioManagerRef.current.setTranslationRequested(translationRequested);
        // Covers the toggle path with freshly-set flags; the signature dedup
        // makes this a no-op when the prepare handler already reported the
        // same kind ahead of the flags being set.
        reportLifecycle("preparing");
        if (voiceAgentRequested) {
          logger.info(
            "Voice agent recording start",
            { screenContextEnabled: !!getSettings().voiceAgentScreenContext },
            "reasoning"
          );
        }
        // getSettings() already reflects a managed policy that forces the
        // setting off; the predicate additionally fails closed while the
        // policy is still loading or errored.
        if (
          voiceAgentRequested &&
          getSettings().voiceAgentScreenContext &&
          isScreenContextAllowed(policyState)
        ) {
          audioManagerRef.current.beginScreenContextCapture();
        }

        // The selection to edit is whatever was highlighted at press time, so
        // read it now: it resolves while the user speaks instead of adding a
        // round trip after transcription.
        if (voiceAgentRequested && !assistantSelectionContext) {
          audioManagerRef.current.beginSelectionCapture();
        }

        // Retry STT config fetch if it wasn't loaded on mount (e.g. auth wasn't ready).
        // Await it only when it can change the start decision (signed-in
        // OpenWhispr-cloud streaming); for local STT or a signed-out session the
        // fetch stalls on auth resolution and would delay the mic open (#1673).
        if (!audioManagerRef.current.sttConfig) {
          const managerAtFetchStart = audioManagerRef.current;
          const configFetch = (async () => {
            const config = await window.electronAPI.getSttConfig?.();
            if (config?.success && audioManagerRef.current === managerAtFetchStart) {
              managerAtFetchStart.setSttConfig(config);
            }
          })().catch((error) => {
            logger.warn("STT config fetch failed", { error: error?.message });
          });
          if (needsSttConfigBeforeStart(getSettings())) {
            await configFetch;
          }
        }
        if (!ownsStart()) return false;

        const didStart = manager.shouldUseStreaming()
          ? await manager.startStreamingRecording()
          : await manager.startRecording();
        if (!ownsStart()) return false;
        recordingStarted = didStart;
        if (didStart) dismissDictationError?.();

        // A stop that landed while the start was still awaiting the mic open was
        // dropped (isRecording was still false), leaving a runaway recording
        // until the next hotkey press. Honor it now that we started.
        if (didStart && stopRequestedDuringStartRef.current) {
          window.electronAPI?.unregisterCancelHotkey?.();
          // Cue semantics mirror performStopRecording: unconditional for
          // streaming, gated on the stop landing for batch.
          if (audioManagerRef.current.getState().isStreaming) {
            void playStopCue();
            await audioManagerRef.current.stopStreamingRecording();
          } else if (audioManagerRef.current.stopRecording()) {
            void playStopCue();
          }
          return didStart;
        }

        // A quick tap can end the recording inside the start call itself (deferred
        // streaming stop) - don't pause media for a recording that already ended. See #1060.
        if (didStart && audioManagerRef.current.getState().isRecording) {
          // Always-listening re-arms the mic on its own every few seconds to
          // minutes; pausing media there kept stopping playback the user never
          // dictated over. Only a start the user asked for pauses media.
          if (!automatic && getSettings().pauseMediaOnDictation) {
            window.electronAPI?.pauseMediaPlayback?.();
          }
          window.electronAPI?.registerCancelHotkey?.("Escape");
          void playStartCue();
        }

        return didStart;
      } finally {
        // An old effect/start may settle after a replacement manager has begun
        // preparing. Only the attempt that owns this lock may reset its UI.
        if (startLockRef.current === startAttempt) {
          startLockRef.current = false;
          // A stop that landed mid-start set isStopping expecting the started
          // recording's state change to clear it; if the recording never began,
          // no state change will ever arrive.
          if (stopRequestedDuringStartRef.current && !recordingStarted) setIsStopping(false);
          stopRequestedDuringStartRef.current = false;
          if (!recordingStarted) {
            manager?.desktopVoiceCapture?.cancel();
            setIsPreparing(false);
            setIsAssistantVoice(false);
            // Covers every exit above that never started a recording — the
            // policy-block early return, the mic-open failure, a stale
            // preparation generation, etc. Without this, a failed start leaves
            // the main process (and the companion pill) stuck reporting
            // "preparing" forever, since startRecording's failure path only
            // fires onError, never the onStateChange that normally reports
            // "idle". The signature dedup makes this a no-op when
            // onStateChange already reported it first.
            if (reportedLifecycleRef.current?.startsWith("preparing:")) reportLifecycle("idle");
          }
        }
      }
    },
    [
      t,
      toast,
      dismissDictationError,
      clearHandsFreeAutoStop,
      clearAlwaysListeningRestart,
      reportLifecycle,
    ]
  );

  const performStopRecording = useCallback(async () => {
    clearHandsFreeAutoStop();
    clearAlwaysListeningRestart();
    if (startLockRef.current) {
      stopRequestedDuringStartRef.current = true;
      setIsPreparing(false);
      setIsStopping(true);
      return true;
    }
    if (stopLockRef.current) return false;
    stopLockRef.current = true;
    try {
      if (!audioManagerRef.current) return false;

      const currentState = audioManagerRef.current.getState();
      if (!currentState.isRecording && !currentState.isStreamingStartInProgress) return false;

      window.electronAPI?.unregisterCancelHotkey?.();
      setIsPreparing(false);
      setIsStopping(true);
      // Contract to the stable thinking state before MediaRecorder/streaming
      // finalization can occupy the renderer on slower Windows machines.
      await waitForVisualFrames();

      if (currentState.isStreaming || currentState.isStreamingStartInProgress) {
        void playStopCue();
        return await audioManagerRef.current.stopStreamingRecording();
      }

      const didStop = audioManagerRef.current.stopRecording();

      if (didStop) {
        void playStopCue();
      }

      return didStop;
    } finally {
      stopLockRef.current = false;
      setIsStopping(false);
    }
  }, [clearHandsFreeAutoStop, clearAlwaysListeningRestart]);

  const scheduleAlwaysListeningRestart = useCallback(
    (reason = "idle", attempt = 0) => {
      clearAlwaysListeningRestart();
      if (
        appServicesShuttingDownRef.current ||
        handsFreePausedRef.current ||
        ringingCallRef.current
      )
        return;
      const settings = getSettings();
      if (!settings.alwaysListeningDictation || !settings.handsFreeSpokenCommands) return;

      const delayMs =
        ["readback-interrupted", "completion-reply", "desktop-complete"].includes(reason) &&
        attempt === 0
          ? READBACK_INTERRUPT_REARM_DELAY_MS
          : attempt === 0
            ? ALWAYS_LISTENING_RESTART_DELAY_MS
            : REARM_RETRY_DELAY_MS;
      alwaysListeningRestartTimerRef.current = setTimeout(async () => {
        alwaysListeningRestartTimerRef.current = null;
        if (appServicesShuttingDownRef.current || handsFreePausedRef.current) return;
        const latestSettings = getSettings();
        if (!latestSettings.alwaysListeningDictation || !latestSettings.handsFreeSpokenCommands)
          return;
        if (
          alwaysListeningOutputInFlightRef.current ||
          responseReadbackWaitingRef.current ||
          startLockRef.current ||
          stopLockRef.current
        ) {
          // Waiting for the current audio turn is not a failed restart.
          scheduleAlwaysListeningRestart(reason, attempt);
          return;
        }

        const state = audioManagerRef.current?.getState?.();
        if (state?.isCaptureSafetyPaused) return;
        const decision = resolveRearmAction(state, attempt);
        if (decision.action === "retry") {
          // A stop still settling or a transcription still in flight is
          // transient. This used to return outright, which ended
          // always-listening for the session and forced a manual restart.
          scheduleAlwaysListeningRestart(reason, attempt + 1);
          return;
        }
        if (decision.action === "give-up") {
          logger.warn(
            "Always-listening re-arm abandoned after repeated un-startable states",
            { reason, attempt },
            "clipboard"
          );
          return;
        }

        logger.info("Always-listening re-arming dictation", { reason, attempt }, "clipboard");
        // startRecording can return false (policy/device still initializing) or
        // reject without emitting a state change. Neither may strand auto-start.
        // Its synchronous preamble clears our timer; capture the generation after
        // that so a later manual cancel/reload still invalidates this retry.
        let generation;
        let started = false;
        try {
          const starting = performStartRecording({ automatic: true });
          generation = alwaysListeningRestartGenerationRef.current;
          started = await starting;
        } catch (error) {
          logger.warn(
            "Always-listening start failed",
            { reason, attempt, error: error?.message },
            "clipboard"
          );
        }
        if (started || generation !== alwaysListeningRestartGenerationRef.current) return;
        if (attempt < REARM_MAX_ATTEMPTS) {
          scheduleAlwaysListeningRestart(reason, attempt + 1);
        } else {
          logger.warn(
            "Always-listening start retry limit reached",
            { reason, attempt },
            "clipboard"
          );
        }
      }, delayMs);
    },
    [clearAlwaysListeningRestart, performStartRecording]
  );
  // Wait for real dictation/cleanup to finish. Pending replies do not expire
  // just because an utterance takes longer than thirty seconds; an explicit
  // interrupt, pause, settings change, or shutdown can still cancel the wait.
  const speakTargetResponseText = useCallback(
    async (text, kind, generation, entry, cancellation, attempt) => {
      while (true) {
        if (cancellation.status) return cancellation.status;
        if (attempt.preempted) return "deferred";
        if (
          entry?.completionSpeechId &&
          !(await window.electronAPI?.canSpeakCompletion?.(entry.completionSpeechId, false))
        )
          return "skipped";
        if (entry?.id && !(await window.electronAPI?.canReadHandsFreeMessage?.(entry)))
          return "skipped";
        const settings = getSettings();
        if (entry?.awayReadback && settings.audioProfile !== "away") return "pending";
        if (
          appServicesShuttingDownRef.current ||
          handsFreePausedRef.current ||
          generation !== responseReadbackGenerationRef.current ||
          !settings.handsFreeSpokenCommands ||
          !settings.spokenFeedbackEnabled ||
          !(
            kind === "completion" ||
            kind === "startup" ||
            (kind === "codex" && entry?.responseType === "question"
              ? settings.questionReadbackEnabled !== false
              : kind === "discord"
                ? settings.discordReadbackEnabled
                : settings.responseReadbackEnabled)
          )
        ) {
          return generation !== responseReadbackGenerationRef.current ? "skipped" : "pending";
        }
        let state = audioManagerRef.current?.getState?.();
        if (!state) return "pending";
        // Recheck after startup settles too. A one-time check would leave
        // passive listening holding a reply that arrived during mic startup.
        const level = audioManagerRef.current?.getRecordingAudioLevel?.();
        if (
          settings.alwaysListeningDictation &&
          (kind !== "completion" || automaticCaptureRef.current) &&
          autoStopIntervalRef.current &&
          !autoStopSpeechStartedRef.current &&
          !previewCommandTextRef.current &&
          !lastStartOptionsRef.current.voiceAgentRequested &&
          !lastStartOptionsRef.current.translationRequested &&
          Number.isFinite(level) &&
          level >= 0 &&
          level < HANDS_FREE_AUTO_STOP_SPEECH_RMS &&
          state.isRecording &&
          !state.isProcessing &&
          !state.isStreamingStartInProgress &&
          !state.isFinalizingStreaming &&
          !startLockRef.current &&
          !stopLockRef.current
        ) {
          // isRecording alone does not prove the mic has heard no speech.
          // Use the matching cancellation path only for proven-silent capture.
          if (state.isStreaming) {
            await audioManagerRef.current?.cancelStreamingRecording?.();
            // Check cancellation/settings again after the asynchronous stop.
            await new Promise((resolve) => setTimeout(resolve, 250));
            continue;
          }
          audioManagerRef.current?.cancelRecording?.();
          state = audioManagerRef.current?.getState?.();
          if (!state) return "pending";
        }
        if (
          !state.isRecording &&
          !state.isProcessing &&
          !state.isStreaming &&
          !state.isStreamingStartInProgress &&
          !state.isFinalizingStreaming &&
          !alwaysListeningOutputInFlightRef.current &&
          !startLockRef.current &&
          !stopLockRef.current
        ) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }

      if (cancellation.status) return cancellation.status;
      if (attempt.preempted) return "deferred";

      clearAlwaysListeningRestart();
      alwaysListeningOutputInFlightRef.current = true;
      activeReadbackRef.current = { ...entry, kind };
      if (entry?.id) window.electronAPI?.reportHandsFreeReadback?.(entry, "reading");
      try {
        // Waiting for the mic only needs the active lease. Once output owns the
        // audio turn, verify the live call immediately before starting playback.
        if (
          entry?.completionSpeechId &&
          !(await window.electronAPI?.canSpeakCompletion?.(entry.completionSpeechId))
        )
          return "skipped";
        if (cancellation.status) return cancellation.status;
        if (attempt.preempted) return "deferred";
        let questionFocusPrepared = false;
        if (
          kind === "codex" &&
          entry?.responseType === "question" &&
          entry.id &&
          entry.attempt === 1 &&
          !entry.recovered &&
          !entry.remoteDelivery &&
          !entry.speakerRole &&
          getSettings().autoFocusQuestions !== false
        ) {
          try {
            const prepared = await window.electronAPI?.prepareReadbackQuestion?.(entry.id);
            questionFocusPrepared = prepared?.success === true;
          } catch (error) {
            logger.warn(
              "Automatic question focus preparation unavailable",
              { error: error?.message },
              "clipboard"
            );
          }
        }
        if (
          (entry?.awayReadback || (kind === "codex" && entry?.responseType === "question")) &&
          !(await window.electronAPI?.canReadHandsFreeMessage?.(entry))
        )
          return "skipped";
        const startupGreeting =
          kind === "startup"
            ? await window.electronAPI?.resolveStartupGreeting?.(entry?.ideasOnly === true)
            : null;
        if (cancellation.status) return cancellation.status;
        if (attempt.preempted) return "deferred";
        if (generation !== responseReadbackGenerationRef.current) return "skipped";
        if (kind === "startup") {
          const settings = getSettings();
          if (
            !startupGreeting?.text ||
            appServicesShuttingDownRef.current ||
            handsFreePausedRef.current ||
            !settings.handsFreeSpokenCommands ||
            !settings.spokenFeedbackEnabled
          )
            return "skipped";
        }
        // Manual capture can start while the live call check is pending.
        const playbackState = audioManagerRef.current?.getState?.();
        if (
          !playbackState ||
          playbackState.isRecording ||
          playbackState.isProcessing ||
          playbackState.isStreaming ||
          playbackState.isStreamingStartInProgress ||
          playbackState.isFinalizingStreaming ||
          startLockRef.current ||
          stopLockRef.current
        )
          return "skipped";
        const result = await speakFeedback(startupGreeting?.text || text, getSettings(), {
          queue: kind !== "completion",
          interrupt: kind === "completion",
          readbackVoiceProvider: getSettings().readbackVoiceProvider,
          ...(kind === "startup"
            ? { speakerKind: startupGreeting.speakerKind, announcement: "startup" }
            : kind === "completion" || kind === "mission"
              ? { backend: "piper-only" }
              : { speakerKind: kind }),
          ...(entry?.speakerRole === "helper"
            ? {
                speakerRole: "helper",
                helperSessionId: entry.helperSessionId,
                speakerName: entry.speakerName,
              }
            : {}),
        });
        if (cancellation.status) return cancellation.status;
        if (attempt.preempted) return "deferred";
        if (generation !== responseReadbackGenerationRef.current || result?.skipped)
          return "skipped";
        if (
          kind === "codex" &&
          entry?.responseType === "question" &&
          entry.id &&
          entry.attempt === 1 &&
          !entry.recovered &&
          !entry.remoteDelivery &&
          !entry.speakerRole &&
          result?.success === true
        ) {
          const canFocus = () => {
            const latest = getSettings();
            return (
              !cancellation.status &&
              !attempt.preempted &&
              generation === responseReadbackGenerationRef.current &&
              !appServicesShuttingDownRef.current &&
              !handsFreePausedRef.current &&
              latest.handsFreeSpokenCommands &&
              latest.spokenFeedbackEnabled &&
              latest.questionReadbackEnabled !== false &&
              latest.autoFocusQuestions !== false
            );
          };
          if (
            canFocus() &&
            (await window.electronAPI?.canReadHandsFreeMessage?.(entry)) &&
            canFocus()
          ) {
            let focused = false;
            if (questionFocusPrepared) {
              try {
                const focus = await window.electronAPI?.focusReadbackQuestion?.(entry.id);
                focused = focus?.success === true;
                if (!focused)
                  logger.warn(
                    "Automatic question focus held",
                    { reason: focus?.error },
                    "clipboard"
                  );
              } catch (error) {
                logger.warn(
                  "Automatic question focus unavailable",
                  { error: error?.message },
                  "clipboard"
                );
              }
            }
            if (
              !focused &&
              canFocus() &&
              (await window.electronAPI?.canReadHandsFreeMessage?.(entry)) &&
              canFocus()
            ) {
              try {
                await speakFeedback(
                  "I couldn't select the question's answer box. Please open the question panel.",
                  getSettings(),
                  { queue: true, interrupt: false, announcement: "question-notice" }
                );
              } catch (error) {
                logger.warn(
                  "Question focus notice unavailable",
                  { error: error?.message },
                  "clipboard"
                );
              }
            }
          }
        }
        if (cancellation.status) return cancellation.status;
        if (attempt.preempted) return "deferred";
        if (generation !== responseReadbackGenerationRef.current) return "skipped";
        return result?.success === true ? "read" : "error";
      } finally {
        activeReadbackRef.current = null;
        alwaysListeningOutputInFlightRef.current = false;
      }
    },
    [clearAlwaysListeningRestart, speakFeedback]
  );

  // Ordinary replies remain FIFO. A verified call conversation takes priority
  // and holds those replies until availability capture and call readout finish.
  const speakPushedTargetResponse = useCallback(
    (text, kind, entry) => {
      if (!text && kind !== "startup") return;
      const generation = responseReadbackGenerationRef.current;
      const channel =
        kind === "codex" && entry?.responseType === "question"
          ? "question"
          : kind === "discord"
            ? "discord"
            : "response";
      const cancellation = (responseReadbackTokensRef.current[channel] ||= {});
      if (!responseReadbackQueueRef.current) {
        responseReadbackQueueRef.current = createPriorityReadbackQueue({
          run: (item, attempt) =>
            speakTargetResponseText(
              item.text,
              item.kind,
              item.generation,
              item.entry,
              item.cancellation,
              attempt
            ),
          isCancelled: (item) =>
            !!item.cancellation.status || item.generation !== responseReadbackGenerationRef.current,
          interrupt: (item) => {
            if (item.kind === "codex" && item.entry?.responseType === "question" && item.entry.id)
              window.electronAPI?.reportHandsFreeReadback?.(item.entry, "pending");
            return activeReadbackRef.current?.kind === item.kind
              ? window.electronAPI?.stopSpeech?.()
              : undefined;
          },
          complete: ({ entry }, status) => {
            if (entry?.id) window.electronAPI?.reportHandsFreeReadback?.(entry, status);
            if (entry?.completionSpeechId)
              window.electronAPI?.reportCompletionSpeech?.(entry.completionSpeechId, status);
          },
          onActivity: ({ waiting, item }) => {
            responseReadbackWaitingRef.current = waiting;
            if (
              !waiting &&
              item?.generation === responseReadbackGenerationRef.current &&
              !alwaysListeningOutputInFlightRef.current &&
              !appServicesShuttingDownRef.current &&
              !handsFreePausedRef.current
            )
              scheduleAlwaysListeningRestart(
                item?.entry?.completionPhase === "greeting" && completionConversationRef.current
                  ? "completion-reply"
                  : "response-readback-complete"
              );
          },
        });
        responseReadbackQueueRef.current.setHeld(completionConversationRef.current);
      }
      if (entry?.id) window.electronAPI?.reportHandsFreeReadback?.(entry, "queued");
      logger.info("Response readback pushed", { kind, textLength: text.length }, "clipboard");
      responseReadbackQueueRef.current.push({
        text,
        kind,
        generation,
        entry,
        cancellation,
        priority: kind === "completion",
      });
    },
    [scheduleAlwaysListeningRestart, speakTargetResponseText]
  );

  useEffect(
    () =>
      window.electronAPI?.onMissionCommand?.((action) => {
        if (action.type === "speak" && action.id && !handsFreePausedRef.current)
          speakPushedTargetResponse(action.id, "mission", {});
      }),
    [speakPushedTargetResponse]
  );

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      const settings = getSettings();
      if (!settings.handsFreeSpokenCommands || !settings.spokenFeedbackEnabled) return;
      try {
        const shouldGreet = await window.electronAPI?.takeStartupGreeting?.();
        if (
          shouldGreet &&
          !cancelled &&
          !appServicesShuttingDownRef.current &&
          !handsFreePausedRef.current
        ) {
          speakPushedTargetResponse("", "startup");
          // Research runs outside the audio queue. A pause or interruption while
          // it runs must not start a second readback after the user moves on.
          const generation = responseReadbackGenerationRef.current;
          const token = responseReadbackTokensRef.current.response;
          const ready = await window.electronAPI?.takeStartupIdeas?.();
          if (
            ready &&
            !cancelled &&
            !token.status &&
            generation === responseReadbackGenerationRef.current &&
            !appServicesShuttingDownRef.current &&
            !handsFreePausedRef.current
          ) {
            speakPushedTargetResponse("", "startup", { ideasOnly: true });
          }
        }
      } catch (error) {
        logger.warn("Startup greeting unavailable", { error: error?.message }, "clipboard");
      }
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [speakPushedTargetResponse]);

  const startHandsFreeAutoStop = useCallback(() => {
    if (autoStopIntervalRef.current) return;
    if (!getSettings().handsFreeSpokenCommands) return;
    if (
      lastStartOptionsRef.current.voiceAgentRequested ||
      lastStartOptionsRef.current.translationRequested
    ) {
      return;
    }

    autoStopRecordingStartedAtRef.current = performance.now();
    autoStopSpeechStartedRef.current = false;
    autoStopLastVoiceAtRef.current = 0;

    let reportedBudgetSecond = -1;
    let idleRecyclePending = false;

    autoStopIntervalRef.current = setInterval(() => {
      if (autoStopRequestedRef.current) return;

      const state = audioManagerRef.current?.getState?.();
      if (!state?.isRecording) {
        clearHandsFreeAutoStop();
        return;
      }

      if (appServicesShuttingDownRef.current) return;
      const settings = getSettings();
      if (
        !settings.handsFreeSpokenCommands ||
        lastStartOptionsRef.current.voiceAgentRequested ||
        lastStartOptionsRef.current.translationRequested
      ) {
        window.electronAPI?.reportHandsFreePipeline?.({ stage: "listening", captureBudget: null });
        clearHandsFreeAutoStop();
        return;
      }

      const ageMs = performance.now() - autoStopRecordingStartedAtRef.current;
      const bytes = audioManagerRef.current?.getCapturedAudioBytes?.() || 0;
      const safetyReason = captureSafetyReason(ageMs, bytes);
      const second = Math.floor(ageMs / 1000);
      if (second !== reportedBudgetSecond) {
        reportedBudgetSecond = second;
        window.electronAPI?.reportHandsFreePipeline?.({
          stage: "listening",
          captureBudget: captureBudget(ageMs, bytes),
        });
      }
      if (safetyReason) {
        audioManagerRef.current?.desktopVoiceCapture?.cancel();
        clearHandsFreeAutoStop();
        clearAlwaysListeningRestart();
        void audioManagerRef.current?.pauseRecordingForSafety?.(safetyReason).catch((error) => {
          logger.warn("Capture safety recovery failed", { error: error?.message }, "audio");
        });
        return;
      }
      // Keep the original safety deadline while cancellation is settling.
      if (idleRecyclePending) return;
      const level = audioManagerRef.current?.getRecordingAudioLevel?.();
      if (typeof level !== "number" || Number.isNaN(level)) return;

      const now = performance.now();
      if (level >= HANDS_FREE_AUTO_STOP_SPEECH_RMS) {
        autoStopSpeechStartedRef.current = true;
        autoStopLastVoiceAtRef.current = now;
        return;
      }

      if (autoStopSpeechStartedRef.current && level >= HANDS_FREE_AUTO_STOP_ACTIVE_RMS) {
        autoStopLastVoiceAtRef.current = now;
        return;
      }

      if (!autoStopSpeechStartedRef.current) {
        // Hand off only silent automatic captures. A still-open reply capture
        // must not swallow the first ordinary dictation after the call ends.
        const endedCall = callCaptureIdRef.current && callCaptureIdRef.current !== activeCallIdRef.current;
        const yieldForCall =
          (ringingCallRef.current || endedCall) &&
          settings.audioProfile === "away" &&
          settings.alwaysListeningDictation &&
          automaticCaptureRef.current &&
          !handsFreePausedRef.current &&
          !previewCommandTextRef.current &&
          !startLockRef.current &&
          !stopLockRef.current &&
          !state.isProcessing &&
          !state.isStreamingStartInProgress &&
          !state.isFinalizingStreaming &&
          typeof state.isStreaming === "boolean" &&
          Number.isFinite(level) &&
          level >= 0 &&
          level < HANDS_FREE_AUTO_STOP_SPEECH_RMS;
        // An always-listening capture that never hears speech is never stopped
        // by the logic below, so it would hold one MediaRecorder open for as
        // long as the user is away, accumulating silence - and if the OS killed
        // the track underneath it, nothing noticed. Recycle it: no speech means
        // nothing to lose, and the re-arm acquires a fresh mic stream.
        if (
          yieldForCall ||
          shouldRecycleIdleCapture({
            recordingAgeMs: now - autoStopRecordingStartedAtRef.current,
            speechDetected: false,
          })
        ) {
          idleRecyclePending = true;
          logger.info(
            yieldForCall
              ? "Yielding silent capture for Away call"
              : "Recycling idle always-listening capture",
            { idleMs: Math.round(ageMs) },
            "clipboard"
          );
          // The recording state change clears this poll and re-arms listening.
          // A failed or unsettled cancellation must leave the safety poll alive.
          const manager = audioManagerRef.current;
          // Dispatch before yielding control, while the observed capture is
          // still current. The existing single-flight flag guards later ticks.
          const cancel = async () =>
            state.isStreaming
              ? manager?.cancelStreamingRecording?.()
              : manager?.cancelRecording?.();
          void cancel()
            .catch((error) => {
              logger.warn("Idle capture cancellation failed", { error: error?.message }, "audio");
            })
            .finally(() => {
              idleRecyclePending = false;
            });
        }
        return;
      }

      const recordingAgeMs = now - autoStopRecordingStartedAtRef.current;
      const quietMs = now - autoStopLastVoiceAtRef.current;
      // A short "hello" or "yes" can finish promptly. Never shorten the
      // normal dictation window or stop an utterance while voice is active.
      const callReply = settings.audioProfile === "away" && callCaptureIdRef.current;
      const desktopQuietMs = audioManagerRef.current?.desktopVoiceCapture?.fastEndpoint(now);
      if (
        recordingAgeMs < (callReply ? 450 : desktopQuietMs ? 900 : HANDS_FREE_AUTO_STOP_MIN_RECORDING_MS) ||
        quietMs < (callReply ? 750 : (desktopQuietMs ?? HANDS_FREE_AUTO_STOP_SILENCE_MS))
      ) {
        return;
      }

      autoStopRequestedRef.current = true;
      audioManagerRef.current?.desktopVoiceCapture?.markSpeechEnd(autoStopLastVoiceAtRef.current);
      clearHandsFreeAutoStop();
      logger.info(
        "Hands-free silence detected; stopping recording",
        { quietMs: Math.round(quietMs), level: Number(level.toFixed(4)) },
        "clipboard"
      );
      void performStopRecording();
    }, HANDS_FREE_AUTO_STOP_POLL_MS);
  }, [clearHandsFreeAutoStop, clearAlwaysListeningRestart, performStopRecording]);

  useEffect(() => {
    const manager = new AudioManager();
    audioManagerRef.current = manager;
    let disposed = false;
    const isCurrentManager = () =>
      !disposed && !appServicesShuttingDownRef.current && audioManagerRef.current === manager;
    const desktopAllowed = () => {
      const settings = getSettings();
      const policy = usePolicyStore.getState();
      return (
        isCurrentManager() &&
        settings.handsFreeSpokenCommands &&
        settings.audioProfile !== "away" &&
        !callCaptureIdRef.current &&
        !activeCallIdRef.current &&
        !handsFreePausedRef.current &&
        !forceStoppedRef.current &&
        !lastStartOptionsRef.current.voiceAgentRequested &&
        !lastStartOptionsRef.current.translationRequested &&
        localStorage.getItem("onboardingCompleted") === "true" &&
        isAgentAllowed(policy) &&
        isScreenContextAllowed(policy)
      );
    };
    manager.desktopVoiceCapture = createDesktopVoiceCapture({
      commandsEnabled: () => !!getSettings().handsFreeSpokenCommands,
      allowed: desktopAllowed,
      send: async (request) => window.electronAPI.desktopVoice(request),
    });

    const previewStreamingDesktop = (partial = "") => {
      if (!isCurrentManager() || !manager.getState()?.isRecording || autoStopRequestedRef.current)
        return;
      manager.desktopVoiceCapture.preview(
        buildLiveTranscriptionPreview(manager.streamingFinalText, partial)
      );
    };

    // Resolve and pin the input device now, not on the first hotkey press, which
    // would otherwise wait on the device lookup before the mic can open.
    void audioManagerRef.current.cacheMicrophoneDeviceId?.();

    // Reset stale main-process state after a renderer reload or crash recovery.
    reportLifecycle("idle");
    window.electronAPI?.reportHandsFreePipeline?.({ stage: "idle" });

    const getRecoverableTranscript = (fallback = "") =>
      buildLiveTranscriptionPreview(
        audioManagerRef.current?.streamingFinalText,
        audioManagerRef.current?.streamingPartialText
      ).trim() || fallback.trim();

    const showDictationError = ({ title, description, transcript = "", duration }) => {
      const recoverAssistant = Boolean(audioManagerRef.current?.voiceAgentRequested);
      onDictationError?.({ recoverAssistant });
      const recoverableTranscript = getRecoverableTranscript(transcript);
      const actions = [
        {
          label: t("common.retry"),
          icon: "retry",
          dismissOnClick: false,
          onClick: () => performStartRecording(lastStartOptionsRef.current),
        },
      ];

      if (recoverableTranscript) {
        actions.push({
          label: t("hooks.audioRecording.errorActions.viewTranscript"),
          icon: "transcript",
          onClick: () => {
            onShowTranscriptRef.current?.(recoverableTranscript);
          },
        });
      }

      toast({
        title,
        description,
        variant: "destructive",
        presentation: "dictation-error",
        duration,
        actions,
      });
    };

    audioManagerRef.current.setCallbacks({
      onPipelineStatus: (update) => window.electronAPI?.reportHandsFreePipeline?.(update),
      onStateChange: ({ isRecording, isProcessing, isStreaming, micCaptureStatus }) => {
        if (!alwaysListeningOutputInFlightRef.current) {
          window.electronAPI?.reportHandsFreePipeline?.({
            stage: audioManagerRef.current?.captureSafetyPaused
              ? "paused"
              : isRecording
                ? "listening"
                : isProcessing
                  ? "transcribing"
                  : "idle",
          });
        }
        reportLifecycle(isRecording ? "recording" : isProcessing ? "processing" : "idle");
        if (isRecording) {
          onDemoEventRef.current?.({ kind: demoKindRef.current, status: "listening" });
          startHandsFreeAutoStop();
        } else if (isProcessing) {
          onDemoEventRef.current?.({ kind: demoKindRef.current, status: "processing" });
        }
        if (!isRecording) {
          clearHandsFreeAutoStop();
          if (!isProcessing) scheduleAlwaysListeningRestart("idle");
          window.electronAPI?.unregisterCancelHotkey?.();
          // Resume media the instant recording ends, not after transcription.
          if (wasRecordingRef.current && getSettings().pauseMediaOnDictation) {
            window.electronAPI?.resumeMediaPlayback?.();
          }
        }
        wasRecordingRef.current = isRecording;
        setIsRecording(isRecording);
        setIsProcessing(isProcessing);
        setIsStreaming(isStreaming ?? false);
        if (isRecording) setIsPreparing(false);
        if (!isRecording) setIsStopping(false);
        // The panel only mirrors assistant-routed recordings; a plain
        // dictation started while it is open must not masquerade as a
        // follow-up (its transcript takes the paste route, not the panel).
        setIsAssistantVoice(!!audioManagerRef.current?.voiceAgentRequested);
        if (micCaptureStatus) {
          setMicCaptureStatus(micCaptureStatus);
          const unavailable = micCaptureStatus === "unavailable";
          if (unavailable && !wasMicUnavailableRef.current) {
            wasMicUnavailableRef.current = true;
            toast({
              title: t("hooks.audioRecording.micDisconnected.title"),
              description: t("hooks.audioRecording.micDisconnected.description"),
              variant: "default",
            });
          } else if (micCaptureStatus === "active" && wasMicUnavailableRef.current) {
            wasMicUnavailableRef.current = false;
            toast({
              title: t("hooks.audioRecording.micRestored.title"),
              description: t("hooks.audioRecording.micRestored.description"),
              variant: "default",
            });
          } else if (micCaptureStatus === "inactive") {
            wasMicUnavailableRef.current = false;
          }
        }
        if (!isStreaming) {
          setPartialTranscript("");
        }
      },
      onError: async (error) => {
        // A paste failure belongs to an already completed dictation.
        if (error?.title !== "Paste Error") manager.desktopVoiceCapture.cancel();
        setIsPreparing(false);
        setIsStopping(false);
        if (error?.code === "TRANSCRIPTION_CANCELLED" || error?.code === "REASON_CANCELLED") return;
        onDemoEventRef.current?.({
          kind: demoKindRef.current,
          status: "error",
          message: error?.message,
        });
        if (error?.title !== "Paste Error") {
          window.electronAPI?.hideDictationPreview?.();
        }
        const title = getRecordingErrorTitle(error, t);
        const description = getRecordingErrorDescription(error, t);
        const latest = getSettings();
        if (
          error?.code === "QUESTION_ANSWER_HELD" &&
          latest.handsFreeSpokenCommands &&
          latest.spokenFeedbackEnabled &&
          latest.questionReadbackEnabled !== false &&
          !handsFreePausedRef.current &&
          !appServicesShuttingDownRef.current
        ) {
          await speakFeedback(
            "I couldn't confirm the question answer was sent. Please check the question panel before trying again.",
            latest,
            { queue: true, interrupt: false, announcement: "question-notice" }
          ).catch((speechError) =>
            logger.warn(
              "Question answer notice unavailable",
              { error: speechError?.message },
              "clipboard"
            )
          );
        }
        if (error?.variant === "default") {
          // Informational outcomes (SCREEN_CONTEXT_SKIPPED after a successful
          // text-only retry) are notices, not failures: no card, no Retry.
          toast({ title, description, variant: "default" });
        } else {
          showDictationError({
            title,
            description,
            duration: error?.code === "AUTH_EXPIRED" ? 8000 : undefined,
          });
        }
        if (getSettings().pauseMediaOnDictation) {
          window.electronAPI?.resumeMediaPlayback?.();
        }
      },
      onNoAudio: () => {
        manager.desktopVoiceCapture.cancel();
        setIsPreparing(false);
        setIsStopping(false);
        if (handsFreePausedRef.current) {
          window.electronAPI?.hideDictationPreview?.();
          if (getSettings().pauseMediaOnDictation) {
            window.electronAPI?.resumeMediaPlayback?.();
          }
          scheduleAlwaysListeningRestart("paused-no-audio");
          return;
        }
        onDemoEventRef.current?.({
          kind: demoKindRef.current,
          status: "error",
          message: t("hooks.audioRecording.noAudio.title"),
        });
        window.electronAPI?.hideDictationPreview?.();
        if (getSettings().pauseMediaOnDictation) {
          window.electronAPI?.resumeMediaPlayback?.();
        }
        showDictationError({
          title: t("hooks.audioRecording.noAudio.title"),
          description: t("hooks.audioRecording.noAudio.description"),
        });
      },
      // A streaming commit is still just one segment of the utterance.
      onStreamingCommit: () => previewStreamingDesktop(),
      onPartialTranscript: (text) => {
        previewStreamingDesktop(text);
        if (handsFreePausedRef.current) {
          setPartialTranscript("");
          return;
        }
        onDemoEventRef.current?.({ kind: demoKindRef.current, status: "partial", text });
        setPartialTranscript(text);
        if (appServicesShuttingDownRef.current) return;
        const settings = getSettings();
        if (
          audioManagerRef.current?.getStreamingProviderName?.() !== "tinfoil-realtime" &&
          shouldShowByokStreamingPreview(
            settings.showTranscriptionPreview,
            settings.cloudTranscriptionMode,
            !!audioManagerRef.current?.voiceAgentRequested
          )
        ) {
          const previewText = buildLiveTranscriptionPreview(
            audioManagerRef.current?.streamingFinalText,
            text
          );
          window.electronAPI
            ?.updateDictationPreview?.(previewText)
            .catch((error) =>
              logger.warn("Failed to update transcription preview", { error: error?.message })
            );
        }
      },
      onTranscriptionComplete: async (result) => {
        if (!isCurrentManager()) return;
        alwaysListeningOutputInFlightRef.current = true;
        let desktopCompleted = false;
        let outputFailed = result.success === false;
        if (!result.success) manager.desktopVoiceCapture?.cancel();
        window.electronAPI?.reportHandsFreePipeline?.({
          stage: "sending",
          timings: {
            transcription: result.timings?.transcriptionProcessingDurationMs,
            cleanup: result.timings?.reasoningProcessingDurationMs,
          },
        });
        try {
          if (result.success) {
            dismissDictationError?.();
            const transcribedText = result.text?.trim();

            if (!transcribedText) {
              manager.desktopVoiceCapture?.cancel();
              window.electronAPI?.hideDictationPreview?.();
              showDictationError({
                title: t("hooks.audioRecording.noAudio.title"),
                description: t("hooks.audioRecording.noAudio.description"),
              });
              return;
            }

            const keepInClipboard = async (delivery) => {
              try {
                const clipboardResult = await window.electronAPI.writeClipboard(result.text);
                if (clipboardResult?.success !== true) {
                  throw new Error("clipboard-write-failed");
                }
                return true;
              } catch (error) {
                logger.warn(
                  "Failed to keep transcription in clipboard",
                  { delivery, error: error?.message },
                  "clipboard"
                );
                return false;
              }
            };

            const persistTranscription = async (text, rawText) => {
              let saved = false;
              try {
                saved = await manager.saveTranscription(text, rawText, {
                  clientTranscriptionId: result.clientTranscriptionId,
                });
              } catch (error) {
                logger.warn(
                  "Failed to persist transcription",
                  { clientTranscriptionId: result.clientTranscriptionId, error: error?.message },
                  "audio"
                );
                return false;
              }
              if (saved === false) {
                logger.warn(
                  "Transcription history save reported failure",
                  { clientTranscriptionId: result.clientTranscriptionId },
                  "audio"
                );
              }
              return saved;
            };

            // The trigger keys were still held when the push hit its safety ceiling; any
            // paste/route/assistant/selection action here would inject into those held
            // keys. Recovery must happen before those side effects run, whether or not
            // auto-paste is enabled, and before any spoken-command body is executed.
            if (forceStoppedRef.current) {
              manager.desktopVoiceCapture?.cancel();
              forceStoppedRef.current = false;
              outputFailed = true;
              window.electronAPI?.hideDictationPreview?.();
              const recoveryText = result.rawText ?? result.text;
              await persistTranscription(recoveryText, recoveryText);
              const keptInClipboard = await keepInClipboard("push-force-stopped");
              showDictationError({
                title: t("hooks.audioRecording.pushForceStopped.title"),
                description: t(
                  keptInClipboard
                    ? "hooks.audioRecording.pushForceStopped.description"
                    : "hooks.audioRecording.pushForceStopped.descriptionClipboardFailed"
                ),
                transcript: recoveryText,
              });
              return;
            }

            // Reserve this utterance before sending anything to the completion
            // answer router or applying snippets. Never retry a failed action.
            const desktop = manager.desktopVoiceCapture?.finish(result);
            if (desktop) {
              pendingSpokenCommandRef.current = null;
              window.electronAPI?.hideDictationPreview?.();
              const outcome = await desktop;
              if (!isCurrentManager() || outcome.discard) return;
              outputFailed = !outcome.ok;
              desktopCompleted = !!outcome.ok;
              if (!outcome.ok && outcome.message && desktopAllowed()) {
                const settings = getSettings();
                if (settings.spokenFeedbackEnabled) {
                  await speakFeedback(outcome.message, settings, { backend: "piper-only" });
                } else {
                  toast({ title: outcome.message, variant: "default" });
                }
              }
              return;
            }

            // A safety-stopped capture must be preserved before a notification can
            // consume it or interpret it as permission to read/send a result.
            if (!result.assistantConversation && !result.selectionEdit?.sessionId) {
              // A reply captured during a call stays there, even when a slow
              // transcription completes after the timeout or the next dial.
              const capturedFor = callCaptureIdRef.current;
              if (capturedFor && activeCallIdRef.current !== capturedFor) {
                window.electronAPI?.hideDictationPreview?.();
                return;
              }
              let availability;
              try {
                availability = await window.electronAPI?.answerCompletionAvailability?.(
                  result.rawText ?? result.text
                );
              } catch (error) {
                if (!isCurrentManager()) return;
                outputFailed = true;
                const recoveryText = result.rawText ?? result.text;
                await persistTranscription(recoveryText, recoveryText);
                if (!isCurrentManager()) return;
                logger.warn(
                  "Availability answer outcome is unknown",
                  { error: error?.message },
                  "audio"
                );
                window.electronAPI?.hideDictationPreview?.();
                showDictationError({
                  title: "Answer delivery could not be confirmed",
                  description:
                    "Check the completion question before trying again. Your transcript is available below.",
                  transcript: recoveryText,
                });
                return;
              }
              if (!isCurrentManager()) return;
              if (availability?.consumed || capturedFor) {
                window.electronAPI?.hideDictationPreview?.();
                return;
              }
            }

            // A selection edit must replace the model's exact result. Snippet
            // expansion is a dictation convenience and can otherwise mutate a
            // legitimate replacement that happens to contain a snippet trigger.
            const settingsAfterSnippets = getSettings();
            if (!result.selectionEdit?.sessionId) {
              result.text = expandSnippets(result.text, settingsAfterSnippets.snippets);
            }

            if (!result.selectionEdit?.sessionId && !result.assistantConversation) {
              const spokenCommandResult = await handleSpokenTranscriptCommand(
                result.text,
                settingsAfterSnippets,
                result.rawText ?? result.text
              );
              if (!isCurrentManager()) return;
              if (spokenCommandResult?.discard) {
                window.electronAPI?.hideDictationPreview?.();
                return;
              }
              if (spokenCommandResult?.text && spokenCommandResult.text !== result.text) {
                result.text = spokenCommandResult.text;
              }
            }

            setTranscript(result.text);
            if (result.assistantConversation) {
              window.electronAPI?.hideDictationPreview?.();
              const { screenContext, transcript, selectedContext, deliverySessionId } =
                result.assistantConversation;
              const command = {
                text: expandSnippets(transcript, getSettings().snippets),
                attachment: screenContext
                  ? { image: screenContext.data, mediaType: screenContext.mediaType }
                  : null,
              };
              if (localStorage.getItem("onboardingCompleted") !== "true") {
                // The assistant panel would cover the onboarding flow, so a headless
                // responder answers and streams the reply back as demo events.
                onDemoEventRef.current?.({
                  kind: demoKindRef.current,
                  status: "processing",
                  text: command.text,
                });
                onOnboardingAssistantCommandRef.current?.(command);
              } else {
                // Panel-first: the command streams into the assistant panel;
                // nothing types at the cursor and nothing lands in the clipboard.
                // The directive's transcript is the command to send - it carries
                // the quoted selection when the selection-without-editor fallback
                // routed a highlighted passage here.
                window.electronAPI?.hideDictationPreview?.();
                const { autoPasteEnabled, keepTranscriptionInClipboard } = getSettings();

                onAssistantCommandRef.current?.({
                  ...command,
                  selectedContext: selectedContext ?? null,
                  delivery: createAssistantResponseDelivery({
                    autoPasteEnabled,
                    deliverySessionId,
                    restoreClipboard: !keepTranscriptionInClipboard,
                    allowClipboardFallback: isAccessibilitySkipped(),
                  }),
                });
              }
            } else {
              onDemoEventRef.current?.({
                kind: demoKindRef.current,
                status: "success",
                text: result.text,
              });
              window.electronAPI?.completeDictationPreview?.({ text: result.text });
            }

            if (result.warning) {
              toast({
                title: t("hooks.audioRecording.partialTranscription.title"),
                description: t("hooks.audioRecording.partialTranscription.description"),
                variant: "default",
              });
            }

            const isStreaming = result.source?.includes("streaming");
            const { autoPasteEnabled, keepTranscriptionInClipboard, pressEnterAfterTargetPaste } =
              getSettings();

            if (!isCurrentManager()) return;
            const persistencePromise = manager
              .saveTranscription(result.text, result.rawText ?? result.text, {
                clientTranscriptionId: result.clientTranscriptionId,
                // Spread rather than set: a result with no analytics timestamp
                // must not gain the key as undefined, matching how audioManager
                // carries this field and keeping the options object exactly what
                // callers without Insights data expect.
                ...(result.analyticsOccurredAt
                  ? { analyticsOccurredAt: result.analyticsOccurredAt }
                  : {}),
              })
              .then(
                (persisted) => {
                  if (!persisted) {
                    logger.error(
                      "Failed to persist transcription",
                      {
                        clientTranscriptionId: result.clientTranscriptionId,
                        source: result.source,
                      },
                      "audio"
                    );
                  }
                  return persisted;
                },
                (error) => {
                  logger.error(
                    "Failed to persist transcription",
                    {
                      clientTranscriptionId: result.clientTranscriptionId,
                      error: error?.message,
                      source: result.source,
                    },
                    "audio"
                  );
                  return false;
                }
              );

            if (pushForceStoppedRef.current && autoPasteEnabled && !result.assistantConversation) {
              // The push hit its safety ceiling while the trigger keys were still
              // down. Injecting the paste shortcut into those held modifiers is
              // what silently loses the transcript, so keep it instead.
              const keptInClipboard = await keepInClipboard("push-force-stopped");
              window.electronAPI?.hideDictationPreview?.();
              showDictationError({
                title: t("hooks.audioRecording.pushForceStopped.title"),
                // Never promise a clipboard that rejected the write; the transcript
                // action on this pill is the recovery path either way.
                description: t(
                  keptInClipboard
                    ? "hooks.audioRecording.pushForceStopped.description"
                    : "hooks.audioRecording.pushForceStopped.descriptionClipboardFailed"
                ),
                transcript: result.rawText ?? result.text,
              });
            } else if (autoPasteEnabled && !result.assistantConversation) {
              const pasteStart = performance.now();
              let pasteSucceeded = true;
              if (result.selectionEdit?.sessionId) {
                const replacement = await window.electronAPI?.replaceSelectedText?.(
                  result.selectionEdit.sessionId,
                  result.text,
                  {
                    restoreClipboard: !keepTranscriptionInClipboard,
                    allowClipboardFallback: isAccessibilitySkipped(),
                  }
                );
                if (!isCurrentManager()) return;
                pasteSucceeded = replacement?.success === true;
                if (!pasteSucceeded) {
                  window.electronAPI?.hideDictationPreview?.();
                  if (keepTranscriptionInClipboard) {
                    await keepInClipboard("selection-edit-fallback");
                  }
                  const detailKey =
                    SELECTION_EDIT_DETAIL_KEY_BY_CODE[replacement?.code] || "unavailable";
                  showDictationError({
                    title: t("hooks.audioRecording.selectionEditing.notAppliedTitle"),
                    description: t(`hooks.audioRecording.selectionEditing.${detailKey}`),
                    transcript: result.rawText ?? result.text,
                  });
                }
              } else {
                pasteSucceeded = await manager.safePaste(result.text, {
                  ...(isStreaming ? { fromStreaming: true } : {}),
                  restoreClipboard: !keepTranscriptionInClipboard,
                  allowClipboardFallback: isAccessibilitySkipped(),
                  pressEnterAfterTargetPaste,
                  autoSubmitRequestId: dictationSubmissionIdRef.current || undefined,
                });
              }
              if (!isCurrentManager()) return;
              logger.info(
                "Paste timing",
                {
                  pasteMs: Math.round(performance.now() - pasteStart),
                  source: result.source,
                  textLength: result.text.length,
                  selectionEdit: !!result.selectionEdit,
                  success: pasteSucceeded,
                },
                "streaming"
              );
              outputFailed = !pasteSucceeded;
              window.electronAPI?.reportHandsFreePipeline?.({
                stage: pasteSucceeded ? "sending" : "error",
                timings: { send: Math.round(performance.now() - pasteStart) },
              });
              if (pasteSucceeded) {
                window.electronAPI?.hideDictationPreview?.();
                if (result.cleanupFailure) recordCleanupFailure(result.cleanupFailure);
                if (result.selectionEdit?.sessionId) {
                  await speakFeedback("Replaced selection.", getSettings());
                }
              }
            } else if (keepTranscriptionInClipboard && !result.assistantConversation) {
              const copied = await keepInClipboard("clipboard-only");
              if (!isCurrentManager()) return;
              if (!copied) {
                outputFailed = true;
                showDictationError({
                  title: "Transcript could not be copied",
                  description:
                    "The clipboard was not updated. Open the transcript below to recover your text.",
                  transcript: result.text,
                });
              }
            }

            if (result.source === "openai" && getSettings().useLocalWhisper) {
              toast({
                title: t("hooks.audioRecording.fallback.title"),
                description: t("hooks.audioRecording.fallback.description"),
                variant: "default",
              });
            }

            // Cloud usage: limit reached after this transcription
            if (result.source === "openwhispr" && result.limitReached) {
              // Notify control panel to show UpgradePrompt dialog
              window.electronAPI?.notifyLimitReached?.({
                wordsUsed: result.wordsUsed,
                limit:
                  result.wordsRemaining !== undefined
                    ? result.wordsUsed + result.wordsRemaining
                    : 2000,
              });
            }

            const persisted = await persistencePromise;
            if (!isCurrentManager()) return;
            if (!persisted) {
              outputFailed = true;
              showDictationError({
                title: "Transcript history could not be saved",
                description:
                  "History storage failed. Open the transcript below to recover your text; delivery will not be repeated.",
                transcript: result.text,
              });
            }
            if (manager.shouldUseStreaming()) manager.warmupStreamingConnection();
          }
        } finally {
          if (isCurrentManager()) {
            alwaysListeningOutputInFlightRef.current = false;
            window.electronAPI?.reportHandsFreePipeline?.({
              stage: outputFailed ? "error" : "idle",
            });
            scheduleAlwaysListeningRestart(desktopCompleted ? "desktop-complete" : "output-complete");
          }
        }
      },
      onTranslationFallback: ({ reason }) => {
        // Fail-open: the raw text was still pasted; the toast removes the silence.
        toast({
          title:
            reason === "unreachable"
              ? t("hooks.audioRecording.translationFallback.unreachableTitle")
              : t("hooks.audioRecording.translationFallback.failedTitle"),
          description:
            reason === "unreachable"
              ? t("hooks.audioRecording.translationFallback.unreachableDescription")
              : t("hooks.audioRecording.translationFallback.failedDescription"),
          variant: "destructive",
        });
      },
    });

    // Keep overlay content protection in sync with the screen-context setting
    // so the dictation pill stays out of captures (survives window recreation).
    window.electronAPI.setScreenContextEnabled?.(getSettings().voiceAgentScreenContext);
    // A policy refresh can flip the effective screen-context value mid-session;
    // re-sync overlay content protection when it does.
    const unsubscribePolicy = usePolicyStore.subscribe(() => {
      window.electronAPI.setScreenContextEnabled?.(getSettings().voiceAgentScreenContext);
      if (!desktopAllowed()) manager.desktopVoiceCapture.cancel();
    });
    const unsubscribeAlwaysListening = useSettingsStore.subscribe((state, previousState) => {
      if (!state.handsFreeSpokenCommands || state.audioProfile === "away")
        manager.desktopVoiceCapture.cancel();
      const enabled = state.alwaysListeningDictation && state.handsFreeSpokenCommands;
      const wasEnabled =
        previousState.alwaysListeningDictation && previousState.handsFreeSpokenCommands;
      if (enabled && !wasEnabled) scheduleAlwaysListeningRestart("setting-enabled");
      if (!enabled && wasEnabled) clearAlwaysListeningRestart();
    });
    scheduleAlwaysListeningRestart("startup");
    window.electronAPI.getSttConfig?.().then((config) => {
      if (config?.success && audioManagerRef.current) {
        audioManagerRef.current.setSttConfig(config);
        if (audioManagerRef.current.shouldUseStreaming()) {
          audioManagerRef.current.warmupStreamingConnection();
        }
      }
    });

    const handleToggle = async ({
      voiceAgentRequested = false,
      translationRequested = false,
    } = {}) => {
      if (!audioManagerRef.current) return;
      const currentState = audioManagerRef.current.getState();

      // A start still awaiting the mic open leaves isRecording false, so without
      // the lock check this toggle-off would take the start branch and be lost.
      if (startLockRef.current || currentState.isRecording) {
        await performStopRecording();
      } else if (canStartDictation(currentState)) {
        await performStartRecording({ voiceAgentRequested, translationRequested });
      }
    };

    const handleStart = async () => {
      await performStartRecording();
    };

    const handleStop = async () => {
      await performStopRecording();
    };

    const handleDictationCommandPreview = (payload = {}) => {
      if (autoStopRequestedRef.current) return;
      const state = audioManagerRef.current?.getState?.();
      if (!state?.isRecording) return;
      if (appServicesShuttingDownRef.current) return;
      const settings = getSettings();
      if (!settings.handsFreeSpokenCommands) return;

      const incoming = payload?.text?.trim?.() || "";
      if (!incoming && payload.append) return;
      previewCommandTextRef.current = payload.append
        ? (previewCommandTextRef.current + " " + incoming).trim()
        : incoming;

      audioManagerRef.current?.desktopVoiceCapture?.preview(previewCommandTextRef.current);
      if (!incoming) return;
      const command = resolveSpokenTranscriptCommand(previewCommandTextRef.current, settings);
      if (
        !shouldStopForSpokenPreviewCommand(command, {
          handsFreePaused: handsFreePausedRef.current,
        })
      ) {
        return;
      }
      if (handsFreePausedRef.current && command?.type !== "unpause") return;

      pendingSpokenCommandRef.current = command;
      autoStopRequestedRef.current = true;
      logger.info(
        command.type === "autoSubmit"
          ? "Hands-free spoken target command detected; stopping recording"
          : command.type === "channelStatus"
            ? "Hands-free channel status command detected; stopping recording"
            : command.type === "stopReadback" || command.type === "startReadback"
              ? "Hands-free readback command detected; stopping recording"
              : "Hands-free pause command detected; stopping recording",
        { type: command.type, prefixed: command.prefixed, hasBody: !!command.body },
        "clipboard"
      );
      void performStopRecording();
    };

    const disposeToggle = window.electronAPI.onToggleDictation(() => {
      handleToggle();
      onToggle?.();
    });

    const disposeVoiceAgentToggle = window.electronAPI.onToggleVoiceAgent?.(() => {
      handleToggle({ voiceAgentRequested: true });
      onToggle?.();
    });

    const disposeTranslationToggle = window.electronAPI.onToggleTranslation?.(() => {
      handleToggle({ translationRequested: true });
      onToggle?.();
    });

    const disposeCommitActiveDictation = window.electronAPI.onCommitActiveDictation?.(() => {
      const state = audioManagerRef.current?.getState?.();
      const hasActiveCapture =
        startLockRef.current ||
        state?.isRecording ||
        state?.isStreaming ||
        state?.isStreamingStartInProgress;
      if (!hasActiveCapture) {
        const hasReadbackInFlight =
          alwaysListeningOutputInFlightRef.current || responseReadbackWaitingRef.current;
        if (!hasReadbackInFlight) {
          logger.debug("Dictation commit ignored; no active capture or readback", {}, "audio");
          return;
        }

        // Readback intentionally holds always-listening to prevent Piper from
        // being transcribed as a command. The same physical control acts as a
        // barge-in: discard the pending/queued response, stop Piper, and arm
        // the microphone immediately so the user can speak their correction.
        invalidateResponseReadback();
        alwaysListeningOutputInFlightRef.current = false;
        clearAlwaysListeningRestart();
        logger.info("Response readback interrupted by hotkey", { hotkey: "PageDown" }, "audio");
        void Promise.resolve(window.electronAPI?.stopSpeech?.())
          .catch((error) =>
            logger.warn("Failed to interrupt response readback", { error: error?.message }, "audio")
          )
          .finally(() => scheduleAlwaysListeningRestart("readback-interrupted"));
        return;
      }

      // Stop immediately rather than waiting for the hands-free silence timer.
      // performStopRecording preserves the captured audio, allowing normal STT,
      // cleanup, and the configured safe-send flow to complete.
      autoStopRequestedRef.current = true;
      logger.info("Dictation commit requested by hotkey", { hotkey: "PageDown" }, "audio");
      void performStopRecording();
    });

    const disposeStart = window.electronAPI.onStartDictation?.(() => {
      handleStart();
      onToggle?.();
    });

    const disposePrepare = window.electronAPI.onPrepareDictation?.(async (options) => {
      if (!audioManagerRef.current || startLockRef.current) return;
      if (!canStartDictation(audioManagerRef.current.getState())) return;
      const generation = ++preparationGenerationRef.current;
      setIsAssistantVoice(false);
      setIsPreparing(true);
      // The prepare event precedes the flag-setting start, so the kind must come
      // from the payload — the audioManager flags still describe the PREVIOUS
      // recording at this point.
      reportLifecycle("preparing", options?.inputKind);
      await waitForVisualFrames();
      if (generation !== preparationGenerationRef.current || startLockRef.current) return;
      void audioManagerRef.current.prepareMicCapture?.();
    });

    const disposeCancelPreparation = window.electronAPI.onCancelDictationPreparation?.(() => {
      const manager = audioManagerRef.current;
      const state = manager?.getState?.();
      manager?.cancelPreparedMicCapture?.();
      // A short push release may overlap another input's capture. Preparation
      // cancellation must not discard a session that already began recording.
      if (state?.isRecording) return;
      manager?.desktopVoiceCapture?.cancel();
      preparationGenerationRef.current += 1;
      setIsPreparing(false);
      if (startLockRef.current) {
        void Promise.resolve(
          state?.isStreaming || state?.isStreamingStartInProgress
            ? manager?.cancelStreamingRecording?.()
            : manager?.cancelRecording?.()
        ).catch((error) => {
          logger.warn("Preparation cancellation failed", { error: error?.message }, "audio");
        });
      }
      if (reportedLifecycleRef.current?.startsWith("preparing:")) reportLifecycle("idle");
    });

    const disposeStop = window.electronAPI.onStopDictation?.(() => {
      handleStop();
      onToggle?.();
    });

    const disposeForceStopped = window.electronAPI.onDictationForceStopped?.((payload) => {
      // Listed rather than negated: a future renderer-initiated stop would not
      // leave the keys down, and must not be swept in here.
      if (payload?.reason === "timeout" || payload?.reason === "reset") {
        audioManagerRef.current?.desktopVoiceCapture?.cancel();
        forceStoppedRef.current = true;
        pushForceStoppedRef.current = true;
      }
    });

    const disposeCommandPreview = window.electronAPI.onDictationCommandPreview?.(
      handleDictationCommandPreview
    );

    const disposeClaudeCodeReadback = window.electronAPI.onClaudeCodeResponseReady?.((payload) => {
      if (appServicesShuttingDownRef.current || payload?.remoteDelivery) return;
      const settings = getSettings();
      if (
        !settings.handsFreeSpokenCommands ||
        !settings.spokenFeedbackEnabled ||
        !settings.responseReadbackEnabled ||
        handsFreePausedRef.current
      ) {
        return;
      }
      const text = String(payload?.text || "").trim();
      if (!text) return;
      speakPushedTargetResponse(text, "claude-code", payload);
    });

    const disposeHermesReadback = window.electronAPI.onHermesResponseReady?.((payload) => {
      if (appServicesShuttingDownRef.current) return;
      const settings = getSettings();
      if (
        !settings.handsFreeSpokenCommands ||
        !settings.spokenFeedbackEnabled ||
        !settings.responseReadbackEnabled ||
        handsFreePausedRef.current
      )
        return;
      const text = String(payload?.text || "").trim();
      if (text) speakPushedTargetResponse(text, "hermes", payload);
    });
    const disposeOrchestratorReadback = window.electronAPI.onOrchestratorResponseReady?.(
      (payload) => {
        if (appServicesShuttingDownRef.current || payload?.recovered || payload?.remoteDelivery)
          return;
        const settings = getSettings();
        if (
          !settings.handsFreeSpokenCommands ||
          !settings.spokenFeedbackEnabled ||
          !settings.responseReadbackEnabled ||
          handsFreePausedRef.current
        )
          return;
        const text = String(payload?.text || "").trim();
        if (text) speakPushedTargetResponse(text, "orchestrator", payload);
      }
    );
    // Relay replies are mailbox-backed like Orchestrator ones: replies recovered after
    // a restart wait in the readback inbox instead of being spoken unannounced.
    const disposeRelayReadback = window.electronAPI.onRelayResponseReady?.((payload) => {
      if (appServicesShuttingDownRef.current || payload?.recovered || payload?.remoteDelivery)
        return;
      const settings = getSettings();
      if (
        !settings.handsFreeSpokenCommands ||
        !settings.spokenFeedbackEnabled ||
        !settings.responseReadbackEnabled ||
        handsFreePausedRef.current
      )
        return;
      const text = String(payload?.text || "").trim();
      if (text) speakPushedTargetResponse(text, "relay", payload);
    });
    const disposeOrchestratorFailure = window.electronAPI.onOrchestratorRequestFailed?.(
      (payload) => {
        if (appServicesShuttingDownRef.current) return;
        toast({
          title: "Orchestrator request needs attention",
          description: String(
            payload?.reason || "Check the Orchestrator task record before retrying."
          ),
          variant: "default",
        });
      }
    );
    const disposeCodexReadback = window.electronAPI.onCodexResponseReady?.((payload) => {
      if (appServicesShuttingDownRef.current || payload?.recovered) return;
      const settings = getSettings();
      // Keep remoteDelivery set so reading the written question cannot also
      // focus or submit the desktop answer box on the user's behalf.
      if (
        payload?.remoteDelivery &&
        !(payload.awayReadback && payload.responseType === "question" && settings.audioProfile === "away")
      )
        return;
      if (
        !settings.handsFreeSpokenCommands ||
        !settings.spokenFeedbackEnabled ||
        (payload?.responseType === "question"
          ? settings.questionReadbackEnabled === false
          : !settings.responseReadbackEnabled) ||
        handsFreePausedRef.current
      ) {
        return;
      }
      const text = String(payload?.text || "").trim();
      if (!text) return;
      speakPushedTargetResponse(text, "codex", payload);
    });

    const disposeCursorReadback = window.electronAPI.onCursorResponseReady?.((payload) => {
      if (appServicesShuttingDownRef.current || payload?.remoteDelivery) return;
      const settings = getSettings();
      if (
        !settings.handsFreeSpokenCommands ||
        !settings.spokenFeedbackEnabled ||
        !settings.responseReadbackEnabled ||
        handsFreePausedRef.current
      ) {
        return;
      }
      const text = String(payload?.text || "").trim();
      if (!text) return;
      speakPushedTargetResponse(text, "cursor", payload);
    });

    const disposeAntigravityReadback = window.electronAPI.onAntigravityResponseReady?.(
      (payload) => {
        if (appServicesShuttingDownRef.current || payload?.remoteDelivery) return;
        const settings = getSettings();
        if (
          !settings.handsFreeSpokenCommands ||
          !settings.spokenFeedbackEnabled ||
          !settings.responseReadbackEnabled ||
          handsFreePausedRef.current
        ) {
          return;
        }
        const text = String(payload?.text || "").trim();
        if (!text) return;
        speakPushedTargetResponse(text, "antigravity", payload);
      }
    );

    const disposeDiscordReadback = window.electronAPI.onDiscordResponseReady?.((payload) => {
      if (appServicesShuttingDownRef.current) return;
      const settings = getSettings();
      if (
        !settings.handsFreeSpokenCommands ||
        !settings.spokenFeedbackEnabled ||
        !settings.discordReadbackEnabled ||
        handsFreePausedRef.current
      ) {
        return;
      }
      const text = String(payload?.text || "").trim();
      if (text) speakPushedTargetResponse(text, "discord", payload);
    });

    const updateCompletionContext = () => {
      const settings = getSettings();
      void window.electronAPI
        ?.updateCompletionContext?.({
          away: settings.audioProfile === "away" && !appServicesShuttingDownRef.current,
          canSpeak:
            settings.handsFreeSpokenCommands &&
            settings.spokenFeedbackEnabled &&
            settings.alwaysListeningDictation &&
            !handsFreePausedRef.current &&
            !appServicesShuttingDownRef.current,
          // The device speakFeedback will request, so a call can pre-arm it.
          piperOutputDevice: getProfilePiperOutputDevice(settings.audioProfile),
        })
        .catch(() => {});
    };
    const disposeCompletionSpeech = window.electronAPI.onCompletionSpeech?.((payload) => {
      if (typeof payload?.id !== "string" || typeof payload?.text !== "string") return;
      speakPushedTargetResponse(payload.text, "completion", {
        completionSpeechId: payload.id,
        completionPhase: payload.phase,
      });
    });
    const disposeCompletionConversation = window.electronAPI.onCompletionConversation?.(
      (payload) => {
        if (activeCallIdRef.current && payload?.id !== activeCallIdRef.current && !payload?.active)
          return;
        const wasRinging = !!ringingCallRef.current;
        activeCallIdRef.current = payload?.active ? payload.id : null;
        ringingCallRef.current = payload?.active && payload.ringing ? payload.id : null;
        if (ringingCallRef.current) clearAlwaysListeningRestart();
        completionConversationRef.current = payload?.active === true;
        if (completionConversationRef.current) manager.desktopVoiceCapture.cancel();
        responseReadbackQueueRef.current?.setHeld(completionConversationRef.current);
        if (payload?.listeningForHello && payload.active) {
          scheduleAlwaysListeningRestart("completion-reply");
        } else if (wasRinging && !completionConversationRef.current)
          scheduleAlwaysListeningRestart("call-ended");
      }
    );
    const disposeCompletionCancel = window.electronAPI.onCompletionSpeechCancel?.((payload) => {
      if (activeReadbackRef.current?.completionSpeechId === payload?.id)
        void window.electronAPI.stopSpeech?.();
    });
    const disposeCompletionError = window.electronAPI.onCompletionNotificationError?.((payload) => {
      toast({ title: "Discord delivery needs attention", description: payload.message });
    });
    updateCompletionContext();
    const completionContextTimer = setInterval(updateCompletionContext, 2000);
    const unsubscribeCompletionSettings = useSettingsStore.subscribe(updateCompletionContext);

    const disposeInboxReplay = window.electronAPI.onHandsFreeReadbackReady?.((entry) => {
      if (entry?.text) speakPushedTargetResponse(entry.text, entry.kind, entry);
    });
    const disposeInboxCancel = window.electronAPI.onHandsFreeReadbackCancel?.((entry) => {
      if (
        activeReadbackRef.current?.id === entry.id &&
        activeReadbackRef.current?.attempt === entry.attempt
      ) {
        void window.electronAPI.stopSpeech?.();
      }
    });
    const disposeContactChanges = window.electronAPI.onApprovedContactsChanged?.(() => {
      void syncDiscordContactReadback(getSettings());
    });

    const disposeAppServicesShutdown = window.electronAPI.onAppServicesShutdown?.(() => {
      manager.desktopVoiceCapture.cancel();
      appServicesShuttingDownRef.current = true;
      preparationGenerationRef.current += 1;
      // Shutdown is not a deliberate skip. Unread replies stay pending so a saved
      // Orchestrator or Relay reply is still there after the restart; the
      // generation bump keeps the eventual re-arm cancelled.
      invalidateResponseReadback("pending");
      responseReadbackGenerationRef.current += 1;
      void window.electronAPI?.stopDiscordContactReadback?.();
      clearAlwaysListeningRestart();
      clearHandsFreeAutoStop();
      audioManagerRef.current?.cancelPreparedMicCapture?.();
      const state = audioManagerRef.current?.getState?.();
      if (state?.isStreaming || state?.isStreamingStartInProgress) {
        void audioManagerRef.current?.cancelStreamingRecording?.();
      } else {
        audioManagerRef.current?.cancelRecording?.();
      }
    });

    // Cleanup
    return () => {
      disposed = true;
      manager.desktopVoiceCapture.cancel();
      ringingCallRef.current = null;
      activeCallIdRef.current = null;
      callCaptureIdRef.current = null;
      alwaysListeningOutputInFlightRef.current = false;
      preparationGenerationRef.current += 1;
      startLockRef.current = false;
      clearInterval(completionContextTimer);
      unsubscribeCompletionSettings();
      disposeCompletionSpeech?.();
      disposeCompletionConversation?.();
      disposeCompletionCancel?.();
      disposeCompletionError?.();
      void window.electronAPI
        ?.updateCompletionContext?.({ away: false, canSpeak: false })
        .catch(() => {});
      // Same rule as shutdown: a remount must not acknowledge unread replies.
      invalidateResponseReadback("pending");
      responseReadbackGenerationRef.current += 1;
      handsFreePausedRef.current = false;
      reportLifecycle("idle");
      unsubscribePolicy();
      disposeInboxReplay?.();
      disposeInboxCancel?.();
      disposeContactChanges?.();
      unsubscribeAlwaysListening();
      disposeToggle?.();
      disposeVoiceAgentToggle?.();
      disposeTranslationToggle?.();
      disposeCommitActiveDictation?.();
      disposeStart?.();
      disposePrepare?.();
      disposeCancelPreparation?.();
      disposeStop?.();
      disposeForceStopped?.();
      disposeCommandPreview?.();
      disposeClaudeCodeReadback?.();
      disposeHermesReadback?.();
      disposeOrchestratorReadback?.();
      disposeRelayReadback?.();
      disposeOrchestratorFailure?.();
      disposeCodexReadback?.();
      disposeCursorReadback?.();
      disposeAntigravityReadback?.();
      disposeDiscordReadback?.();
      disposeAppServicesShutdown?.();
      void window.electronAPI?.stopDiscordContactReadback?.();
      clearHandsFreeAutoStop();
      clearAlwaysListeningRestart();

      manager.cleanup();
    };
  }, [
    toast,
    onToggle,
    performStartRecording,
    performStopRecording,
    startHandsFreeAutoStop,
    clearHandsFreeAutoStop,
    clearAlwaysListeningRestart,
    handleSpokenTranscriptCommand,
    speakFeedback,
    scheduleAlwaysListeningRestart,
    speakPushedTargetResponse,
    invalidateResponseReadback,
    syncDiscordContactReadback,
    dismissDictationError,
    onDictationError,
    reportLifecycle,
    t,
  ]);

  const cancelRecording = useCallback(async () => {
    if (audioManagerRef.current) {
      audioManagerRef.current.desktopVoiceCapture?.cancel();
      preparationGenerationRef.current += 1;
      setIsPreparing(false);
      setIsStopping(false);
      audioManagerRef.current.cancelPreparedMicCapture?.();
      window.electronAPI?.unregisterCancelHotkey?.();
      const state = audioManagerRef.current.getState();
      if (getSettings().pauseMediaOnDictation) {
        window.electronAPI?.resumeMediaPlayback?.();
      }
      // A streaming start in its mic-open phase is not yet `isStreaming`;
      // only the streaming cancel knows how to abandon it.
      if (state.isStreaming || state.isStreamingStartInProgress) {
        return await audioManagerRef.current.cancelStreamingRecording();
      }
      return audioManagerRef.current.cancelRecording();
    }
    return false;
  }, []);

  const cancelProcessing = useCallback(() => {
    if (audioManagerRef.current) {
      audioManagerRef.current.desktopVoiceCapture?.cancel();
      return audioManagerRef.current.cancelProcessing();
    }
    return false;
  }, []);

  const getAudioLevel = useCallback(
    () => audioManagerRef.current?.getRecordingAudioLevel() ?? null,
    []
  );

  useEffect(() => {
    if (!isRecording) return undefined;

    const reportAudioLevel = () => {
      const level = getAudioLevel();
      if (level === null) return;
      // The onboarding demo's pill draws its waveform from these levels.
      onDemoEventRef.current?.({ kind: demoKindRef.current, status: "level", level });
      // The companion pill only exists while the Agent panel is open — with
      // the panel closed there is nobody to mirror levels to, so skip the
      // IPC. Checked per tick, not once: the panel can open mid-recording and
      // a ref change never re-runs this effect.
      if (!isAssistantVoice && assistantOpenRef?.current) {
        window.electronAPI?.dictationAudioLevelChanged?.(level);
      }
    };
    reportAudioLevel();
    const interval = setInterval(reportAudioLevel, COMPANION_AUDIO_LEVEL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [assistantOpenRef, getAudioLevel, isAssistantVoice, isRecording]);

  const toggleListening = async ({
    voiceAgentRequested = false,
    translationRequested = false,
  } = {}) => {
    if (!isRecording && !isProcessing) {
      await performStartRecording({ voiceAgentRequested, translationRequested });
    } else if (isRecording) {
      await performStopRecording();
    }
  };

  return {
    isRecording,
    isProcessing,
    isStreaming,
    isAssistantVoice,
    isPreparing,
    isStopping,
    isHandsFreePaused,
    micCaptureStatus,
    transcript,
    partialTranscript,
    startRecording: performStartRecording,
    stopRecording: performStopRecording,
    cancelRecording,
    cancelProcessing,
    toggleListening,
    getAudioLevel,
  };
};
