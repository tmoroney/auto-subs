import * as React from "react";
import {
  GitMerge,
  Heart,
  Monitor,
  Moon,
  Settings as SettingsIcon,
  Shapes,
  Sun,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  IconButton,
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Segmented,
} from "@/components/kit";
import { useTheme } from "@/components/shared/theme-provider";
import { SettingsDialog } from "@/components/dialogs/settings-dialog";
import { SupportDialog } from "@/components/dialogs/support-dialog";
import { ManageModelsDialog } from "@/components/dialogs/manage-models-dialog";
import { useModels } from "@/contexts/ModelsContext";
import { downloadedAuxiliaryModels } from "@/lib/models";
import { useSettingsStore } from "@/stores/settings-store";
import type { Model } from "@/types";

export function SettingsDropdown() {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const { modelsState, downloadedModelValues, handleDeleteModel, checkDownloadedModels } = useModels();
  const maxSpeakers = useSettingsStore((s) => s.maxSpeakers);
  const diarizeBackend = useSettingsStore((s) => s.diarizeBackend);
  const [manageModelsOpen, setManageModelsOpen] = React.useState(false);
  const [settingsDialogOpen, setSettingsDialogOpen] = React.useState(false);
  const [supportDialogOpen, setSupportDialogOpen] = React.useState(false);

  const managerModels: Model[] = [
    ...modelsState,
    ...downloadedAuxiliaryModels(downloadedModelValues, maxSpeakers, diarizeBackend),
  ];

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <IconButton label={t("settings.title", "Settings")}>
              <SettingsIcon className="size-4" />
            </IconButton>
          }
        />
        <MenuContent className="w-48" side="bottom" align="end" sideOffset={4}>
          <MenuGroup>
            <MenuItem onSelect={() => setSettingsDialogOpen(true)}>
              <SettingsIcon className="size-4" />
              <span>{t("settings.title", "Settings")}</span>
            </MenuItem>
            <MenuItem onSelect={() => setManageModelsOpen(true)}>
              <Shapes className="size-4" />
              <span>{t("models.manage.title", "Manage Models")}</span>
            </MenuItem>
          </MenuGroup>

          <MenuSeparator />

          <MenuGroup>
            <MenuItem
              render={<a href="https://github.com/tmoroney/auto-subs" target="_blank" rel="noopener noreferrer" />}
            >
              <GitMerge className="size-4" />
              <span>{t("settings.support.viewSource", "View Source")}</span>
            </MenuItem>
            <MenuItem
              onSelect={() => setSupportDialogOpen(true)}
              className="data-[highlighted]:bg-pink-100 data-[highlighted]:text-pink-700 dark:data-[highlighted]:bg-pink-900/50 dark:data-[highlighted]:text-pink-500"
            >
              <div className="group relative flex w-full items-center">
                <Heart className="me-2.5 size-4 text-pink-500 transition-all group-data-[highlighted]:fill-pink-500 group-focus:fill-pink-500" />
                <span>
                  {t("settings.support.supportAutoSubs", "Support AutoSubs")}
                </span>
                <div className="pointer-events-none absolute inset-0">
                  {[
                    { tx: "-90px", ty: "-90px", s: 1.8, r: "-20deg", d: "0s" },
                    { tx: "80px", ty: "-100px", s: 1.5, r: "25deg", d: "0.05s" },
                    { tx: "-30px", ty: "-120px", s: 1.7, r: "5deg", d: "0.1s" },
                    { tx: "100px", ty: "-80px", s: 1.4, r: "-15deg", d: "0.15s" },
                    { tx: "0px", ty: "-115px", s: 1.9, r: "0deg", d: "0.2s" },
                    { tx: "-100px", ty: "-75px", s: 1.5, r: "15deg", d: "0.25s" },
                    { tx: "70px", ty: "-115px", s: 1.6, r: "-5deg", d: "0.3s" },
                  ].map((heart, index) => (
                    <Heart
                      key={index}
                      className="heart-anim absolute left-1/2 top-1/2 size-5 text-pink-400 opacity-0"
                      style={
                        {
                          "--tx": heart.tx,
                          "--ty": heart.ty,
                          "--s": heart.s,
                          "--r": heart.r,
                          animationDelay: heart.d,
                        } as React.CSSProperties
                      }
                    />
                  ))}
                </div>
              </div>
            </MenuItem>
          </MenuGroup>

          <MenuSeparator />

          <Segmented
            size="md"
            className="m-1 mt-2"
            aria-label={t("theme.toggle")}
            value={theme}
            onValueChange={setTheme}
            options={[
              { value: "light", label: <Sun /> },
              { value: "dark", label: <Moon /> },
              { value: "system", label: <Monitor /> },
            ]}
          />
        </MenuContent>
      </Menu>

      <ManageModelsDialog
        open={manageModelsOpen}
        onOpenChange={setManageModelsOpen}
        models={managerModels}
        onDeleteModel={(modelValue) => void handleDeleteModel(modelValue)}
        onRefresh={() => void checkDownloadedModels()}
      />

      <SettingsDialog
        open={settingsDialogOpen}
        onOpenChange={setSettingsDialogOpen}
      />

      <SupportDialog
        open={supportDialogOpen}
        onOpenChange={setSupportDialogOpen}
      />
    </>
  );
}
