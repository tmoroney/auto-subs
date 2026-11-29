import * as React from "react"
import { Checkbox as SdkCheckbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"

type CheckboxProps = React.ComponentProps<typeof SdkCheckbox>

function Checkbox({ className, ...props }: CheckboxProps) {
  return (
    <SdkCheckbox
      className={cn(
        "peer grid size-[18px] shrink-0 place-content-center rounded-[6px] border border-border bg-slab transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))] data-[checked]:border-transparent data-[checked]:bg-[hsl(var(--signal))] data-[checked]:text-white data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
        className as string,
      )}
      {...props}
    >
      <CheckboxIndicator className="grid place-content-center">
        <Check className="size-3.5" strokeWidth={3} />
      </CheckboxIndicator>
    </SdkCheckbox>
  )
}

export { Checkbox }
