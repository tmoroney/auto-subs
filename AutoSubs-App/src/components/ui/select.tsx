import * as React from "react"
import { Check, ChevronDown } from "lucide-react"
import {
  Select as SdkSelect,
  SelectContent as SdkSelectContent,
  SelectItem as SdkSelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectTrigger as SdkSelectTrigger,
  SelectValue as SdkSelectValue,
} from "@ui-sdk/react/select"
import { cn } from "@/lib/utils"
import { POPUP } from "./popover"

/** SelectValue carries the placeholder, but UI SDK reads it from the root. */
const PlaceholderContext = React.createContext<((text: string | undefined) => void) | null>(null)

interface SelectProps<T extends string> {
  value?: T
  defaultValue?: T
  onValueChange?: (value: T) => void
  disabled?: boolean
  children?: React.ReactNode
}

function Select<T extends string = string>({ value, defaultValue, onValueChange, disabled, children }: SelectProps<T>) {
  const [placeholder, setPlaceholder] = React.useState<string | undefined>()
  return (
    <PlaceholderContext.Provider value={setPlaceholder}>
      <SdkSelect<string>
        value={value === undefined ? undefined : value || null}
        defaultValue={defaultValue}
        onValueChange={(next) => {
          if (next !== null) onValueChange?.(next as T)
        }}
        placeholder={placeholder}
        disabled={disabled}
      >
        {children}
      </SdkSelect>
    </PlaceholderContext.Provider>
  )
}

function SelectValue({ placeholder }: { placeholder?: string }) {
  const setPlaceholder = React.useContext(PlaceholderContext)
  React.useEffect(() => setPlaceholder?.(placeholder), [placeholder, setPlaceholder])
  return <SdkSelectValue className="truncate data-[placeholder]:text-muted-foreground" />
}

function SelectTrigger({ className, children, ...props }: React.ComponentProps<typeof SdkSelectTrigger>) {
  return (
    <SdkSelectTrigger
      className={cn(
        "flex h-9 w-full items-center justify-between gap-2 rounded-full border border-border bg-slab pl-4 pr-3 text-sm outline-none transition-colors hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        className as string,
      )}
      {...props}
    >
      {children as React.ReactNode}
      <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
    </SdkSelectTrigger>
  )
}

function SelectContent({ className, sideOffset = 6, ...props }: React.ComponentProps<typeof SdkSelectContent>) {
  return (
    <SdkSelectContent
      sideOffset={sideOffset}
      className={cn(POPUP, "min-w-[var(--anchor-width)] p-1.5", className as string)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof SdkSelectItem>, "children"> & { children?: React.ReactNode }) {
  return (
    <SdkSelectItem
      className={cn(
        "flex min-h-8 cursor-pointer select-none items-center gap-2.5 rounded-[12px] px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-45",
        className as string,
      )}
      {...props}
    >
      <SelectItemText>{children}</SelectItemText>
      <SelectItemIndicator className="ms-auto">
        <Check aria-hidden="true" className="size-3.5" />
      </SelectItemIndicator>
    </SdkSelectItem>
  )
}

export { Select, SelectValue, SelectTrigger, SelectContent, SelectItem }
