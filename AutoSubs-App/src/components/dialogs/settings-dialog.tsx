import * as React from "react";
import { FolderOpen, Gauge, Languages, MousePointerClick, Terminal } from "lucide-react";
import { DeleteIcon, type DeleteIconHandle } from "@/components/ui/icons/delete";
import { useSettingsStore } from "@/stores/settings-store";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PillButton, Row, Select as KitSelect, Slab, Switch } from "@/components/kit";
import { initI18n, normalizeUiLanguage } from "@/i18n";
import { uiLanguages } from "@/lib/languages";
import { useRef } from "react";
import { getVersion } from "@tauri-apps/api/app";

function highlightCommand(text: string, command = "autosubs") {
  const parts = text.split(command);
  return parts.reduce<React.ReactNode[]>((result, part, index) => {
    if (index > 0) {
      result.push(
        <code key={index} className="rounded bg-muted px-1 py-0.5 text-xs font-mono">
          {command}
        </code>
      );
    }
    result.push(part);
    return result;
  }, []);
}

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
  const uiLanguage = useSettingsStore((s) => s.uiLanguage);
  const enableGpu = useSettingsStore((s) => s.enableGpu);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const resetSettings = useSettingsStore((s) => s.resetSettings);
  const { t, i18n } = useTranslation();
  const deleteIconRef = useRef<DeleteIconHandle>(null);
  const [appVersion, setAppVersion] = React.useState<string>("");

  React.useEffect(() => {
    let cancelled = false;
    getVersion()
      .then((v) => {
        if (!cancelled) setAppVersion(v);
      })
      .catch(() => {
        if (!cancelled) setAppVersion("");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleResetSettings = async () => {
    const shouldReset = await ask(t("settings.reset.confirm"), {
      title: t("settings.reset.confirmTitle"),
      kind: "warning"
    });

    if (shouldReset) {
      resetSettings();
    }
  };

  const handleOpenLogsFolder = React.useCallback(async () => {
    try {
      await invoke("open_log_dir");
    } catch (err) {
      console.error("[SettingsDialog] failed to open logs folder:", err);
    }
  }, []);

  // Command-line tool ("autosubs" on PATH). Status is queried when the dialog
  // opens; install/uninstall are handled by the backend per-platform.
  type CliStatus = {
    installed: boolean;
    manageable: boolean;
    location: string | null;
    note: string | null;
  };
  const [cliStatus, setCliStatus] = React.useState<CliStatus | null>(null);
  const [cliBusy, setCliBusy] = React.useState(false);

  const refreshCliStatus = React.useCallback(async () => {
    try {
      setCliStatus(await invoke<CliStatus>("cli_command_status"));
    } catch (err) {
      console.error("[SettingsDialog] failed to read CLI status:", err);
      setCliStatus(null);
    }
  }, []);

  React.useEffect(() => {
    if (open) refreshCliStatus();
  }, [open, refreshCliStatus]);

  const handleCliToggle = React.useCallback(async () => {
    if (!cliStatus?.manageable) return;
    const command = cliStatus.installed ? "uninstall_cli_command" : "install_cli_command";
    setCliBusy(true);
    try {
      setCliStatus(await invoke<CliStatus>(command));
    } catch (err) {
      const msg = String(err);
      // User dismissing the macOS admin prompt is a normal, silent outcome.
      if (msg !== "Cancelled.") {
        console.error("[SettingsDialog] CLI install/uninstall failed:", err);
        await message(msg, { title: t("settings.cli.errorTitle", "Command-line tool"), kind: "error" });
      }
      await refreshCliStatus();
    } finally {
      setCliBusy(false);
    }
  }, [cliStatus, refreshCliStatus, t]);

  // "Open from Resolve" login-item watcher (resolve_launcher.rs). The state
  // lives in the backend, not the settings store: the watcher process reads it.
  type OpenFromResolveStatus = { supported: boolean; enabled: boolean };
  const [openFromResolve, setOpenFromResolve] = React.useState<OpenFromResolveStatus | null>(null);
  const [openFromResolveBusy, setOpenFromResolveBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    invoke<OpenFromResolveStatus>("open_from_resolve_status")
      .then(setOpenFromResolve)
      .catch((err) => {
        console.error("[SettingsDialog] failed to read Open from Resolve status:", err);
        setOpenFromResolve(null);
      });
  }, [open]);

  const handleOpenFromResolveToggle = React.useCallback(async (enabled: boolean) => {
    setOpenFromResolveBusy(true);
    try {
      setOpenFromResolve(await invoke<OpenFromResolveStatus>("set_open_from_resolve", { enabled }));
    } catch (err) {
      console.error("[SettingsDialog] failed to change Open from Resolve:", err);
      // The backend doesn't undo steps that already happened (e.g. the
      // disabled marker), so show what is actually in effect now.
      await invoke<OpenFromResolveStatus>("open_from_resolve_status")
        .then(setOpenFromResolve)
        .catch(() => setOpenFromResolve(null));
      await message(String(err), { title: t("settings.openFromResolve.title"), kind: "error" });
    } finally {
      setOpenFromResolveBusy(false);
    }
  }, [t]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <form>
        <DialogContent
          className="gap-0 sm:max-w-[560px]"
          key={i18n.language}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <DialogHeader className="pb-5">
            <DialogTitle>{t("settings.title")}</DialogTitle>
            <DialogDescription className="text-xs">
              {t("settings.description")}
              {appVersion && (
                <span className="ml-1 text-muted-foreground/70">
                  · v{appVersion}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <Slab className="k-rows rounded-[20px]">
              <Row
                icon={<Languages size={16} />}
                label={t("settings.uiLanguage.title")}
                description={t("settings.uiLanguage.description")}
                trailing={
                  <KitSelect
                    aria-label={t("settings.uiLanguage.title")}
                    value={normalizeUiLanguage(uiLanguage)}
                    onValueChange={(value) => {
                      if (!value) return;
                      const normalized = normalizeUiLanguage(value);
                      updateSetting("uiLanguage", normalized);
                      initI18n(normalized);
                    }}
                    options={uiLanguages.map((lang) => ({ value: lang.value, label: lang.label }))}
                  />
                }
              />
              <Row
                icon={<Gauge size={16} />}
                label={t("settings.gpu.title")}
                description={t("settings.gpu.description")}
                trailing={
                  <Switch
                    aria-label={t("settings.gpu.title")}
                    checked={enableGpu}
                    onCheckedChange={(checked) => updateSetting("enableGpu", checked)}
                  />
                }
              />
              {openFromResolve?.supported && (
                <Row
                  icon={<MousePointerClick size={16} />}
                  label={t("settings.openFromResolve.title")}
                  description={t("settings.openFromResolve.description")}
                  trailing={
                    <Switch
                      aria-label={t("settings.openFromResolve.title")}
                      checked={openFromResolve.enabled}
                      disabled={openFromResolveBusy}
                      onCheckedChange={handleOpenFromResolveToggle}
                    />
                  }
                />
              )}
              {cliStatus && (
                <Row
                  icon={<Terminal size={16} />}
                  label={t("settings.cli.title", "Command-line tool")}
                  description={
                    cliStatus.manageable
                      ? highlightCommand(
                          t(
                            "settings.cli.description",
                            "Install the {{cmd}} command so you can transcribe files from any terminal.",
                            { cmd: "autosubs" }
                          )
                        )
                      : cliStatus.note ?? ""
                  }
                  trailing={
                    cliStatus.manageable ? (
                      <PillButton
                        variant={cliStatus.installed ? "outline" : "ink"}
                        size="sm"
                        mono
                        disabled={cliBusy}
                        onClick={handleCliToggle}
                      >
                        {cliStatus.installed
                          ? t("settings.cli.remove", "Remove")
                          : t("settings.cli.install", "Install")}
                      </PillButton>
                    ) : (
                      <span className="k-row-value" data-muted="">
                        {cliStatus.installed
                          ? t("settings.cli.available", "Available")
                          : t("settings.cli.notFound", "Not found")}
                      </span>
                    )
                  }
                />
              )}
            </Slab>

            <div className="grid grid-cols-2 gap-2">
              <PillButton variant="outline" size="lg" mono onClick={handleOpenLogsFolder}>
                <FolderOpen size={14} aria-hidden="true" />
                {t("settings.openLogsFolder")}
              </PillButton>
              <PillButton
                variant="outline"
                size="lg"
                mono
                className="text-destructive"
                onClick={handleResetSettings}
                onMouseEnter={() => deleteIconRef.current?.startAnimation()}
                onMouseLeave={() => deleteIconRef.current?.stopAnimation()}
              >
                <DeleteIcon ref={deleteIconRef} size={14} />
                {t("settings.reset.button")}
              </PillButton>
            </div>
          </div>
        </DialogContent>
      </form>
    </Dialog>
  );
}
