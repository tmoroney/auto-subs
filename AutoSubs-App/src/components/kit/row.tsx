import * as React from "react"
import { ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"

interface RowProps {
  icon?: React.ReactNode
  label: React.ReactNode
  description?: React.ReactNode
  value?: React.ReactNode
  /** Value text in the quieter style, for states like "Off". */
  mutedValue?: boolean
  /** A control at the end of the row, like a switch. Rows with one aren't buttons. */
  trailing?: React.ReactNode
  /** Makes the whole row a button with a chevron, for rows that open a page. */
  onClick?: () => void
  className?: string
}

/** A settings row: icon, mono label, optional description, then a value or control. */
function Row({ icon, label, description, value, mutedValue, trailing, onClick, className }: RowProps) {
  const body = (
    <>
      {icon && (
        <span className="k-row-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <span className="k-row-text">
        <span className="k-label">{label}</span>
        {description && <span className="k-row-description">{description}</span>}
      </span>
      {value !== undefined && (
        <span className="k-row-value" data-muted={mutedValue || undefined}>
          {value}
        </span>
      )}
      {trailing}
      {onClick && !trailing && (
        <ChevronRight aria-hidden="true" size={14} className="shrink-0 text-muted-foreground rtl:rotate-180" />
      )}
    </>
  )

  if (onClick && !trailing) {
    return (
      <button type="button" data-interactive="" className={cn("k-row", className)} onClick={onClick}>
        {body}
      </button>
    )
  }
  return <div className={cn("k-row", className)}>{body}</div>
}

function Rows({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("k-rows", className)} {...props} />
}

export { Row, Rows }
