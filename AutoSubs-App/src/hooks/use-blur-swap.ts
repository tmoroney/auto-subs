import * as React from "react";
import { BLUR_SWAP_MS, prefersReducedMotion } from "@/lib/draft-motion";

/**
 * Defers a content swap to the peak of a blur-and-fade, so a wholesale
 * replacement of a list reads as a transition rather than a jump cut.
 *
 * Used for the draft transcript -> final subtitles hand-off. Formatting is a
 * global re-segmentation, so there is no card-to-card correspondence to animate;
 * the honest presentation is "the whole thing was rewritten", and the blur is
 * what makes that acceptable to look at.
 *
 * @param value The target state to display.
 * @returns The value to render right now, plus the class to apply to the
 *   container while the transition is in flight.
 */
export function useBlurSwap<T>(value: T): { displayed: T; className: string } {
  const [displayed, setDisplayed] = React.useState<T>(value);
  const [phase, setPhase] = React.useState<"idle" | "out" | "in">("idle");
  // Read through a ref so the swap itself does not re-run the effect: that
  // would clear the settle timer and leave the class applied.
  const displayedRef = React.useRef(value);

  React.useEffect(() => {
    if (Object.is(displayedRef.current, value)) {
      // The target changed and came back before the swap happened. Nothing
      // needs to change, but the blur that started must not be left on.
      setPhase("idle");
      return;
    }

    if (prefersReducedMotion()) {
      displayedRef.current = value;
      setDisplayed(value);
      return;
    }

    setPhase("out");
    const swap = window.setTimeout(() => {
      // At the peak: the new content mounts already scrolled to the top, which
      // is exactly the reposition we want and costs nothing to perform.
      displayedRef.current = value;
      setDisplayed(value);
      setPhase("in");
    }, BLUR_SWAP_MS);
    const settle = window.setTimeout(() => setPhase("idle"), BLUR_SWAP_MS * 2);

    return () => {
      window.clearTimeout(swap);
      window.clearTimeout(settle);
    };
  }, [value]);

  const className =
    phase === "out"
      ? "animate-blur-scroll-out"
      : phase === "in"
        ? "animate-blur-scroll-in"
        : "";

  return { displayed, className };
}
