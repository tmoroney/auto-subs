import * as React from "react"
import { Check, ChevronDown } from "lucide-react"
import {
  Select as SdkSelect,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select"
import {
  Menu,
  MenuContent as SdkMenuContent,
  MenuGroup,
  MenuGroupLabel as SdkMenuGroupLabel,
  MenuItem as SdkMenuItem,
  MenuSeparator as SdkMenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import {
  Popover,
  PopoverClose,
  PopoverContent as SdkPopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover"
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent as SdkDialogContent,
  DialogDescription as SdkDialogDescription,
  DialogTitle as SdkDialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog"
import { Tooltip as SdkTooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { cn } from "@/lib/utils"

/* ---------- Select ---------- */

interface SelectOption<T extends string = string> {
  value: T
  label: React.ReactNode
  disabled?: boolean
}

interface SelectProps<T extends string> {
  options: SelectOption<T>[]
  value?: T | null
  defaultValue?: T | null
  onValueChange?: (value: T | null) => void
  placeholder?: string
  disabled?: boolean
  size?: "md" | "lg"
  "aria-label"?: string
  className?: string
}

function Select<T extends string>({
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  disabled,
  size = "md",
  "aria-label": ariaLabel,
  className,
}: SelectProps<T>) {
  return (
    <SdkSelect<T>
      value={value}
      defaultValue={defaultValue}
      onValueChange={(next) => onValueChange?.(next as T | null)}
      placeholder={placeholder}
      disabled={disabled}
    >
      <SelectTrigger
        aria-label={ariaLabel}
        data-size={size === "md" ? undefined : size}
        className={cn("k-select", className)}
      >
        <SelectValue />
        <ChevronDown aria-hidden="true" size={14} className="k-select-chevron" />
      </SelectTrigger>
      <SelectContent className="k-popup" sideOffset={6}>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} disabled={option.disabled} className="k-item">
            <SelectItemText>{option.label}</SelectItemText>
            <SelectItemIndicator className="k-item-indicator">
              <Check aria-hidden="true" size={14} />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </SdkSelect>
  )
}

/* ---------- Menu ---------- */

type MenuContentProps = React.ComponentProps<typeof SdkMenuContent>

function MenuContent({ className, sideOffset = 6, ...props }: MenuContentProps) {
  return <SdkMenuContent className={cn("k-popup", className as string)} sideOffset={sideOffset} {...props} />
}

type MenuItemProps = React.ComponentProps<typeof SdkMenuItem>

function MenuItem({ className, ...props }: MenuItemProps) {
  return <SdkMenuItem className={cn("k-item", className as string)} {...props} />
}

function MenuSeparator() {
  return <SdkMenuSeparator className="k-separator" />
}

type MenuGroupLabelProps = React.ComponentProps<typeof SdkMenuGroupLabel>

function MenuGroupLabel({ className, ...props }: MenuGroupLabelProps) {
  return <SdkMenuGroupLabel className={cn("k-label k-group-label", className as string)} {...props} />
}

/* ---------- Popover ---------- */

type PopoverContentProps = React.ComponentProps<typeof SdkPopoverContent>

function PopoverContent({ className, sideOffset = 8, ...props }: PopoverContentProps) {
  return <SdkPopoverContent className={cn("k-popup", className as string)} sideOffset={sideOffset} {...props} />
}

/* ---------- Dialog ---------- */

type DialogContentProps = React.ComponentProps<typeof SdkDialogContent>

/** Dialog content with its backdrop. Put it inside `Dialog`, next to a `DialogTrigger`. */
function DialogContent({ className, ...props }: DialogContentProps) {
  return (
    <>
      <DialogBackdrop className="k-backdrop" />
      <SdkDialogContent className={cn("k-dialog", className as string)} {...props} />
    </>
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof SdkDialogTitle>) {
  return <SdkDialogTitle className={cn("k-dialog-title", className as string)} {...props} />
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof SdkDialogDescription>) {
  return <SdkDialogDescription className={cn("k-dialog-description", className as string)} {...props} />
}

/* ---------- Tooltip ---------- */

interface TooltipProps {
  label: React.ReactNode
  children: React.ReactElement
  side?: "top" | "bottom" | "left" | "right"
}

/** Wraps one focusable element and shows `label` on hover and focus. */
function Tooltip({ label, children, side = "top" }: TooltipProps) {
  return (
    <SdkTooltip delay={400}>
      <TooltipTrigger render={children} />
      <TooltipContent side={side} sideOffset={6} className="k-tooltip">
        {label}
      </TooltipContent>
    </SdkTooltip>
  )
}

export {
  Select,
  Menu,
  MenuTrigger,
  MenuContent,
  MenuItem,
  MenuGroup,
  MenuGroupLabel,
  MenuSeparator,
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverTitle,
  PopoverDescription,
  PopoverClose,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
  Tooltip,
}
export type { SelectOption }
