/**
 * The world: where every plane hangs and where the camera stops.
 * Pure maths, no three.js and no DOM, so it can be rebuilt on every resize.
 *
 * The camera looks down -z and dollies from z = 0 into the negative. One unit
 * of depth is `df`, the distance at which a desktop capture fills its slot of
 * the viewport, so the choreography is the same on every aspect ratio.
 *
 * Nothing here knows what a "project" or a "paper" is. The engine hands over a
 * list of stops read from the DOM (scan() in engine.ts); each stop becomes one camera
 * key, and its planes are placed around the point the camera looks at there.
 */

export const FOV = 38;
/** Circle of confusion at infinity, as a fraction of the viewport height. */
export const APERTURE = 0.017;

export type PlaneKind = "desktop" | "phone" | "portrait" | "paper" | "card";
export type PlaneRole = "subject" | "companion" | "passer" | "decor";
export type StopMode = "open" | "hold" | "pass";

/**
 * Size of each kind in world units. A desktop capture is 4.8 wide; everything
 * else is sized against it. `fit` says which side an `aspect` override keeps.
 */
export const KIND_SIZE: Record<PlaneKind, { w: number; h: number; fit: "w" | "h" }> = {
  desktop: { w: 4.8, h: 3.0, fit: "w" },
  phone: { w: (2.7 * 780) / 1688, h: 2.7, fit: "h" },
  portrait: { w: 2.56, h: 3.2, fit: "h" },
  paper: { w: 2.4, h: 3.4, fit: "h" },
  card: { w: 4.4, h: 2.2, fit: "w" },
};

/** Where a plane sits, as seen from its stop's camera. All optional. */
export type PlaneAt = {
  /** Fraction of the viewport width right of centre (-0.5 is the left edge). */
  x?: number;
  /** Fraction of the viewport height above centre (0.5 is the top edge). */
  y?: number;
  /** Depth in `df` toward the camera from the focal slot: 0 is in focus, 0.5 is halfway to the lens, -1 is one slot behind. */
  z?: number;
};

export type PlaneInput = {
  id: string;
  kind: PlaneKind;
  role: PlaneRole;
  /** Key of the texture source, or null while the plane has nothing to show. */
  source: string | null;
  /** Width over height, when it differs from the kind's own. */
  aspect?: number;
  at?: PlaneAt;
  rx?: number;
  ry?: number;
  rz?: number;
  scale?: number;
  /** Overrides for the phone layout (the subject on top, the type below). Unset fields keep the wide values. */
  phone?: PlaneAt & { scale?: number };
};

export type StopInput = {
  mode: StopMode;
  /** Side of the frame the subject hangs on: 1 right, -1 left. */
  side: 1 | -1;
  /** Multiplier on the depth between this stop and the one before it. */
  gap: number;
  /** Camera distance from the subject, in `df`. 1 fills the slot. */
  distance: number;
  /** Fixed focal distance in `df` for a stop without a subject. */
  focus?: number;
  planes: PlaneInput[];
};

export type PlaneSpec = {
  id: string;
  source: string | null;
  w: number;
  h: number;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  /** True for the plane its stop pulls focus to: it gets the focus brackets. */
  subject: boolean;
  /** Index of the stop that declared it. */
  stop: number;
  /** Seed for the idle drift. */
  seed: number;
};

export type CamKey = {
  x: number;
  y: number;
  z: number;
  /** Plane index held in focus, or -1 to use `focus`. */
  plane: number;
  /** Fixed focal distance (world units) for a key with no subject. */
  focus: number;
};

export type World = {
  df: number;
  tanH: number;
  narrow: boolean;
  planes: PlaneSpec[];
  /** One per stop, in document order. */
  keys: CamKey[];
};

/** Distance from the opening camera to the first subject, in `df`. */
const OPEN_WIDE = 1.22;
const OPEN_NARROW = 1.45;
/** Depth between two subjects, in `df`. The mockup used 2.4, which left an empty beat. */
const GAP = 1.78;
/** How far past a subject the camera pushes for a passage, in `df`. */
const PUSH_THROUGH = 0.66;
/** Depth a passage travels when it follows another passage, in `df`. */
const PASS_STEP = 1.0;
/** Distance from a passage to the subject after it, in `df`. */
const AFTER_PASS = 1.85;

/**
 * @param narrow The phone layout: the subject takes the top of the frame and the type the bottom.
 */
export function buildWorld(aspect: number, narrow: boolean, stops: StopInput[]): World {
  const tanH = Math.tan((FOV * Math.PI) / 360);
  const frac = narrow ? 0.84 : 0.44;
  const desk = KIND_SIZE.desktop;
  const df = Math.max(desk.w / (frac * 2 * tanH * aspect), desk.h / (0.6 * 2 * tanH));
  const visH = (d: number) => 2 * d * tanH;
  const visW = (d: number) => visH(d) * aspect;
  const u = df / 7.8;

  const planes: PlaneSpec[] = [];
  const keys: CamKey[] = [];
  /** Subject plane index per stop, -1 when it has none. */
  const subjectOf: number[] = [];
  /** Keys that look ahead to the next subject: resolved after the loop. */
  const lookAhead: number[] = [];

  // `cursor` is the depth last occupied: a subject, or a camera with no subject.
  let cursor = 0;
  let prev: StopMode | null = null;

  stops.forEach((stop, i) => {
    const s = stop.side;
    const dist = Math.max(0.4, stop.distance) * df;
    const hasSubject = stop.planes.some((p) => p.role === "subject");
    const mode: StopMode = stop.mode === "open" && i > 0 ? "pass" : stop.mode;
    let cam: CamKey;

    if (mode === "open") {
      // Framed like the mockup's hero: the subject high on its side, already
      // sharp. It is the opening's own, or else the first one after it.
      const next = stops[i + 1];
      const ns = hasSubject ? s : next ? next.side : 1;
      const d0 = (narrow ? OPEN_NARROW : OPEN_WIDE) * df;
      cam = narrow
        ? { x: 0, y: -0.1 * visH(d0), z: 0, plane: -1, focus: df }
        : { x: -ns * 0.035 * visW(d0), y: -0.1 * visH(d0), z: 0, plane: -1, focus: df };
      cursor = 0;
      if (!hasSubject) lookAhead.push(i);
    } else if (mode === "hold") {
      let subjectZ: number;
      if (prev === null) subjectZ = -dist;
      else if (prev === "open") subjectZ = cursor - (narrow ? OPEN_NARROW : OPEN_WIDE) * df;
      else if (prev === "hold") subjectZ = cursor - GAP * df * stop.gap;
      else subjectZ = cursor - AFTER_PASS * df * stop.gap;
      cam = { x: 0, y: 0, z: subjectZ + dist, plane: -1, focus: stop.focus ? stop.focus * df : dist };
      cursor = subjectZ;
    } else {
      const z = prev === "hold" ? cursor - PUSH_THROUGH * df : prev === null ? 0 : cursor - PASS_STEP * df * stop.gap;
      // Focus held short, so whatever is still ahead stays a soft shape behind the text.
      cam = { x: 0, y: 0, z, plane: -1, focus: (stop.focus ?? 0.5) * df };
      cursor = z;
    }

    // The slot: the point this stop's camera looks at, `dist` in front of it.
    const slotD = mode === "hold" ? dist : df;
    let subjectIndex = -1;
    let subject: PlaneSpec | null = null;
    let companions = 0;

    stop.planes.forEach((p, j) => {
      const base = KIND_SIZE[p.kind];
      const ph = narrow ? p.phone : undefined;
      const scale = ph?.scale ?? p.scale ?? (p.role === "passer" ? 0.8 : p.role === "companion" && narrow ? 0.78 : 1);
      let w = base.w;
      let h = base.h;
      if (p.aspect && p.aspect > 0) {
        if (base.fit === "w") h = w / p.aspect;
        else w = h * p.aspect;
      }
      w *= scale;
      h *= scale;

      // Defaults by role, in the same terms as `at`.
      let ax = 0;
      let ay = 0;
      let az = 0;
      let rx = 0;
      let ry = 0;
      let rz = 0;
      if (p.role === "subject") {
        const open = mode === "open";
        ax = narrow ? 0 : s * 0.19;
        ay = open ? (narrow ? 0.21 : 0.12) : narrow ? 0.22 : 0.025;
        // A phone's opening frame has the room above the name: the picture comes closer to fill it.
        if (open) az = narrow ? -0.12 : 1 - OPEN_WIDE;
        rx = 0.015;
        ry = -s * (narrow ? 0.09 : 0.17);
        rz = s * 0.012;
      } else if (p.role === "companion") {
        // In front of its subject, standing half out of the frame at the outer
        // lower corner: it overlaps the picture's margin, never its headline.
        const n = companions++;
        az = (0.62 * u * (1 + n * 0.6)) / df;
        // Measured from the subject's own depth (an opening's hangs behind its slot).
        if (subject) az += (slotD - (cam.z - subject.z)) / df;
        const d = slotD - az * df;
        const sw = subject ? subject.w : desk.w;
        const sx = subject ? subject.x - cam.x : 0;
        const sy = subject ? subject.y - cam.y : 0;
        ax = (sx + s * (sw / 2 - (narrow ? 0.3 : 0.28) - n * 0.9)) / visW(d);
        ay = (sy - (narrow ? 0.8 : 0.98) + n * 0.3) / visH(d);
        rx = 0.01;
        ry = -s * (narrow ? 0.05 : 0.1);
        rz = -s * 0.02;
      } else if (p.role === "passer") {
        // Behind the subject on its own side: it fills the frame the subject
        // leaves while the camera pushes through to the next stop.
        az = -0.92;
        ax = s * (narrow ? 0.22 : 0.165);
        ay = -s * 0.115;
        ry = -s * 0.28;
        rz = s * 0.04;
      }

      const at = p.at ?? {};
      ax = ph?.x ?? at.x ?? ax;
      ay = ph?.y ?? at.y ?? ay;
      az = ph?.z ?? at.z ?? az;
      const d = Math.max(0.06 * df, slotD - az * df);
      const spec: PlaneSpec = {
        id: p.id,
        source: p.source,
        w,
        h,
        x: cam.x + ax * visW(d),
        y: cam.y + ay * visH(d),
        z: cam.z - d,
        rx: p.rx ?? rx,
        ry: p.ry ?? ry,
        rz: p.rz ?? rz,
        subject: false,
        stop: i,
        seed: i * 1.7 + j * 4.1,
      };
      if (p.role === "subject" && subjectIndex < 0) {
        spec.subject = true;
        subjectIndex = planes.length;
        subject = spec;
      }
      planes.push(spec);
    });

    if (subjectIndex >= 0) cam.plane = subjectIndex;
    subjectOf.push(subjectIndex);
    keys.push(cam);
    prev = mode;
    if (mode === "open" && subjectIndex >= 0) {
      // An opening with a subject of its own is left like a pinned stop: the
      // camera travels a full gap past that subject to the next one.
      cursor = planes[subjectIndex].z;
      prev = "hold";
    }
  });

  for (const i of lookAhead) {
    for (let k = i + 1; k < keys.length; k++) {
      if (subjectOf[k] >= 0) {
        keys[i].plane = subjectOf[k];
        break;
      }
    }
  }

  return { df, tanH, narrow, planes, keys };
}
