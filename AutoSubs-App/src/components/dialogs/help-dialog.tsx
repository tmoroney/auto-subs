import type { ReactElement } from "react";
import { ArrowUpRight, BookOpen, Bug, GitPullRequest, Lightbulb, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, PillButton } from "@/components/kit";

const projectUrl = "https://github.com/tmoroney/auto-subs";

export function HelpDialog({ trigger }: { trigger: ReactElement }) {
  const { t } = useTranslation();

  return (
    <Dialog>
      <DialogTrigger render={trigger} />
      <DialogContent initialFocus="content" data-region="help-dialog">
        <DialogHeader>
          <DialogTitle>{t("settings.help")}</DialogTitle>
          <DialogDescription>{t("settings.support.helpDescription")}</DialogDescription>
        </DialogHeader>

        <HelpLink icon={BookOpen} label={t("settings.support.quickStart")} path="/blob/main/README.md#quick-start" primary />

        <div className="grid gap-0.5 rounded-2xl border border-border bg-slab p-1">
          <HelpLink icon={Bug} label={t("settings.support.reportBug")} path="/issues/new?template=bug_report.yml" />
          <HelpLink icon={Lightbulb} label={t("settings.support.requestFeature")} path="/issues/new?template=feature_request.yml" />
          <HelpLink icon={GitPullRequest} label={t("settings.support.contributeGuide")} path="/blob/main/CONTRIBUTING.md" />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function HelpLink({ icon: Icon, label, path, primary = false }: {
  icon: LucideIcon;
  label: string;
  path: string;
  primary?: boolean;
}) {
  return (
    <PillButton
      variant={primary ? "ink" : "ghost"}
      size="lg"
      className="h-auto min-h-[var(--control-lg)] min-w-0 justify-start gap-3 rounded-xl whitespace-normal px-3 py-2 text-start"
      render={<a href={`${projectUrl}${path}`} target="_blank" rel="noopener noreferrer" />}
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{label}</span>
      <ArrowUpRight className="size-4 shrink-0 opacity-70" aria-hidden="true" />
    </PillButton>
  );
}
