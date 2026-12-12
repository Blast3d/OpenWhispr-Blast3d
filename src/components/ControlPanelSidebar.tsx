import React, { useState } from "react";
import {
  Gift,
  Lock,
  Settings,
  ShieldCheck,
  HelpCircle,
  UserCircle,
  UserPlus,
  X,
  Zap,
} from "./icons";
import logoIcon from "../assets/icon.png";
import { useTranslation } from "react-i18next";
import { cn } from "./lib/utils";
import { getCachedPlatform } from "../utils/platform";
import SupportDropdown from "./ui/SupportDropdown";
import { Button } from "./ui/button";
import type { UpsellDecision } from "../lib/upsell";
import { useControlPanelNavItems, type ControlPanelView } from "./controlPanelNav";

export type { ControlPanelView };

const rowIconClass =
  "shrink-0 text-foreground/70 group-hover:text-foreground/90 dark:text-foreground/65 dark:group-hover:text-foreground/85 transition-colors duration-150";
const rowLabelClass =
  "text-[13px] text-foreground/90 group-hover:text-foreground dark:text-foreground/85 dark:group-hover:text-foreground transition-colors duration-150";
const rowButtonClass =
  "ow-nav-action group flex items-center gap-2.5 w-full h-9 px-2.5 rounded-md text-start outline-none hover:bg-foreground/4 dark:hover:bg-white/4 focus-visible:ring-1 focus-visible:ring-primary/30 transition-colors duration-150";

interface ControlPanelSidebarProps {
  activeView: ControlPanelView;
  onViewChange: (view: ControlPanelView) => void;
  onOpenSettings: () => void;
  onOpenReferrals?: () => void;
  onInviteTeam?: () => void;
  onUpgrade?: () => void;
  isOverLimit?: boolean;
  userName?: string | null;
  userEmail?: string | null;
  userImage?: string | null;
  isSignedIn?: boolean;
  authLoaded?: boolean;
  upsell: UpsellDecision;
  updateAction?: React.ReactNode;
}

export default function ControlPanelSidebar({
  activeView,
  onViewChange,
  onOpenSettings,
  onOpenReferrals,
  onInviteTeam,
  onUpgrade,
  isOverLimit,
  userName,
  userEmail,
  userImage,
  isSignedIn,
  authLoaded,
  upsell,
  updateAction,
}: ControlPanelSidebarProps) {
  const { t } = useTranslation();
  const [upgradeDismissed, setUpgradeDismissed] = useState(
    () => localStorage.getItem("upgradeProDismissed") === "true"
  );
  // A blocked or expired avatar URL falls back to the icon instead of the
  // broken-image glyph, like AccountAvatar and MemberAvatar.
  const [failedImage, setFailedImage] = useState<string | null>(null);

  const showLimitBanner = upsell === "show" && Boolean(isSignedIn) && Boolean(isOverLimit);
  const showUpgradeBanner = upsell === "show" && !showLimitBanner && !upgradeDismissed;

  const navItems = useControlPanelNavItems();

  return (
    <div className="ow-nav w-48 h-full shrink-0 flex flex-col bg-surface-window overflow-y-auto">
      <div
        className="ow-brand flex items-center gap-2 px-4 h-14 shrink-0 text-sm font-semibold"
        style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
      >
        {getCachedPlatform() !== "darwin" && (
          <>
            <img src={logoIcon} alt="" className="size-6 rounded-lg" />
            <span>OpenWhispr</span>
          </>
        )}
      </div>

      <nav
        aria-label={t("sidebar.navigation", { defaultValue: "Main navigation" })}
        className="flex flex-col gap-1 px-2 py-2"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;

          return (
            <button
              key={item.id}
              type="button"
              aria-label={item.label}
              aria-current={isActive ? "page" : undefined}
              title={item.label}
              onClick={() => onViewChange(item.id)}
              className={cn(
                "ow-nav-action group relative flex items-center gap-2.5 w-full h-9 px-2.5 rounded-md outline-none transition-colors duration-150 text-start",
                "focus-visible:ring-1 focus-visible:ring-primary/30",
                item.id === "insights" && "mt-3",
                isActive
                  ? "bg-primary/8 dark:bg-primary/10"
                  : "hover:bg-foreground/4 dark:hover:bg-white/4 active:bg-foreground/6"
              )}
            >
              <Icon
                size={16}
                className={cn(
                  "shrink-0 transition-colors duration-150",
                  isActive
                    ? "text-primary"
                    : "text-foreground/70 group-hover:text-foreground/90 dark:text-foreground/65 dark:group-hover:text-foreground/85"
                )}
              />
              <span
                className={cn(
                  "text-[13px] transition-colors duration-150",
                  isActive
                    ? "text-foreground font-medium"
                    : "text-foreground/90 group-hover:text-foreground dark:text-foreground/85 dark:group-hover:text-foreground"
                )}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="flex-1 min-h-3" />

      {(showLimitBanner || showUpgradeBanner) && (
        <button
          type="button"
          className="ow-compact-upgrade"
          aria-label={t(showLimitBanner ? "sidebar.limitReached" : "sidebar.upgradeTitle")}
          title={t("sidebar.viewPlans")}
          onClick={onUpgrade}
        >
          <Zap size={16} />
        </button>
      )}
      {showLimitBanner && (
        <div className="ow-upgrade px-2 pb-2">
          <div className="rounded-lg border border-destructive/25 bg-destructive/5 dark:bg-destructive/10 p-3">
            <div className="flex flex-col items-center text-center">
              <img src={logoIcon} alt="" className="w-7 h-7 rounded-md mb-2" />
              <p className="text-xs font-medium text-foreground mb-0.5">
                {t("sidebar.limitReached")}
              </p>
              <p className="text-[11px] leading-snug text-muted-foreground mb-2.5">
                {t("sidebar.limitReachedDescription")}
              </p>
              <Button size="sm" onClick={onUpgrade} className="h-7 w-full text-xs">
                {t("sidebar.viewPlans")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showUpgradeBanner && (
        <div className="ow-upgrade px-2 pb-2">
          <div className="relative rounded-xl border border-[#6c50e9]/25 dark:border-[#6c50e9]/40 bg-card bg-gradient-to-b from-[#6c50e9]/15 via-[#6c50e9]/5 to-transparent dark:from-[#6c50e9]/30 dark:via-[#6c50e9]/10 p-3">
            <button
              onClick={() => {
                setUpgradeDismissed(true);
                localStorage.setItem("upgradeProDismissed", "true");
              }}
              aria-label={t("common.dismiss")}
              className="absolute top-2 end-2 p-0.5 rounded-sm text-muted-foreground hover:text-foreground hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            >
              <X size={12} />
            </button>
            <img src={logoIcon} alt="" className="w-7 h-7 rounded-md mb-2.5" />
            <p className="text-[13px] font-semibold text-foreground mb-0.5">
              {t("sidebar.upgradeTitle")}
            </p>
            <p className="text-xs leading-snug text-muted-foreground mb-2.5">
              {t("sidebar.upgradeDescription")}
            </p>
            <div className="space-y-1.5 mb-3">
              {(
                [
                  [Zap, t("sidebar.upgradeInstantSetup")],
                  [Lock, t("sidebar.upgradeZeroRetention")],
                  [ShieldCheck, t("sidebar.upgradeEnterpriseSecurity")],
                ] as const
              ).map(([Icon, label]) => (
                <div key={label} className="flex items-start gap-1.5">
                  <Icon size={12} className="shrink-0 mt-px text-foreground/60" />
                  <span className="text-[11px] leading-snug text-foreground/80">{label}</span>
                </div>
              ))}
            </div>
            <Button size="sm" onClick={onUpgrade} className="h-7 w-full text-xs">
              {t("sidebar.learnMore")}
            </Button>
          </div>
        </div>
      )}

      <div className="ow-nav-footer px-2 pb-2 space-y-0.5">
        {updateAction && (
          <div
            className="ow-update px-1 pb-1"
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            {updateAction}
          </div>
        )}

        {onInviteTeam && (
          <button
            onClick={onInviteTeam}
            aria-label={t("sidebar.inviteTeam")}
            title={t("sidebar.inviteTeam")}
            className={rowButtonClass}
          >
            <UserPlus size={16} className={rowIconClass} />
            <span className={rowLabelClass}>{t("sidebar.inviteTeam")}</span>
          </button>
        )}

        {isSignedIn && onOpenReferrals && (
          <button
            onClick={onOpenReferrals}
            aria-label={t("sidebar.referral")}
            title={t("sidebar.referral")}
            className={rowButtonClass}
          >
            <Gift size={16} className={rowIconClass} />
            <span className={rowLabelClass}>{t("sidebar.referral")}</span>
          </button>
        )}

        <button
          onClick={onOpenSettings}
          aria-label={t("sidebar.settings")}
          title={t("sidebar.settings")}
          className={rowButtonClass}
        >
          <Settings size={16} className={rowIconClass} />
          <span className={rowLabelClass}>{t("sidebar.settings")}</span>
        </button>

        <SupportDropdown
          trigger={
            <button
              aria-label={t("sidebar.support")}
              title={t("sidebar.support")}
              className={rowButtonClass}
            >
              <HelpCircle size={16} className={rowIconClass} />
              <span className={rowLabelClass}>{t("sidebar.support")}</span>
            </button>
          }
        />

        <div className="mx-1 h-px bg-border/10 dark:bg-white/6 my-1.5!" />

        <div className="ow-account flex items-center gap-2.5 px-2.5 py-1.5 rounded-md">
          {userImage && userImage !== failedImage ? (
            <img
              src={userImage}
              alt=""
              onError={() => setFailedImage(userImage)}
              className="w-6 h-6 rounded-full shrink-0 object-cover"
            />
          ) : (
            <UserCircle size={18} className="shrink-0 text-foreground/50 dark:text-foreground/45" />
          )}
          <div className="flex-1 min-w-0">
            {isSignedIn && (userName || userEmail) ? (
              <>
                <p
                  dir="auto"
                  className="text-xs text-foreground/80 dark:text-foreground/80 truncate leading-tight"
                >
                  {userName || t("sidebar.defaultUser")}
                </p>
                {userEmail && (
                  <p className="text-xs text-foreground/55 dark:text-foreground/55 truncate leading-tight">
                    <bdi dir="ltr">{userEmail}</bdi>
                  </p>
                )}
              </>
            ) : authLoaded && !isSignedIn ? (
              <p className="text-xs text-muted-foreground">{t("sidebar.notSignedIn")}</p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
