import * as React from "react"
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control"
import { Switch as SdkSwitch, SwitchThumb } from "@ui-sdk/react/switch"
import { Slider, SliderControl, SliderThumb, SliderTrack } from "@ui-sdk/react/slider"
import { Meter } from "@ui-sdk/react/meter"
import { cn } from "@/lib/utils"

/* ---------- Segmented ---------- */

interface SegmentOption<T extends string> {
  value: T
  label: React.ReactNode
  "aria-label"?: string
  disabled?: boolean
}

interface SegmentedProps<T extends string> {
  options: SegmentOption<T>[]
  value?: T
  defaultValue?: T
  onValueChange?: (value: T) => void
  size?: "sm" | "md" | "lg"
  disabled?: boolean
  "aria-label"?: string
  className?: string
}

/** One of a few options, all visible. Replaces small selects. */
function Segmented<T extends string>({
  options,
  value,
  defaultValue,
  onValueChange,
  size = "md",
  disabled,
  "aria-label": ariaLabel,
  className,
}: SegmentedProps<T>) {
  return (
    <SegmentedControl
      aria-label={ariaLabel}
      value={value}
      defaultValue={defaultValue}
      onValueChange={(next) => {
        if (next !== null) onValueChange?.(next as T)
      }}
      disabled={disabled}
      data-size={size === "md" ? undefined : size}
      className={cn("k-seg", className)}
    >
      <SegmentedControlIndicator />
      {options.map((option) => (
        <SegmentedControlItem
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          aria-label={option["aria-label"]}
        >
          {option.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  )
}

/* ---------- Switch ---------- */

type SdkSwitchProps = React.ComponentProps<typeof SdkSwitch>

interface SwitchProps extends Omit<SdkSwitchProps, "className" | "children"> {
  size?: "sm" | "md"
  className?: string
}

function Switch({ size = "md", className, ...props }: SwitchProps) {
  return (
    <SdkSwitch data-size={size === "md" ? undefined : size} className={cn("k-switch", className)} {...props}>
      <SwitchThumb />
    </SdkSwitch>
  )
}

/* ---------- Tick slider ---------- */

interface TickSliderProps {
  value: number
  onValueChange: (value: number) => void
  onValueCommit?: (value: number) => void
  min?: number
  max?: number
  step?: number
  /** Values that get a taller tick, like named presets. */
  marks?: number[]
  /** How many ticks to draw. Defaults to one per step. */
  ticks?: number
  format?: (value: number) => string
  disabled?: boolean
  "aria-label"?: string
  className?: string
}

/** A slider drawn as a row of ticks, with a blue tick for the value. */
function TickSlider({
  value,
  onValueChange,
  onValueCommit,
  min = 0,
  max = 100,
  step = 1,
  marks = [],
  ticks,
  format,
  disabled,
  "aria-label": ariaLabel,
  className,
}: TickSliderProps) {
  const count = ticks ?? Math.round((max - min) / step) + 1
  const range = max - min || 1
  const valuePct = (value - min) / range
  const markPcts = marks.map((mark) => (mark - min) / range)
  const tickList = Array.from({ length: count }, (_, i) => {
    const pct = count === 1 ? 0 : i / (count - 1)
    const isMark = markPcts.some((m) => Math.abs(m - pct) < 0.5 / count)
    return { id: i, on: pct < valuePct - 1e-6, mark: isMark }
  })

  return (
    <Slider
      value={value}
      onValueChange={(next) => onValueChange(next as number)}
      onValueCommit={onValueCommit ? (next) => onValueCommit(next as number) : undefined}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      format={format}
      className={cn("k-ticks", className)}
      data-disabled={disabled || undefined}
    >
      <SliderControl>
        <SliderTrack>
          <span className="k-tick-row" aria-hidden="true">
            {tickList.map((tick) => (
              <span key={tick.id} className="k-tick" data-on={tick.on || undefined} data-mark={tick.mark || undefined} />
            ))}
          </span>
          <SliderThumb aria-label={ariaLabel} />
        </SliderTrack>
      </SliderControl>
    </Slider>
  )
}

/* ---------- Pill slider ---------- */

interface PillSliderProps {
  /** The saved value. While dragging, the slider shows its own live value. */
  value: number
  /** Runs once per change: when a drag ends, or per key press. */
  onValueCommit: (value: number) => void
  min?: number
  max?: number
  step?: number
  /** Values marked with a dot on the bar, like presets. The fill covers them. */
  marks?: number[]
  /** Shown above the bar on the left. */
  label?: React.ReactNode
  /** The value as text, shown above the bar on the right and read by screen readers. */
  valueText?: (value: number) => string
  disabled?: boolean
  "aria-label"?: string
  className?: string
}

const GLIDE_MS = 45

/**
 * A slider drawn as a bar with a raised fill up to a handle. The live value
 * during a drag stays inside this component, so a drag re-renders nothing
 * else, and the fill glides frame by frame (written straight to the DOM)
 * rather than through a CSS transition that restarts on every pointer event.
 */
function PillSlider({
  value,
  onValueCommit,
  min = 0,
  max = 100,
  step = 1,
  marks = [],
  label,
  valueText,
  disabled,
  "aria-label": ariaLabel,
  className,
}: PillSliderProps) {
  const range = max - min || 1
  const [live, setLive] = React.useState<number | null>(null)
  const shown = live ?? value
  const fillRef = React.useRef<HTMLSpanElement>(null)
  const position = React.useRef<number | null>(null)
  const frame = React.useRef<number | null>(null)
  const target = (shown - min) / range
  const glideTarget = React.useRef(target)

  React.useLayoutEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
  }, [])

  React.useLayoutEffect(() => {
    const el = fillRef.current
    if (!el) return
    glideTarget.current = target
    const apply = (p: number) => el.style.setProperty("--pill-fill", String(p))
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    if (position.current === null || reduced) {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
      position.current = target
      apply(target)
      return
    }

    // Pointer updates move the target without restarting the frame clock.
    if (frame.current !== null || position.current === target) return
    let last = performance.now()
    const tick = (now: number) => {
      const goal = glideTarget.current
      const from = position.current ?? goal
      const elapsed = Math.max(0, now - last)
      const next = from + (goal - from) * (1 - Math.exp(-elapsed / GLIDE_MS))
      last = Math.max(last, now)
      position.current = Math.abs(goal - next) < 0.0005 ? goal : next
      apply(position.current)
      frame.current = position.current === goal ? null : requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
  }, [target])

  // One commit per drag, on pointer release. WebKit reports the hidden range
  // input's change on every step of a drag, which would commit (and so
  // reformat) at each step; commits that arrive mid-drag are dropped.
  const dragging = React.useRef(false)
  const latest = React.useRef(value)
  const commitRef = React.useRef(onValueCommit)
  commitRef.current = onValueCommit

  const commit = (next: number) => {
    setLive(null)
    if (next !== value) commitRef.current(next)
  }

  const startDrag = () => {
    dragging.current = true
    latest.current = shown
    const end = () => {
      window.removeEventListener("pointerup", end, true)
      window.removeEventListener("pointercancel", end, true)
      commit(latest.current)
      // The slider's own commit for this release lands after this handler;
      // stay "dragging" until it has been dropped.
      window.setTimeout(() => {
        dragging.current = false
      }, 0)
    }
    window.addEventListener("pointerup", end, true)
    window.addEventListener("pointercancel", end, true)
  }

  return (
    <div className={cn("flex flex-col gap-2.5", className)}>
      {(label || valueText) && (
        <div className="flex items-center justify-between gap-3">
          <span className="k-label">{label}</span>
          {valueText && (
            <span className="k-label truncate" data-strong="" aria-hidden="true">
              {valueText(shown)}
            </span>
          )}
        </div>
      )}
      <Slider
        value={shown}
        onValueChange={(next) => {
          latest.current = next as number
          setLive(next as number)
        }}
        onValueCommit={(next) => {
          if (!dragging.current) commit(next as number)
        }}
        onPointerDownCapture={startDrag}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        format={valueText}
        className="k-pill-slider"
        data-disabled={disabled || undefined}
      >
        <SliderControl>
          <SliderTrack>
            {marks.map((mark) => (
              <span
                key={mark}
                aria-hidden="true"
                className="k-pill-mark"
                style={{ left: `${((mark - min) / range) * 100}%` }}
              />
            ))}
            <span ref={fillRef} aria-hidden="true" className="k-pill-fill" />
            <SliderThumb aria-label={ariaLabel} />
          </SliderTrack>
        </SliderControl>
      </Slider>
    </div>
  )
}

/* ---------- Tick meter ---------- */

interface TickMeterProps {
  value: number
  max?: number
  /** Ticks per unit of value; 2 draws half steps. */
  resolution?: number
  size?: "sm" | "lg"
  "aria-label": string
  className?: string
}

/** A read-only measurement, like a model's accuracy, drawn as ticks. */
function TickMeter({ value, max = 5, resolution = 2, size = "sm", "aria-label": ariaLabel, className }: TickMeterProps) {
  const count = max * resolution
  return (
    <Meter
      value={value}
      min={0}
      max={max}
      aria-label={ariaLabel}
      data-size={size === "sm" ? undefined : size}
      className={cn("k-meter", className)}
    >
      {Array.from({ length: count }, (_, i) => (
        <span key={i} aria-hidden="true" className="k-tick" data-on={i < value * resolution || undefined} />
      ))}
    </Meter>
  )
}

export { Segmented, Switch, TickSlider, PillSlider, TickMeter }
export type { SegmentOption }
