import * as React from "react";
import { FolderOpen, Gauge, Languages, Monitor, Moon, MousePointerClick, Sun, SunMoon, Terminal } from "lucide-react";
import { DeleteIcon, type DeleteIconHandle } from "@/components/icons/delete";
import { useSettingsStore } from "@/stores/settings-store";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { Badge, PillButton, Row, Segmented, Select as KitSelect, Slab, Switch, Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/kit";
import { useTheme } from "@/components/shared/theme-provider";
import { initI18n, normalizeUiLanguage } from "@/i18n";
import { uiLanguages } from "@/lib/languages";
import { useRef } from "react";
import { getVersion } from "@tauri-apps/api/app";

const actionRowClass = "h-auto min-h-[var(--control-lg)] justify-start gap-3 rounded-xl whitespace-normal px-3 py-2 text-start [&_svg]:shrink-0";

interface SettingsDialogProps {
  trigger: React.ReactElement;
}

export function SettingsDialog({ trigger }: SettingsDialogProps) {
  const [open, setOpen] = React.useState(false);
  const { theme, setTheme } = useTheme();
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
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger} />
      <DialogContent
        key={i18n.language}
        initialFocus="content"
        data-region="settings-dialog"
      >
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <DialogTitle className="!pe-0">{t("settings.title")}</DialogTitle>
            {appVersion && <Badge className="border-0 bg-muted px-3 py-1 text-xs normal-case">v{appVersion}</Badge>}
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <Slab className="grid gap-0.5 rounded-2xl p-1 [&_.k-row-text_.k-label]:font-sans [&_.k-row-text_.k-label]:text-sm [&_.k-row-text_.k-label]:font-medium [&_.k-row-text_.k-label]:normal-case [&_.k-row-text_.k-label]:tracking-normal">
            <Row
              icon={<SunMoon size={16} />}
              label={t("theme.appearance")}
              trailing={
                <Segmented
                  aria-label={t("theme.appearance")}
                  value={theme}
                  onValueChange={setTheme}
                  options={[
                    { value: "light", label: <Sun aria-hidden="true" />, "aria-label": t("theme.light") },
                    { value: "dark", label: <Moon aria-hidden="true" />, "aria-label": t("theme.dark") },
                    { value: "system", label: <Monitor aria-hidden="true" />, "aria-label": t("theme.system") },
                  ]}
                />
              }
            />
            <Row
              icon={<Languages size={16} />}
              label={t("settings.uiLanguage.title")}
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
                trailing={
                  cliStatus.manageable ? (
                    <PillButton
                      variant={cliStatus.installed ? "outline" : "ink"}
                      size="sm"
                      disabled={cliBusy}
                      onClick={handleCliToggle}
                    >
                      {cliStatus.installed
                        ? t("settings.cli.remove", "Remove")
                        : t("settings.cli.install", "Install")}
                    </PillButton>
                  ) : (
                    <span className="k-row-value" data-muted="" title={cliStatus.note ?? undefined}>
                      {cliStatus.installed
                        ? t("settings.cli.available", "Available")
                        : t("settings.cli.notFound", "Not found")}
                    </span>
                  )
                }
              />
            )}
          </Slab>

          <Slab className="grid gap-0.5 rounded-2xl p-1">
            <PillButton variant="ghost" size="lg" className={actionRowClass} onClick={handleOpenLogsFolder}>
              <FolderOpen size={16} aria-hidden="true" />
              {t("settings.openLogsFolder")}
            </PillButton>
            <PillButton
              variant="ghost"
              size="lg"
              className={`${actionRowClass} text-destructive`}
              onClick={handleResetSettings}
              onMouseEnter={() => deleteIconRef.current?.startAnimation()}
              onMouseLeave={() => deleteIconRef.current?.stopAnimation()}
            >
              <DeleteIcon ref={deleteIconRef} size={16} />
              {t("settings.reset.button")}
            </PillButton>
          </Slab>
        </div>
      </DialogContent>
    </Dialog>
  );
}
