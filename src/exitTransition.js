import { useEffect, useState } from "react";

// Every drawer/dialog in the app is rendered as `{thing && <Drawer .../>}`, so on
// close React unmounts it in the same frame and there is nothing left in the DOM to
// animate -- which is why things could slide IN but always vanished OUT. This keeps
// the last truthy value rendered for `ms` after it goes away, so the component can
// play an exit animation first, then unmount for real.
//
// Returns [value, exiting]: render with the returned value (not the original), and
// pass `exiting` down so the component can add its --closing class.
//
// Reopening mid-exit cancels the exit rather than queueing one (clicking a second
// client while the first drawer is still fading must show the second, not blink).
// Under prefers-reduced-motion nothing is held back: the unmount stays immediate.
export function useExitTransition(value, ms = 180) {
  const [held, setHeld] = useState(value);
  const [exiting, setExiting] = useState(false);
  useEffect(() => {
    if (value) {
      setHeld(value);
      setExiting(false);
      return undefined;
    }
    if (!held) return undefined;
    if (prefersReducedMotion()) {
      setHeld(null);
      setExiting(false);
      return undefined;
    }
    setExiting(true);
    const id = window.setTimeout(() => { setHeld(null); setExiting(false); }, ms);
    return () => window.clearTimeout(id);
  }, [value, held, ms]);
  return [exiting ? held : value, exiting];
}

// Read per call rather than cached: someone can change the OS setting while the app
// is open, and a stale "no" would then hold unmounts back for a person who asked for
// no movement. matchMedia is missing in non-browser test environments.
export function prefersReducedMotion() {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (e) {
    return false;
  }
}
