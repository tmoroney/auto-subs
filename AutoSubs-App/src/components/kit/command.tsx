import type { ComponentProps, ReactNode } from "react"
import { Search } from "lucide-react"
import {
  Command as SdkCommand,
  CommandEmpty as SdkCommandEmpty,
  CommandInput as SdkCommandInput,
  CommandItem as SdkCommandItem,
  CommandList as SdkCommandList,
  CommandStatus,
} from "@ui-sdk/react/command"
import { cn } from "@/lib/utils"

function Command({ className, ...props }: ComponentProps<typeof SdkCommand>) {
  return (
    <SdkCommand
      className={cn("flex h-full w-full flex-col overflow-hidden rounded-[inherit] bg-popover text-popover-foreground", className)}
      {...props}
    />
  )
}

function CommandInput({
  className,
  placeholder,
  endControl,
  ...props
}: ComponentProps<typeof SdkCommandInput> & { endControl?: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center border-b px-3.5">
      <Search aria-hidden="true" className="mr-2 size-4 shrink-0 opacity-50" />
      <SdkCommandInput
        aria-label={placeholder}
        placeholder={placeholder}
        className={cn("h-11 min-w-0 flex-1 bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground", className)}
        {...props}
      />
      {endControl}
    </div>
  )
}

function CommandList({ className, ...props }: ComponentProps<typeof SdkCommandList>) {
  return (
    <SdkCommandList
      className={cn("max-h-[300px] min-h-0 overflow-y-auto overflow-x-hidden has-[[data-slot=command-item]:not([hidden])]:p-1", className)}
      {...props}
    />
  )
}

function CommandEmpty({ className, ...props }: ComponentProps<typeof SdkCommandEmpty>) {
  return <SdkCommandEmpty className={cn("hidden py-6 text-center text-sm data-[empty]:block", className)} {...props} />
}

function CommandItem({ className, ...props }: ComponentProps<typeof SdkCommandItem>) {
  return (
    <SdkCommandItem
      className={cn(
        "relative flex cursor-pointer select-none items-center gap-2.5 rounded-[12px] px-2.5 py-1.5 text-[13px] outline-none",
        "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:cursor-default data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    />
  )
}

export { Command, CommandEmpty, CommandInput, CommandItem, CommandList, CommandStatus }
