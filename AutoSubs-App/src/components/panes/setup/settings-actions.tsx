import { CircleHelp, Heart, Settings as SettingsIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "@/components/kit";
import { HelpDialog } from "@/components/dialogs/help-dialog";
import { SettingsDialog } from "@/components/dialogs/settings-dialog";
import { SupportDialog } from "@/components/dialogs/support-dialog";

export function SettingsActions() {
  const { t } = useTranslation();

  return (
    <>
      <SupportDialog trigger={
        <IconButton label={t("settings.support.supportAutoSubs")}>
          <Heart className="size-4" aria-hidden="true" />
        </IconButton>
      } />
      <HelpDialog trigger={
        <IconButton label={t("settings.help")}>
          <CircleHelp className="size-4" aria-hidden="true" />
        </IconButton>
      } />
      <SettingsDialog
        trigger={
          <IconButton label={t("settings.title")}>
            <SettingsIcon className="size-4" aria-hidden="true" />
          </IconButton>
        }
      />
    </>
  );
}
