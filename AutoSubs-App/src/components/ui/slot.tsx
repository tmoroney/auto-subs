import * as React from "react"
import { cn } from "@/lib/utils"

type AnyProps = Record<string, unknown>

function setRef<T>(ref: React.Ref<T> | undefined, value: T) {
  if (typeof ref === "function") ref(value)
  else if (ref) (ref as React.MutableRefObject<T>).current = value
}

/**
 * Renders its only child with these props merged in, for `asChild`. Classes
 * join, handlers run child first, styles merge and refs both receive the node.
 */
const Slot = React.forwardRef<HTMLElement, AnyProps & { children?: React.ReactNode }>(function Slot(
  { children, ...props },
  forwardedRef,
) {
  if (!React.isValidElement(children)) return null
  const child = children as React.ReactElement<AnyProps>
  const childProps = child.props
  const merged: AnyProps = { ...props, ...childProps }
  for (const key of Object.keys(props)) {
    const ours = props[key]
    const theirs = childProps[key]
    if (/^on[A-Z]/.test(key) && typeof ours === "function" && typeof theirs === "function") {
      merged[key] = (...args: unknown[]) => {
        ;(theirs as (...a: unknown[]) => void)(...args)
        ;(ours as (...a: unknown[]) => void)(...args)
      }
    } else if (key === "className") {
      merged.className = cn(ours as string, theirs as string)
    } else if (key === "style") {
      merged.style = { ...(ours as object), ...(theirs as object) }
    }
  }
  const childRef = (childProps as { ref?: React.Ref<HTMLElement> }).ref
  merged.ref = (node: HTMLElement) => {
    setRef(forwardedRef, node)
    setRef(childRef, node)
  }
  return React.cloneElement(child, merged)
})

/** For UI SDK parts: the `render` prop takes the child element `asChild` would have used. */
function asRender(asChild: boolean | undefined, children: React.ReactNode) {
  return asChild && React.isValidElement(children)
    ? { render: children as React.ReactElement, children: undefined }
    : { children }
}

export { Slot, asRender }
