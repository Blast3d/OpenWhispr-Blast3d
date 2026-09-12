import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsRow } from "../ui/SettingsSection";
import { Toggle } from "../ui/toggle";

export default function HelperReadbackSettings({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<{ enabled: boolean; available: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const update = (next: { enabled: boolean; available: boolean }) => {
      if (live) setSettings(next);
    };
    const unsubscribe = window.electronAPI.onHelperReadbackSettingsChanged?.(update);
    void window.electronAPI
      .getHelperReadbackSettings?.()
      .then(update)
      .catch(() => {
        if (live) setError(t("settingsPage.general.clipboard.helperReadbackLoadError"));
      });
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [t]);

  const change = async (enabled: boolean) => {
    setSaving(true);
    setError("");
    try {
      const next = await window.electronAPI.setHelperReadbackEnabled?.(enabled);
      if (!next) throw new Error("unavailable");
      setSettings(next);
    } catch {
      setError(t("settingsPage.general.clipboard.helperReadbackSaveError"));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div>
      <SettingsRow
        label={t("settingsPage.general.clipboard.helperReadback")}
        description={t("settingsPage.general.clipboard.helperReadbackDescription")}
      >
        <Toggle
          checked={settings?.enabled ?? false}
          onChange={(enabled) => {
            void change(enabled);
          }}
          disabled={disabled || saving || !settings || (!settings.available && !settings.enabled)}
        />
      </SettingsRow>
      {settings && !settings.available && (
        <p className="mt-1 text-xs text-muted-foreground">
          {t("settingsPage.general.clipboard.helperReadbackUnavailable")}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
