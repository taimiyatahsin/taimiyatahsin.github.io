/**
 * The one switch between the two layouts of the site.
 *
 *   <html data-world="on">   live: the canvas runs, project frames pin.
 *   (attribute absent)       still: an ordinary page with ordinary images.
 *
 * The script in the <head> of index.html sets the attribute before first
 * paint, using the same rules as readStill().
 */
export const MOTION_KEY = "taimiya-motion";
export const REDUCE = "(prefers-reduced-motion: reduce)";
/** Too short for a pinned frame (a phone on its side): the still layout. */
export const CRAMPED = "(orientation: landscape) and (max-height: 540px)";
const MOTION_EVENT = "taimiya-motion-change";

declare global {
  interface Window {
    /** Set by the head script when the page was opened with `?still`. */
    __still?: boolean;
    /** Set by the engine once it has the canvas: the head script's watchdog reads it. */
    __world?: boolean;
  }
}

/** True when the page should hold still (visitor's choice, else the system setting). */
export function readStill(): boolean {
  if (window.__still) return true;
  try {
    const stored = localStorage.getItem(MOTION_KEY);
    if (stored) return stored === "still";
  } catch {
    // Storage blocked: follow the system setting.
  }
  return window.matchMedia(REDUCE).matches;
}

export function subscribeStill(fn: () => void): () => void {
  const mql = window.matchMedia(REDUCE);
  mql.addEventListener("change", fn);
  window.addEventListener(MOTION_EVENT, fn);
  return () => {
    mql.removeEventListener("change", fn);
    window.removeEventListener(MOTION_EVENT, fn);
  };
}

/** The pause control. Remembers the choice and tells the engine. */
export function setStillPreference(still: boolean): void {
  // An explicit choice outranks a `?still` the page was opened with.
  window.__still = false;
  try {
    localStorage.setItem(MOTION_KEY, still ? "still" : "flow");
  } catch {
    // Nothing to store to; the choice still applies to this visit.
  }
  window.dispatchEvent(new Event(MOTION_EVENT));
}
