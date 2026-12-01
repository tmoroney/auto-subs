import * as React from "react"
import { Loader2 } from "lucide-react"
import { Progress as SdkProgress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress"
import { Toast, ToastDescription, ToastRegion, ToastTitle } from "@ui-sdk/react/toast"
import { cn } from "@/lib/utils"

/* ---------- Spinner ---------- */

function Spinner({ size = 16, className, label = "Loading" }: { size?: number; className?: string; label?: string }) {
  return <Loader2 role="status" aria-label={label} size={size} className={cn("k-spinner", className)} />
}

/* ---------- Progress ---------- */

interface ProgressProps {
  /** 0 to `max`. Null shows an indeterminate bar. */
  value?: number | null
  max?: number
  className?: string
  "aria-label"?: string
}

/** A thin bar filling in the signal blue. */
function Progress({ value, max = 100, className, "aria-label": ariaLabel }: ProgressProps) {
  return (
    <SdkProgress value={value ?? null} max={max} aria-label={ariaLabel} className={cn("k-progress", className)}>
      <ProgressTrack className="k-progress-track">
        <ProgressIndicator className="k-progress-fill" />
      </ProgressTrack>
    </SdkProgress>
  )
}

/* ---------- Badge ---------- */

interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: "default" | "ink" | "signal" | "destructive"
}

/** A small mono tag for states like "Installed" or "New". */
function Badge({ tone = "default", className, ...props }: BadgeProps) {
  return <span data-tone={tone === "default" ? undefined : tone} className={cn("k-badge", className)} {...props} />
}

/* ---------- Notice ---------- */

interface NoticeProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: React.ReactNode
  tone?: "default" | "destructive"
}

/** An inline message inside a panel or dialog, with an optional icon. */
function Notice({ icon, tone = "default", className, children, ...props }: NoticeProps) {
  return (
    <div
      role={tone === "destructive" ? "alert" : "status"}
      data-tone={tone === "default" ? undefined : tone}
      className={cn("k-notice", className)}
      {...props}
    >
      {icon && (
        <span className="k-notice-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/* ---------- Toaster ---------- */

/** Shows `toast()` calls from `@ui-sdk/react/toast`. Render it once, at the root. */
function Toaster() {
  return (
    <ToastRegion side="bottom" align="end" className="k-toasts">
      {() => (
        <Toast>
          <ToastTitle />
          <ToastDescription />
        </Toast>
      )}
    </ToastRegion>
  )
}

export { Spinner, Progress, Badge, Notice, Toaster }
