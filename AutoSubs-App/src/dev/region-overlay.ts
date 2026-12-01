// Dev-only: Alt+R outlines every `data-region` and labels the one under the
// pointer with its path, e.g. "setup-pane › setup-body › setup-format".
// Search the code for the last name to find the element.

const STYLE = `
html.show-regions [data-region] {
  outline: 1px dashed hsl(217 91% 60% / 0.6);
  outline-offset: -1px;
}
html.show-regions [data-region].region-hover {
  outline: 2px solid hsl(217 91% 60%);
}
#region-label {
  position: fixed;
  z-index: 2147483647;
  pointer-events: none;
  padding: 4px 8px;
  border-radius: 6px;
  background: hsl(0 0% 9%);
  color: white;
  font: 11px/1.4 ui-monospace, monospace;
  white-space: nowrap;
}
`

export function installRegionOverlay() {
  const style = document.createElement("style")
  style.textContent = STYLE
  document.head.append(style)

  const label = document.createElement("div")
  label.id = "region-label"
  label.hidden = true
  document.body.append(label)

  let hovered: Element | null = null
  const clearHover = () => {
    hovered?.classList.remove("region-hover")
    hovered = null
    label.hidden = true
  }

  const onMove = (event: PointerEvent) => {
    const target = (event.target as Element | null)?.closest("[data-region]") ?? null
    if (target !== hovered) {
      hovered?.classList.remove("region-hover")
      hovered = target
      hovered?.classList.add("region-hover")
    }
    if (!target) {
      label.hidden = true
      return
    }
    const path: string[] = []
    for (let el: Element | null = target; el; el = el.parentElement?.closest("[data-region]") ?? null) {
      path.unshift(el.getAttribute("data-region") ?? "")
    }
    label.textContent = path.join(" › ")
    label.hidden = false
    const x = Math.min(event.clientX + 12, window.innerWidth - label.offsetWidth - 8)
    const y = Math.min(event.clientY + 16, window.innerHeight - label.offsetHeight - 8)
    label.style.left = `${Math.max(8, x)}px`
    label.style.top = `${Math.max(8, y)}px`
  }

  window.addEventListener("keydown", (event) => {
    if (!event.altKey || event.code !== "KeyR") return
    event.preventDefault()
    const on = document.documentElement.classList.toggle("show-regions")
    if (on) {
      window.addEventListener("pointermove", onMove)
    } else {
      window.removeEventListener("pointermove", onMove)
      clearHover()
    }
  })
}
