import * as React from "react"
import { Input as SdkInput } from "@ui-sdk/react/input"
import { Textarea as SdkTextarea } from "@ui-sdk/react/textarea"
import { cn } from "@/lib/utils"

/* Text fields are for names, numbers and search, not prose, so the OS
   shouldn't correct or capitalise what people type. */
const PLAIN_TEXT = {
  autoCapitalize: "off",
  autoComplete: "off",
  autoCorrect: "off",
  spellCheck: false,
} as const

type SdkInputProps = React.ComponentProps<typeof SdkInput>

interface InputProps extends Omit<SdkInputProps, "className" | "size"> {
  size?: "sm" | "md" | "lg"
  /** An icon before the text, inside the pill. */
  start?: React.ReactNode
  /** Buttons after the text, inside the pill. */
  end?: React.ReactNode
  /** Classes for the pill. */
  className?: string
}

/** A pill-shaped text field. `start` and `end` sit inside the pill with the text. */
function Input({ start, end, size = "md", className, ...props }: InputProps) {
  const dataSize = size === "md" ? undefined : size
  if (start === undefined && end === undefined) {
    return <SdkInput {...PLAIN_TEXT} data-size={dataSize} className={cn("k-input", className)} {...props} />
  }
  return (
    <div className={cn("k-input", className)} data-shell="" data-size={dataSize}>
      {start !== undefined && (
        <span className="k-input-start" aria-hidden="true">
          {start}
        </span>
      )}
      <SdkInput {...PLAIN_TEXT} className="k-input-field" {...props} />
      {end}
    </div>
  )
}

type SdkTextareaProps = React.ComponentProps<typeof SdkTextarea>

function Textarea({ className, ...props }: Omit<SdkTextareaProps, "className"> & { className?: string }) {
  return <SdkTextarea {...PLAIN_TEXT} className={cn("k-textarea", className)} {...props} />
}

interface FieldLabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  htmlFor: string
}

/** The mono label above a field, tied to it by `htmlFor`. */
function FieldLabel({ className, ...props }: FieldLabelProps) {
  return <label className={cn("k-label", className)} {...props} />
}

export { Input, Textarea, FieldLabel }
