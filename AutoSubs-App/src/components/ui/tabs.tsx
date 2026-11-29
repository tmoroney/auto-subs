import * as React from "react"
import {
  Tabs as SdkTabs,
  TabsIndicator,
  TabsList as SdkTabsList,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react/tabs"
import { cn } from "@/lib/utils"

interface TabsProps {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  className?: string
  children?: React.ReactNode
}

function Tabs({ value, defaultValue, onValueChange, className, children }: TabsProps) {
  return (
    <SdkTabs
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange ? (next) => onValueChange(next as string) : undefined}
      className={cn("flex flex-col gap-2", className)}
    >
      {children}
    </SdkTabs>
  )
}

/** A muted pill track with a raised pill that slides to the selected tab. */
function TabsList({ className, children, ...props }: React.ComponentProps<typeof SdkTabsList>) {
  return (
    <SdkTabsList
      className={cn(
        "relative isolate inline-flex h-9 w-fit items-center justify-center rounded-full bg-muted p-[3px] text-muted-foreground",
        className as string,
      )}
      {...props}
    >
      <TabsIndicator className="absolute left-[var(--active-tab-left)] top-[var(--active-tab-top)] -z-10 h-[var(--active-tab-height)] w-[var(--active-tab-width)] rounded-full bg-slab-raised shadow-[0_1px_2px_rgb(0_0_0/0.12)] transition-all duration-200 data-[activation-direction=none]:transition-none [&:not([data-visible])]:invisible dark:bg-[hsl(240_4%_20%)] dark:shadow-none" />
      {children as React.ReactNode}
    </SdkTabsList>
  )
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsTab>) {
  return (
    <TabsTab
      className={cn(
        "inline-flex h-full flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[hsl(var(--signal))] data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[selected]:text-foreground [&_svg]:size-4 [&_svg]:shrink-0",
        className as string,
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPanel>) {
  return <TabsPanel className={cn("outline-none", className as string)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
