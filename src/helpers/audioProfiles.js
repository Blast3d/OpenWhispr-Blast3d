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

export async function inspectProfileMicrophone(profile, mediaDevices = navigator.mediaDevices) {
  const config = getAudioProfile(profile);
  if (!config) return { status: "unknown-profile", profile, matches: [] };
  try {
    const inputs = (await mediaDevices.enumerateDevices()).filter(
      (device) => device.kind === "audioinput"
    );
    const prefix = config.microphoneLabelPrefix.toLowerCase();
    const matches = inputs
      .filter((device) =>
        String(device.label || "")
          .toLowerCase()
          .startsWith(prefix)
      )
      .map((device) => device.label);
    const status = inputs.some((device) => !device.label)
      ? "unlabeled"
      : matches.length > 1
        ? "ambiguous"
        : matches.length === 1
          ? "unique"
          : "missing";
    return { status, profile, matches, expectedPrefix: config.microphoneLabelPrefix };
  } catch {
    return {
      status: "unavailable",
      profile,
      matches: [],
      expectedPrefix: config.microphoneLabelPrefix,
    };
  }
}
