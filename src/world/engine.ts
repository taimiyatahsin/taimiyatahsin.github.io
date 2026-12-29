import { buildWorld, KIND_SIZE, type PlaneInput, type PlaneKind, type PlaneRole, type StopInput, type StopMode, type World } from "./layout";
import { CRAMPED, readStill, subscribeStill } from "./motion";
import type { DepthScene, Frame, Source } from "./scene";

/**
 * The one loop, and the only owner of the canvas.
 *
 * The page declares stops and planes in its markup (index.html). When the
 * live layout is on, this module reads them from the DOM in document order,
 * builds the world (layout.ts), and from then on follows two numbers, the
 * scroll position and the pointer: it eases both, places the camera, pulls
 * focus, and nudges the few DOM layers that travel with the scroll. Nothing
 * here listens to `scroll` or touches the wheel: the page scrolls natively.
 *
 * Adapted from the engine of rupom.dev.
 */

const ACCENT = "#f2a2bd";

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const num = (v: string | undefined): number | undefined => {
  if (v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/* ------------------------------------------------------------------ state */

let canvas: HTMLCanvasElement | null = null;
let page: HTMLElement | null = null;
let scene: DepthScene | null = null;
let loading = false;
let failed = false;
let printing = false;
let stopRunner: (() => void) | null = null;
let rescan: (() => void) | null = null;
let stopReveals: (() => void) | null = null;
let unlisten: (() => void) | null = null;

/** A window too short to hold a pinned frame (a phone on its side) reads as an ordinary page. */
const cramped = () => window.matchMedia(CRAMPED).matches;
const wantLive = () => !failed && !printing && !readStill() && !cramped();
const NOTHING = new Set<string>();

/* ----------------------------------------------------------- layout switch */

/** The stop or section the reader is in, so a layout switch can keep them there. */
function landmark(root: HTMLElement): { el: HTMLElement; top: number } | null {
  if (window.scrollY < 8) return null;
  const mid = window.innerHeight * 0.5;
  let found: { el: HTMLElement; top: number } | null = null;
  root.querySelectorAll<HTMLElement>("[data-stop], section[id]").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.top <= mid && r.bottom > 0) found = { el, top: r.top };
  });
  return found;
}

function setLayout(live: boolean) {
  const html = document.documentElement;
  if ((html.getAttribute("data-world") === "on") === live) return;
  const mark = page ? landmark(page) : null;
  if (live) html.setAttribute("data-world", "on");
  else html.removeAttribute("data-world");
  if (!mark) return;
  const r = mark.el.getBoundingClientRect();
  const y = window.scrollY + r.top;
  const hold = mark.el.dataset.stop === "hold";
  const top = hold ? (live ? y + (r.height - window.innerHeight) / 2 : y - 72) : y - Math.min(mark.top, window.innerHeight * 0.4);
  window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
}

/* ---------------------------------------------------------------- reveals */

/** One-time reveals of `[data-reveal]` blocks. Needs no WebGL. */
function startReveals(root: HTMLElement): () => void {
  const io = new IntersectionObserver(
    (records) => {
      for (const r of records) {
        if (!r.isIntersecting) continue;
        (r.target as HTMLElement).dataset.in = "";
        io.unobserve(r.target);
      }
    },
    { rootMargin: "0px 0px -3% 0px", threshold: 0.01 }
  );
  root.querySelectorAll("[data-reveal]:not([data-in])").forEach((el) => io.observe(el));
  return () => io.disconnect();
}

/* ------------------------------------------------------------------- sync */

function loadScene(target: HTMLCanvasElement) {
  if (loading) return;
  loading = true;
  import("./scene")
    .then(({ createDepthScene }) => {
      loading = false;
      if (canvas !== target) return sync();
      const coarse = window.matchMedia("(pointer: coarse)").matches;
      try {
        scene = createDepthScene(target, { taps: coarse ? 10 : 18, maxDpr: coarse ? 1.5 : 1.75, accent: ACCENT });
      } catch {
        failed = true;
      }
      sync();
    })
    .catch(() => {
      loading = false;
      failed = true;
      sync();
    });
}

/** Brings the layout, the reveals and the loop in line with what is mounted and wanted. */
function sync() {
  const live = wantLive();
  setLayout(live);

  if (live && page) stopReveals ??= startReveals(page);
  else {
    stopReveals?.();
    stopReveals = null;
  }

  if (!live || !canvas || !page) {
    stopRunner?.();
    stopRunner = null;
    // Holding still: the pictures are ordinary images now, free the textures.
    if (!live) scene?.keep(NOTHING);
    return;
  }
  if (stopRunner) return;
  if (!scene) return loadScene(canvas);
  stopRunner = run(page, canvas, scene);
}

function listen() {
  if (unlisten) return;
  const offStill = subscribeStill(sync);
  const short = window.matchMedia(CRAMPED);
  short.addEventListener("change", sync);
  const before = () => {
    printing = true;
    sync();
    // The still layout's pictures are lazy: a printout needs all of them now.
    document.querySelectorAll<HTMLImageElement>('img[loading="lazy"]').forEach((img) => (img.loading = "eager"));
  };
  const after = () => {
    printing = false;
    sync();
  };
  window.addEventListener("beforeprint", before);
  window.addEventListener("afterprint", after);
  unlisten = () => {
    offStill();
    short.removeEventListener("change", sync);
    window.removeEventListener("beforeprint", before);
    window.removeEventListener("afterprint", after);
  };
}

/* ------------------------------------------------------------- public API */

/** Called once from main.ts. */
export function attachCanvas(el: HTMLCanvasElement) {
  canvas = el;
  // Tells the head script's watchdog (head.ts) that the engine did start.
  window.__world = true;
  listen();
  sync();
}

export function detachCanvas(el: HTMLCanvasElement) {
  if (canvas !== el) return;
  stopRunner?.();
  stopRunner = null;
  scene?.dispose();
  scene = null;
  canvas = null;
  unlisten?.();
  unlisten = null;
}

/** Called from main.ts with the page's <main>. */
export function setPage(root: HTMLElement) {
  if (page === root) return;
  stopRunner?.();
  stopRunner = null;
  stopReveals?.();
  stopReveals = null;
  page = root;
  listen();
  sync();
}

export function clearPage(root: HTMLElement) {
  if (page !== root) return;
  stopRunner?.();
  stopRunner = null;
  stopReveals?.();
  stopReveals = null;
  page = null;
}

/**
 * Re-reads stops and planes from the DOM, now. Rarely needed: the engine
 * already watches the page for added, removed or changed stops and planes,
 * and for size changes.
 */
export function refreshWorld() {
  rescan?.();
  if (page && stopReveals) {
    stopReveals();
    stopReveals = startReveals(page);
  }
}

/* ------------------------------------------------------------------- loop */

type StopDom = {
  el: HTMLElement;
  mode: StopMode;
  label: string;
  input: StopInput;
  text: HTMLElement | null;
  lines: HTMLElement[];
  shown: boolean;
  /** Last values written to the text, so an unchanged frame writes nothing. */
  y: string;
  o: string;
};

type Drift = {
  el: HTMLElement;
  host: HTMLElement;
  k: number;
  fade: [number, number] | null;
  top: number;
  y: string;
  o: string;
};

/** What a rescan is for: the elements, and the attributes, that declare the world. */
const DECLARED = "[data-stop], [data-plane]";
const DECLARATIONS = [
  "data-stop",
  "data-side",
  "data-label",
  "data-gap",
  "data-distance",
  "data-focus",
  "data-plane",
  "data-kind",
  "data-role",
  "data-src",
  "data-src-small",
  "data-aspect",
  "data-x",
  "data-y",
  "data-z",
  "data-rx",
  "data-ry",
  "data-rz",
  "data-scale",
  "data-phone-x",
  "data-phone-y",
  "data-phone-z",
  "data-phone-scale",
];

const KINDS = new Set<string>(Object.keys(KIND_SIZE));
const ROLES = new Set<string>(["subject", "companion", "passer", "decor"]);

function run(root: HTMLElement, target: HTMLCanvasElement, gl: DepthScene): () => void {
  const stage = target.parentElement as HTMLElement;
  const rail = document.querySelector<HTMLElement>("[data-rail]");
  const hud = document.querySelector<HTMLElement>("[data-hud]");
  const hudSubject = document.querySelector<HTMLElement>("[data-hud-subject]");
  const hudFocus = document.querySelector<HTMLElement>("[data-hud-focus]");

  let stops: StopDom[] = [];
  let drifts: Drift[] = [];
  let world: World = buildWorld(1, false, []);
  let anchors: number[] = [0];
  let ticks: HTMLElement[] = [];
  let railMark: HTMLElement | null = null;
  let vh = 1;
  let end = 1;
  let railH = 0;
  let stageW = 0;
  let stageH = 0;
  let dirty = true;

  const scan = () => {
    const small = window.innerWidth * Math.min(window.devicePixelRatio || 1, 2) < 1100;
    const sources = new Map<string, Source>();

    stops = Array.from(root.querySelectorAll<HTMLElement>("[data-stop]")).map((el, i) => {
      const mode = (["open", "hold", "pass"].includes(el.dataset.stop ?? "") ? el.dataset.stop : "pass") as StopMode;
      const planes: PlaneInput[] = Array.from(el.querySelectorAll<HTMLElement>("[data-plane]"))
        .filter((p) => p.closest("[data-stop]") === el)
        .map((p, j) => {
          const d = p.dataset;
          const kind = (KINDS.has(d.kind ?? "") ? d.kind : "desktop") as PlaneKind;
          const role = (ROLES.has(d.role ?? "") ? d.role : "subject") as PlaneRole;
          const aspect = num(d.aspect);
          let source: string | null = null;
          if (d.src) {
            source = small && d.srcSmall ? d.srcSmall : d.src;
            if (!sources.has(source)) sources.set(source, { key: source, url: source });
          }
          const x = num(d.x);
          const y = num(d.y);
          const z = num(d.z);
          const phone = { x: num(d.phoneX), y: num(d.phoneY), z: num(d.phoneZ), scale: num(d.phoneScale) };
          return {
            id: `${i}:${j}`,
            kind,
            role,
            source,
            aspect,
            at: x === undefined && y === undefined && z === undefined ? undefined : { x, y, z },
            rx: num(d.rx),
            ry: num(d.ry),
            rz: num(d.rz),
            scale: num(d.scale),
            phone: Object.values(phone).some((v) => v !== undefined) ? phone : undefined,
          };
        });
      const text = mode === "hold" ? el.querySelector<HTMLElement>("[data-stop-text]") : null;
      return {
        el,
        mode,
        label: el.dataset.label ?? "",
        input: {
          mode,
          side: el.dataset.side === "left" ? -1 : 1,
          gap: num(el.dataset.gap) ?? 1,
          distance: num(el.dataset.distance) ?? 1,
          focus: num(el.dataset.focus),
          planes,
        },
        text,
        lines: text ? Array.from(text.querySelectorAll<HTMLElement>("[data-line]")) : [],
        shown: false,
        y: "",
        o: "",
      };
    });

    drifts = Array.from(root.querySelectorAll<HTMLElement>("[data-drift]")).map((el) => {
      const fade = (el.dataset.fade ?? "").split(/[\s,]+/).map(Number);
      return {
        el,
        host: el.closest<HTMLElement>("[data-stop]") ?? root,
        k: num(el.dataset.drift) ?? 0,
        fade: fade.length === 2 && fade.every(Number.isFinite) ? [fade[0], fade[1]] : null,
        top: 0,
        y: "",
        o: "",
      };
    });

    gl.setSources(sources);

    // The rail belongs to the loop: one tick per stop, and the marker.
    if (rail) {
      rail.textContent = "";
      ticks = stops.map(() => rail.appendChild(document.createElement("i")));
      railMark = rail.appendChild(document.createElement("b"));
    }
    dirty = true;
  };

  /**
   * Loads what the camera is about to see (this stop, the one before, two
   * ahead) and lets go of what is far behind or far ahead, so the textures in
   * memory stay a handful however long the page is.
   */
  const held = new Set<string>();
  const requestNear = (seg: number) => {
    held.clear();
    for (const p of world.planes) {
      if (!p.source) continue;
      if (p.stop >= seg - 1 && p.stop <= seg + 2) gl.request(p.source);
      if (p.stop >= seg - 3 && p.stop <= seg + 4) held.add(p.source);
    }
    gl.keep(held);
  };

  const measure = () => {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    vh = window.innerHeight;
    if (dirty || w !== stageW || h !== stageH) {
      stageW = w;
      stageH = h;
      dirty = false;
      const aspect = w / Math.max(1, h);
      // The same test the stylesheets use for the phone layout.
      world = buildWorld(aspect, aspect < 1 || w <= 820, stops.map((s) => s.input));
      gl.setWorld(world);
      gl.resize(w, h);
    }

    const y0 = window.scrollY;
    end = Math.max(1, document.documentElement.scrollHeight - vh);
    const next: number[] = [];
    stops.forEach((s, i) => {
      const r = s.el.getBoundingClientRect();
      const top = r.top + y0;
      const at = s.mode === "open" ? top : top + (r.height - vh) / 2;
      const floor = i === 0 ? 0 : next[i - 1] + 1;
      next.push(Math.max(floor, Math.min(end, at)));
    });
    anchors = next.length ? next : [0];
    for (const d of drifts) d.top = d.host === root ? 0 : d.host.getBoundingClientRect().top + y0;

    railH = rail ? rail.clientHeight : 0;
    ticks.forEach((tick, i) => {
      tick.style.transform = `translate3d(0, ${((anchors[i] / end) * railH).toFixed(1)}px, 0)`;
    });
  };

  // Pointer: mouse only. A finger scrolling should not swing the camera.
  let tx = 0;
  let ty = 0;
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    tx = (e.clientX / window.innerWidth) * 2 - 1;
    ty = (e.clientY / window.innerHeight) * 2 - 1;
  };
  const onLeave = () => {
    tx = 0;
    ty = 0;
  };

  let px = 0;
  let py = 0;
  let sm = window.scrollY;
  let intro = 1;
  let raf = 0;
  let last = performance.now();
  const t0 = last;
  let slowSum = 0;
  let slowN = 0;
  let budget = true;
  let count = 0;
  let hudA = "";
  let hudB = "";
  let hudO = "";
  let railY = "";
  // One object for every frame: the loop allocates nothing but short strings.
  const view: Frame = { camX: 0, camY: 0, camZ: 0, focus: 0, time: 0, dt: 0, px: 0, py: 0 };

  // Set by the cleanup: a frame that was already queued must not touch the page.
  let over = false;

  const frame = (now: number) => {
    if (over) return;
    raf = requestAnimationFrame(frame);
    // Exponential easing is stable for any step, so a throttled tab still
    // lands where it should instead of crawling there.
    const dt = Math.min(1, (now - last) / 1000);
    last = now;

    // If the machine cannot hold the frame rate, trade resolution for it.
    if (dt < 0.1 && budget) {
      slowSum += dt;
      if (++slowN === 90) {
        if (slowSum / slowN > 0.0215) budget = gl.cheaper();
        slowSum = 0;
        slowN = 0;
      }
    }

    const y = window.scrollY;
    // A jump (anchor link, deep link, restored position) is not a move to animate through.
    if (Math.abs(y - sm) > vh * 3) sm = y;
    sm += (y - sm) * (1 - Math.exp(-dt * 6.5));
    if (Math.abs(y - sm) < 0.05) sm = y;
    const k = 1 - Math.exp(-dt * 3.2);
    px += (tx - px) * k;
    py += (ty - py) * k;
    intro += (0 - intro) * (1 - Math.exp(-dt * 1.6));

    // Which stretch of the dolly track are we on, and how far along it.
    const n = world.keys.length;
    let focus = world.df;
    let seg = 0;
    if (n > 0) {
      while (seg < n - 2 && sm >= anchors[seg + 1]) seg++;
      const a = world.keys[seg];
      const b = world.keys[Math.min(n - 1, seg + 1)];
      const t = n > 1 ? clamp01((sm - anchors[seg]) / Math.max(1, anchors[seg + 1] - anchors[seg])) : 0;
      // Never fully at rest: even a held frame keeps a slow push-in.
      const e = 0.36 * t + 0.64 * smoother(t);
      const u = world.df / 7.8;
      const camX = mix(a.x, b.x, e);
      const camY = mix(a.y, b.y, e);
      const camZ = mix(a.z, b.z, e) + intro * 2.6 * u;

      // Focus follows the subject; between two subjects it racks from one to
      // the next while the first is still sliding past the lens.
      const da = a.plane >= 0 ? camZ - world.planes[a.plane].z : a.focus;
      const db = b.plane >= 0 ? camZ - world.planes[b.plane].z : b.focus;
      focus =
        a.plane === b.plane && a.plane >= 0 ? da : mix(Math.max(da, 0.3 * world.df), db, smooth(0.26, 0.6, t));

      if (count++ % 20 === 0) requestNear(seg);
      view.camX = camX;
      view.camY = camY;
      view.camZ = camZ;
      view.focus = focus;
      view.time = (now - t0) / 1000;
      view.dt = dt;
      view.px = px;
      view.py = py;
      gl.render(view);
    }

    // DOM layers. Transforms and opacity only.
    for (const d of drifts) {
      const h = (sm - d.top) / vh;
      if (h < -1.3 || h > 1.3) continue;
      const dy = (-(sm - d.top) * d.k).toFixed(1);
      if (dy !== d.y) d.el.style.transform = `translate3d(0, ${(d.y = dy)}px, 0)`;
      if (d.fade) {
        const dOp = (1 - smooth(d.fade[0], d.fade[1], h)).toFixed(3);
        if (dOp !== d.o) d.el.style.opacity = d.o = dOp;
      }
    }
    for (let i = 0; i < stops.length; i++) {
      const s = stops[i];
      if (!s.text) continue;
      const q = (sm - anchors[i]) / vh;
      if (q < -1.5 || q > 1.5) continue;
      // The text leaves over half the way to the neighbouring stop.
      const other = q < 0 ? anchors[i - 1] : anchors[i + 1];
      const half = other === undefined ? 0.75 : Math.min(0.75, Math.max(0.3, Math.abs(other - anchors[i]) / vh / 2));
      const o = 1 - smooth(0.45 * half, 0.93 * half, Math.abs(q));
      const ty = (-q * 44).toFixed(1);
      if (ty !== s.y) s.text.style.transform = `translate3d(0, ${(s.y = ty)}px, 0)`;
      const op = o.toFixed(3);
      if (op !== s.o) {
        s.text.style.opacity = s.o = op;
        s.text.style.pointerEvents = o < 0.05 ? "none" : "";
      }
      if (!s.shown && Math.abs(q) < 0.75 * half) {
        s.shown = true;
        for (const line of s.lines) line.dataset.in = "";
      }
    }
    if (railMark) {
      const ry = (clamp01(sm / end) * railH).toFixed(1);
      if (ry !== railY) railMark.style.transform = `translate3d(0, ${(railY = ry)}px, 0)`;
    }

    // Lens readout: which subject is held, and how far the focus is. It shows
    // only while something is held sharp, so it never sits on flowing text,
    // and it bows out at the foot of the page.
    if (hud) {
      let best = -1;
      let bestF = 0.5;
      for (let i = 0; i < n; i++) {
        const plane = world.keys[i].plane;
        // Held stops, and an opening with a subject (and a label) of its own.
        if (plane < 0 || stops[i].mode === "pass" || !stops[i].label) continue;
        const f = gl.focusOf(plane);
        if (f > bestF) {
          bestF = f;
          best = i;
        }
      }
      const sharp = best >= 0 && stops[best].label ? smooth(0.5, 0.9, bestF) : 0;
      const ho = (sharp * (1 - smooth(end - vh * 0.6, end - vh * 0.15, sm))).toFixed(3);
      if (ho !== hudO) hud.style.opacity = hudO = ho;
      if (best >= 0 && stops[best].label) {
        const A = stops[best].label;
        const B = `${((focus / world.df) * 2.4).toFixed(2)} m`;
        if (hudSubject && A !== hudA) hudSubject.textContent = hudA = A;
        if (hudFocus && B !== hudB) hudFocus.textContent = hudB = B;
      }
    }
  };

  const start = () => {
    if (raf) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };
  const onVisibility = () => (document.hidden ? stop() : start());

  // A lost context usually comes back (the GPU process restarted): wait for
  // it. If it does not, the still layout takes over for good.
  let lostTimer = 0;
  const giveUp = () => {
    // A hidden tab may not get its context back until it is shown again.
    if (document.hidden) {
      lostTimer = window.setTimeout(giveUp, 4000);
      return;
    }
    failed = true;
    sync();
  };
  const onLost = (e: Event) => {
    e.preventDefault();
    stop();
    window.clearTimeout(lostTimer);
    lostTimer = window.setTimeout(giveUp, 4000);
  };
  const onRestored = () => {
    window.clearTimeout(lostTimer);
    dirty = true;
    measure();
    if (!document.hidden) start();
  };

  // A link inside a stop whose text has faded out: bring its stop to rest
  // first, so focus is never on something invisible.
  // Keyboard focus only: a mouse press focuses too, and moving the page under
  // the pointer would make the click land elsewhere.
  let focusTimer = 0;
  const onFocus = (e: FocusEvent) => {
    const target = e.target as HTMLElement;
    const el = target.closest?.<HTMLElement>("[data-stop-text]");
    if (!el || !target.matches(":focus-visible")) return;
    const i = stops.findIndex((s) => s.text === el);
    if (i < 0) return;
    // After the browser's own scroll-into-view, which follows this event.
    window.clearTimeout(focusTimer);
    focusTimer = window.setTimeout(() => {
      if (over || Math.abs(window.scrollY - anchors[i]) < vh * 0.25) return;
      window.scrollTo({ top: anchors[i], behavior: "instant" });
    }, 0);
  };

  // Stops or planes added, removed or re-declared after mount (a section that
  // renders on the client, Fast Refresh while building): read the page again.
  let rescanTimer = 0;
  const declares = (node: Node) =>
    node instanceof Element && (node.matches(DECLARED) || node.querySelector(DECLARED) !== null);
  const mo = new MutationObserver((records) => {
    const changed = records.some((r) =>
      r.type === "attributes" ? true : [...r.addedNodes, ...r.removedNodes].some(declares)
    );
    if (!changed) return;
    window.clearTimeout(rescanTimer);
    rescanTimer = window.setTimeout(() => rescan?.(), 60);
  });
  mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: DECLARATIONS });

  const ro = new ResizeObserver(measure);
  ro.observe(root);
  window.addEventListener("resize", measure);
  window.addEventListener("pointermove", onPointer, { passive: true });
  document.documentElement.addEventListener("pointerleave", onLeave);
  document.addEventListener("visibilitychange", onVisibility);
  target.addEventListener("webglcontextlost", onLost);
  target.addEventListener("webglcontextrestored", onRestored);
  root.addEventListener("focusin", onFocus);

  scan();
  measure();
  // Open on the frame the page was loaded at, not on a move toward it.
  sm = window.scrollY;
  requestNear(Math.max(0, anchors.findIndex((a) => a > sm) - 1));
  rescan = () => {
    scan();
    measure();
  };
  if (gl.lost()) lostTimer = window.setTimeout(giveUp, 4000);
  if (!document.hidden) start();

  return () => {
    over = true;
    stop();
    rescan = null;
    window.clearTimeout(rescanTimer);
    window.clearTimeout(lostTimer);
    window.clearTimeout(focusTimer);
    mo.disconnect();
    ro.disconnect();
    window.removeEventListener("resize", measure);
    window.removeEventListener("pointermove", onPointer);
    document.documentElement.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("visibilitychange", onVisibility);
    target.removeEventListener("webglcontextlost", onLost);
    target.removeEventListener("webglcontextrestored", onRestored);
    root.removeEventListener("focusin", onFocus);
    gl.setWorld(buildWorld(1, false, []));
    gl.clear();
    if (rail) rail.textContent = "";
    if (hud) hud.style.opacity = "";
    for (const s of stops) {
      for (const line of s.lines) delete line.dataset.in;
      if (!s.text) continue;
      s.text.style.transform = "";
      s.text.style.opacity = "";
      s.text.style.pointerEvents = "";
    }
    for (const d of drifts) {
      d.el.style.transform = "";
      d.el.style.opacity = "";
    }
  };
}
