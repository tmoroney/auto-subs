import { invoke } from "@tauri-apps/api/core";
import { RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useUpdateStatus } from "@/hooks/use-update-status";
import { PillButton } from "@/components/kit";
import { Spinner } from "@/components/ui/spinner";

export function UpdateStatusIndicator({
  phase,
  percentage,
  version,
}: {
  phase: string;
  percentage: number | null;
  version: string | null;
}) {
  const { t } = useTranslation();

  function handleInstallUpdate() {
    void invoke("trigger_install_update");
  }

  if (phase === "downloading") {
    return (
      <div className="flex h-7 min-w-0 items-center gap-1.5 rounded-sm px-1.5 text-xs text-muted-foreground">
        <Spinner className="size-3 shrink-0" />
        <span className="truncate">
          {t("titlebar.update.downloading", "Downloading Update")}
          {percentage != null ? ` ${percentage}%` : ""}
        </span>
      </div>
    );
  }

  if (phase === "installing" || phase === "restarting") {
    return (
      <div className="flex h-7 min-w-0 items-center gap-1.5 rounded-sm px-1.5 text-xs text-muted-foreground">
        <Spinner className="size-3 shrink-0" />
        <span className="truncate">
          {phase === "installing"
            ? t("titlebar.update.installing", "Installing Update")
            : t("titlebar.update.restarting", "Restarting AutoSubs")}
        </span>
      </div>
    );
  }

  if (phase === "ready") {
    return (
      <PillButton
        type="button"
        variant="ghost"
        className="h-7 min-w-0 gap-1.5 rounded-sm px-1.5 text-xs text-green-600 hover:bg-green-100 hover:text-green-700 dark:text-green-400 dark:hover:bg-green-900 dark:hover:text-green-300"
        onClick={handleInstallUpdate}
      >
        <RotateCcw className="size-3 shrink-0" />
        <span className="truncate">
          {t("titlebar.update.installUpdateNow", "Install and Restart")}
        </span>
      </PillButton>
    );
  }

  if (phase === "available-link") {
    return (
      <a
        href="https://github.com/tmoroney/auto-subs/releases/latest"
        target="_blank"
        rel="noopener noreferrer"
        className="flex h-7 min-w-0 items-center gap-1.5 rounded-sm px-1.5 text-xs text-blue-600 transition-colors hover:bg-blue-100 hover:text-blue-700 dark:text-blue-400 dark:hover:bg-blue-900 dark:hover:text-blue-300"
      >
        <RotateCcw className="size-3 shrink-0" />
        <span className="truncate">
          {t("titlebar.update.newVersionAvailable", "Update Available")}
          {version ? ` (v${version})` : ""}
        </span>
      </a>
    );
  }

  return null;
}

/** The update indicator, shown only while an update needs attention. */
export function TitlebarUpdateStatus() {
  const { phase, percentage, version } = useUpdateStatus();
  const visible =
    phase === "downloading" ||
    phase === "ready" ||
    phase === "installing" ||
    phase === "restarting" ||
    phase === "available-link";
  if (!visible) return null;
  return <UpdateStatusIndicator phase={phase} percentage={percentage} version={version} />;
}
