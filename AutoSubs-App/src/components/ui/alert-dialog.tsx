import * as React from "react"
import {
  AlertDialog as SdkAlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent as SdkAlertDialogContent,
  AlertDialogDescription as SdkAlertDialogDescription,
  AlertDialogTitle as SdkAlertDialogTitle,
  AlertDialogTrigger as SdkAlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog"
import { cn } from "@/lib/utils"
import { buttonVariants } from "./button"
import { BACKDROP, SURFACE } from "./dialog"
import { asRender } from "./slot"

interface AlertDialogProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children?: React.ReactNode
}

function AlertDialog({ open, defaultOpen, onOpenChange, children }: AlertDialogProps) {
  return (
    <SdkAlertDialog
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
    >
      {children}
    </SdkAlertDialog>
  )
}

type TriggerProps = Omit<React.ComponentProps<typeof SdkAlertDialogTrigger>, "children"> & {
  asChild?: boolean
  children?: React.ReactNode
}

function AlertDialogTrigger({ asChild, children, ...props }: TriggerProps) {
  return (
    <SdkAlertDialogTrigger
      {...(props as React.ComponentProps<typeof SdkAlertDialogTrigger>)}
      {...asRender(asChild, children)}
    />
  )
}

function AlertDialogContent({ className, ...props }: React.ComponentProps<typeof SdkAlertDialogContent>) {
  return (
    <>
      <AlertDialogBackdrop className={BACKDROP} />
      <SdkAlertDialogContent className={cn(SURFACE, "max-w-md", className as string)} {...props} />
    </>
  )
}

function AlertDialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-2 text-left", className)} {...props} />
}

function AlertDialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end", className)} {...props} />
}

function AlertDialogTitle({ className, ...props }: React.ComponentProps<typeof SdkAlertDialogTitle>) {
  return <SdkAlertDialogTitle className={cn("text-lg font-semibold tracking-tight", className as string)} {...props} />
}

function AlertDialogDescription({ className, ...props }: React.ComponentProps<typeof SdkAlertDialogDescription>) {
  return <SdkAlertDialogDescription className={cn("text-sm text-muted-foreground", className as string)} {...props} />
}

type CloseProps = Omit<React.ComponentProps<typeof AlertDialogClose>, "className"> & { className?: string }

/** The agreeing answer. Closes the dialog after its onClick runs. */
function AlertDialogAction({ className, ...props }: CloseProps) {
  return <AlertDialogClose value="confirm" className={cn(buttonVariants(), className)} {...props} />
}

function AlertDialogCancel({ className, ...props }: CloseProps) {
  return <AlertDialogClose value="cancel" className={cn(buttonVariants({ variant: "outline" }), className)} {...props} />
}

export {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
}
