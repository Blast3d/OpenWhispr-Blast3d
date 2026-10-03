export const AUDIO_PROFILES = {
  home: {
    id: "home",
    label: "Home",
    spoken: "Home audio active.",
    microphoneLabelPrefix: "Microphone (Arctis Nova Elite)",
    piperOutputDevice: "Voicemeeter Input",
  },
  away: {
    id: "away",
    label: "Away",
    spoken: "Away audio active.",
    microphoneLabelPrefix: "CABLE Output",
    piperOutputDevice: "Voicemeeter Input",
  },
};

export function getAudioProfile(profile) {
  return AUDIO_PROFILES[profile] || null;
}

export function resolveProfileMicrophone(devices, profile) {
  const config = getAudioProfile(profile);
  if (!config) return null;
  const prefix = config.microphoneLabelPrefix.toLowerCase();
  return (
    devices.find(
      (device) =>
        device.kind === "audioinput" &&
        String(device.label || "")
          .toLowerCase()
          .startsWith(prefix)
    ) || null
  );
}

export function getProfilePiperOutputDevice(profile) {
  return getAudioProfile(profile)?.piperOutputDevice || "";
}
