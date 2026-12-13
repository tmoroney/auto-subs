import * as React from "react"
import { Check, ChevronDown, X } from "lucide-react"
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
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem as SdkMenuRadioItem,
  MenuSeparator as SdkMenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import {
  Popover,
  PopoverClose,
  PopoverContent as SdkPopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger as SdkPopoverTrigger,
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
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent as SdkAlertDialogContent,
  AlertDialogDescription as SdkAlertDialogDescription,
  AlertDialogTitle as SdkAlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog"
import { Tooltip as SdkTooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { cn } from "@/lib/utils"

/* ---------- Select ---------- */

interface SelectOption<T extends string = string> {
  value: T
  label: React.ReactNode
  /** A second, quieter line in the menu only; the trigger shows just the label. */
  description?: React.ReactNode
  disabled?: boolean
}

interface SelectProps<T extends string> {
  options: SelectOption<T>[]
  value?: T | null
  defaultValue?: T | null
  onValueChange?: (value: T | null) => void
  placeholder?: string
  disabled?: boolean
  size?: "sm" | "md" | "lg"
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
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
            // With a description, the trigger shows only the label.
            label={option.description && typeof option.label === "string" ? option.label : undefined}
            className="k-item"
          >
            {option.description ? (
              <span className="k-item-body">
                <SelectItemText>{option.label}</SelectItemText>
                <span className="k-label">{option.description}</span>
              </span>
            ) : (
              <SelectItemText>{option.label}</SelectItemText>
            )}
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

type MenuRadioItemProps = Omit<React.ComponentProps<typeof SdkMenuRadioItem>, "children"> & {
  children?: React.ReactNode
  showIndicator?: boolean
}

/** One choice in a `MenuRadioGroup`, with a check when it's the current one. */
function MenuRadioItem({ className, children, showIndicator = true, ...props }: MenuRadioItemProps) {
  return (
    <SdkMenuRadioItem className={cn("k-item", className as string)} {...props}>
      {children}
      {showIndicator && (
        <MenuItemIndicator className="k-item-indicator">
          <Check aria-hidden="true" size={14} />
        </MenuItemIndicator>
      )}
    </SdkMenuRadioItem>
  )
}

function MenuSeparator() {
  return <SdkMenuSeparator className="k-separator" />
}

type MenuGroupLabelProps = React.ComponentProps<typeof SdkMenuGroupLabel>

function MenuGroupLabel({ className, ...props }: MenuGroupLabelProps) {
  return <SdkMenuGroupLabel className={cn("k-label k-group-label", className as string)} {...props} />
}

/* ---------- Popover ---------- */

type PopoverTriggerProps = React.ComponentProps<typeof SdkPopoverTrigger>

/**
 * Opens on mouse press, like a menu trigger, instead of on release, so every
 * popup in the app opens at the same moment. Keyboard and touch are unchanged.
 */
function PopoverTrigger({ onPointerDown, onClick, ...props }: PopoverTriggerProps) {
  const openedOnPress = React.useRef(false)
  return (
    <SdkPopoverTrigger
      {...props}
      onPointerDown={(event: React.PointerEvent<HTMLElement>) => {
        onPointerDown?.(event as never)
        const trigger = event.currentTarget
        openedOnPress.current = false
        if (event.defaultPrevented || event.pointerType !== "mouse" || event.button !== 0) return
        if (trigger.hasAttribute("data-open") || trigger.hasAttribute("disabled")) return
        trigger.click()
        openedOnPress.current = true
      }}
      onClick={(event: React.MouseEvent<HTMLElement>) => {
        // The release after a press that already opened it would close it again.
        if (openedOnPress.current && event.detail > 0) {
          openedOnPress.current = false
          event.preventDefault()
          return
        }
        onClick?.(event as never)
      }}
    />
  )
}

type PopoverContentProps = React.ComponentProps<typeof SdkPopoverContent>

function PopoverContent({ className, sideOffset = 8, ...props }: PopoverContentProps) {
  return <SdkPopoverContent className={cn("k-popup", className as string)} sideOffset={sideOffset} {...props} />
}

/* ---------- Dialog ---------- */

type DialogContentProps = React.ComponentProps<typeof SdkDialogContent> & {
  /** Shows the round close button in the corner. */
  closeButton?: boolean
}

/** Dialog content with its backdrop. Put it inside `Dialog`, next to a `DialogTrigger`. */
function DialogContent({ className, children, closeButton = true, ...props }: DialogContentProps) {
  return (
    <>
      <DialogBackdrop className="k-backdrop" />
      <SdkDialogContent className={cn("k-dialog", className as string)} {...props}>
        {children as React.ReactNode}
        {closeButton && (
          <DialogClose aria-label="Close" data-size="sm" className="k-icon-btn k-dialog-close">
            <X aria-hidden="true" size={14} />
          </DialogClose>
        )}
      </SdkDialogContent>
    </>
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof SdkDialogTitle>) {
  return <SdkDialogTitle className={cn("k-dialog-title", className as string)} {...props} />
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof SdkDialogDescription>) {
  return <SdkDialogDescription className={cn("k-dialog-description", className as string)} {...props} />
}

/** Groups the title and description at the top of a dialog. */
function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("k-dialog-header", className)} {...props} />
}

/** The row of buttons at the bottom of a dialog, main action last. */
function DialogActions({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("k-dialog-actions", className)} {...props} />
}

/* ---------- Alert dialog ---------- */

/** A dialog that asks one question. It has no close button: people answer it. */
function AlertDialogContent({ className, ...props }: React.ComponentProps<typeof SdkAlertDialogContent>) {
  return (
    <>
      <AlertDialogBackdrop className="k-backdrop" />
      <SdkAlertDialogContent className={cn("k-dialog", className as string)} {...props} />
    </>
  )
}

function AlertDialogTitle({ className, ...props }: React.ComponentProps<typeof SdkAlertDialogTitle>) {
  return <SdkAlertDialogTitle className={cn("k-dialog-title", className as string)} {...props} />
}

function AlertDialogDescription({ className, ...props }: React.ComponentProps<typeof SdkAlertDialogDescription>) {
  return <SdkAlertDialogDescription className={cn("k-dialog-description", className as string)} {...props} />
}

type AlertDialogAnswerProps = Omit<React.ComponentProps<typeof AlertDialogClose>, "className"> & {
  className?: string
  variant?: "action" | "destructive"
}

/** The agreeing answer. Closes the dialog after its onClick runs. */
function AlertDialogAction({ className, variant = "action", ...props }: AlertDialogAnswerProps) {
  return <AlertDialogClose value="confirm" data-variant={variant} className={cn("k-btn", className)} {...props} />
}

function AlertDialogCancel({ className, ...props }: Omit<AlertDialogAnswerProps, "variant">) {
  return <AlertDialogClose value="cancel" data-variant="outline" className={cn("k-btn", className)} {...props} />
}

/* ---------- Tooltip ---------- */

interface TooltipProps {
  label: React.ReactNode
  children: React.ReactElement
  side?: "top" | "bottom" | "left" | "right"
  align?: "start" | "center" | "end"
  /** Shows nothing while true, for labels that only matter in some states. */
  disabled?: boolean
  className?: string
}

/** Wraps one focusable element and shows `label` on hover and focus. */
function Tooltip({ label, children, side = "top", align, disabled, className }: TooltipProps) {
  if (disabled || label == null || label === "") return children
  return (
    <SdkTooltip delay={800}>
      <TooltipTrigger render={children} />
      <TooltipContent side={side} align={align} sideOffset={6} className={cn("k-tooltip", className)}>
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
  MenuRadioGroup,
  MenuRadioItem,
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
  DialogHeader,
  DialogActions,
  DialogClose,
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
  Tooltip,
}
export type { SelectOption }
