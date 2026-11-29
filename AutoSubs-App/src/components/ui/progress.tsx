import { Progress as SdkProgress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress"
import { cn } from "@/lib/utils"

interface ProgressProps {
  value?: number | null
  max?: number
  className?: string
  "aria-label"?: string
}

/** A thin bar filling in the signal blue. */
function Progress({ value, max = 100, className, "aria-label": ariaLabel }: ProgressProps) {
  return (
    <SdkProgress value={value ?? null} max={max} aria-label={ariaLabel} className={cn("w-full", className)}>
      <ProgressTrack className="relative block h-1.5 w-full overflow-hidden rounded-full bg-[hsl(var(--tick-off))]">
        <ProgressIndicator className="block h-full rounded-full bg-[hsl(var(--signal))] transition-[width] duration-300" />
      </ProgressTrack>
    </SdkProgress>
  )
}

export { Progress }
