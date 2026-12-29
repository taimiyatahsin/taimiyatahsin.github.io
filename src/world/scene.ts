import {
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector2,
  WebGLRenderer,
} from "three";
import { APERTURE, FOV, type World } from "./layout";
import { PLANE_FRAG, PLANE_VERT } from "./shaders";

export type Frame = {
  camX: number;
  camY: number;
  camZ: number;
  /** Focal distance, world units. */
  focus: number;
  /** Seconds since start, for the idle drift. */
  time: number;
  /** Seconds since the previous frame. */
  dt: number;
  /** Smoothed pointer, -1..1. */
  px: number;
  py: number;
};

/** Where a texture comes from. */
export type Source = { key: string; url: string };

export type DepthScene = {
  /** Declares every texture the page may ask for. Textures no longer listed are freed. */
  setSources(sources: Map<string, Source>): void;
  /** Starts loading (or painting) a texture. Cheap to call again. */
  request(key: string): void;
  /** Frees every loaded texture whose key is not in the set. It loads again on the next request. */
  keep(keys: Set<string>): void;
  setWorld(world: World): void;
  resize(width: number, height: number): void;
  /** Lower the pixel ratio one step. Returns false at the floor. */
  cheaper(): boolean;
  render(frame: Frame): void;
  /** Draws one empty frame (used when the page holds still). */
  clear(): void;
  /** True while the WebGL context is lost. */
  lost(): boolean;
  /** 0..1 for a plane index: how sharply it is held right now. */
  focusOf(plane: number): number;
  dispose(): void;
};

type Entry = {
  mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  id: string;
  source: string | null;
  subject: boolean;
  seed: number;
  base: { x: number; y: number; z: number; rx: number; ry: number; rz: number };
  w: number;
  h: number;
  reveal: number;
  focus: number;
};

type Tex = {
  texture: Texture | null;
  state: "idle" | "loading" | "ready" | "failed";
  w: number;
  h: number;
  /** Failed loads so far: a few are retried (a dropped connection). */
  tries: number;
};

/** Margin around the picture, as a fraction of its height. */
const MARGIN = 0.34;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function createDepthScene(
  canvas: HTMLCanvasElement,
  options: { taps: number; maxDpr: number; accent: string }
): DepthScene {
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, options.maxDpr));
  renderer.outputColorSpace = SRGBColorSpace;

  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.05, 4000);
  const accent = new Color(options.accent);
  const rim = new Color("#eef1f7");
  const loader = new TextureLoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // Shown by a plane until its own texture arrives (the plane is transparent
  // until then, so this is never seen: it only keeps the sampler valid).
  const blank = new DataTexture(new Uint8Array([10, 11, 13, 255]), 1, 1, RGBAFormat);
  blank.needsUpdate = true;

  let sources = new Map<string, Source>();
  const store = new Map<string, Tex>();
  let entries: Entry[] = [];
  let world: World | null = null;
  let disposed = false;

  const prepare = (texture: Texture) => {
    texture.colorSpace = SRGBColorSpace;
    texture.generateMipmaps = true;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.anisotropy = maxAniso;
  };

  /** Hands a finished texture to every plane that shows it. */
  const bind = (key: string) => {
    const tex = store.get(key);
    if (!tex || tex.state !== "ready" || !tex.texture) return;
    for (const e of entries) {
      if (e.source !== key) continue;
      e.mesh.material.uniforms.uMap.value = tex.texture;
      (e.mesh.material.uniforms.uTex.value as Vector2).set(tex.w, tex.h);
    }
  };

  const request = (key: string) => {
    if (disposed) return;
    const source = sources.get(key);
    if (!source) return;
    let tex = store.get(key);
    if (!tex) {
      tex = { texture: null, state: "idle", w: 1440, h: 900, tries: 0 };
      store.set(key, tex);
    }
    if (tex.state !== "idle") return;
    const record = tex;

    record.state = "loading";
    record.texture = loader.load(
      source.url,
      (loaded) => {
        if (disposed || store.get(key) !== record) return void loaded.dispose();
        const image = loaded.image as { width: number; height: number };
        record.w = image.width;
        record.h = image.height;
        record.state = "ready";
        bind(key);
      },
      undefined,
      () => {
        record.texture?.dispose();
        record.texture = null;
        record.state = "failed";
        // Back to idle after a pause: the engine's next request tries again.
        if (++record.tries < 3) window.setTimeout(() => void (record.state === "failed" && (record.state = "idle")), 4000 * record.tries);
      }
    );
    prepare(record.texture);
  };

  const keep = (keys: Set<string>) => {
    for (const [key, tex] of store) {
      if (keys.has(key) || tex.state !== "ready") continue;
      tex.texture?.dispose();
      tex.texture = null;
      tex.state = "idle";
      for (const e of entries) {
        if (e.source !== key) continue;
        e.mesh.material.uniforms.uMap.value = blank;
        e.reveal = 0;
      }
    }
  };

  const setSources = (next: Map<string, Source>) => {
    sources = next;
    for (const [key, tex] of store) {
      if (next.has(key)) continue;
      tex.texture?.dispose();
      store.delete(key);
    }
  };

  const dropEntry = (e: Entry) => {
    scene.remove(e.mesh);
    e.mesh.geometry.dispose();
    e.mesh.material.dispose();
  };

  /**
   * Takes a new layout. A plane that is still there (same id, same size) keeps
   * its mesh, material and fade state and is only moved, so a resize (a phone's
   * address bar sliding away fires one per frame) costs no GPU work and never
   * replays an arrival. Only planes that are new or resized are built.
   */
  const setWorld = (next: World) => {
    const pool = new Map(entries.map((e) => [e.id, e]));
    world = next;
    entries = next.planes.map((p) => {
      const tex = p.source ? store.get(p.source) : undefined;
      const ready = tex?.state === "ready" && tex.texture ? tex : null;
      const old = pool.get(p.id);
      if (old && old.w === p.w && old.h === p.h) {
        pool.delete(p.id);
        if (old.source !== p.source) {
          old.source = p.source;
          old.reveal = 0;
          old.mesh.material.uniforms.uMap.value = ready ? ready.texture : blank;
          if (ready) (old.mesh.material.uniforms.uTex.value as Vector2).set(ready.w, ready.h);
        }
        old.subject = p.subject;
        old.seed = p.seed;
        old.base.x = p.x;
        old.base.y = p.y;
        old.base.z = p.z;
        old.base.rx = p.rx;
        old.base.ry = p.ry;
        old.base.rz = p.rz;
        return old;
      }
      const m = p.h * MARGIN;
      const geometry = new PlaneGeometry(p.w + 2 * m, p.h + 2 * m);
      const material = new ShaderMaterial({
        vertexShader: PLANE_VERT,
        fragmentShader: PLANE_FRAG,
        defines: { TAPS: options.taps },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uMap: { value: ready ? ready.texture : blank },
          uHalf: { value: new Vector2(p.w / 2, p.h / 2) },
          uTex: { value: new Vector2(ready ? ready.w : 1440, ready ? ready.h : 900) },
          uRadius: { value: Math.min(p.w, p.h) * 0.022 },
          uBlur: { value: 0 },
          uDim: { value: 1 },
          uAlpha: { value: 0 },
          uFocus: { value: 0 },
          uSheen: { value: 0 },
          uGlow: { value: 0 },
          uAccent: { value: accent },
          uRim: { value: rim },
        },
      });
      const mesh = new Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.visible = false;
      scene.add(mesh);
      return {
        mesh,
        id: p.id,
        source: p.source,
        subject: p.subject,
        seed: p.seed,
        base: { x: p.x, y: p.y, z: p.z, rx: p.rx, ry: p.ry, rz: p.rz },
        w: p.w,
        h: p.h,
        // A plane rebuilt at a new size keeps its fade state too.
        reveal: old && old.source === p.source ? old.reveal : 0,
        focus: 0,
      };
    });
    // What the new layout no longer has (or has at another size).
    for (const e of pool.values()) dropEntry(e);
  };

  let dprCap = options.maxDpr;
  let size = { w: 1, h: 1 };
  const resize = (width: number, height: number) => {
    size = { w: width, h: height };
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
  };

  const render = (f: Frame) => {
    if (disposed || !world || renderer.getContext().isContextLost()) return;
    const { df, tanH } = world;
    const u = df / 7.8;

    camera.position.set(f.camX + f.px * 0.34 * u, f.camY - f.py * 0.22 * u, f.camZ);
    camera.rotation.set(f.py * 0.012, -f.px * 0.018, 0);

    for (const e of entries) {
      const { mesh, base } = e;
      const d = camera.position.z - base.z;
      // Far ahead or already behind the lens: nothing to draw, nothing to compute.
      if (d <= 0.05 || d > 9 * df) {
        mesh.visible = false;
        e.focus = 0;
        continue;
      }
      const ready = e.source !== null && store.get(e.source)?.state === "ready";
      if (e.reveal < 1 && ready) e.reveal = Math.min(1, e.reveal + f.dt / 1.1);
      const near = smooth(0.1 * df, 0.42 * df, d);
      const far = 1 - smooth(6.5 * df, 9 * df, d);
      const fade = near * far * e.reveal * e.reveal * (3 - 2 * e.reveal);
      if (fade < 0.004) {
        mesh.visible = false;
        e.focus = 0;
        continue;
      }
      mesh.visible = true;
      mesh.renderOrder = -d;
      const uniforms = mesh.material.uniforms;

      // Idle drift: slow, small, different for every plane.
      const t = f.time;
      const bob = Math.sin(t * 0.42 + e.seed) * 0.05 * u;
      const sway = Math.cos(t * 0.31 + e.seed * 1.3) * 0.035 * u;
      mesh.position.set(base.x + sway, base.y + bob, base.z);
      mesh.rotation.set(
        base.rx + f.py * 0.05 + Math.sin(t * 0.27 + e.seed) * 0.008,
        base.ry + f.px * 0.07 + Math.cos(t * 0.23 + e.seed) * 0.012,
        base.rz
      );

      // Thin lens: the circle of confusion on screen, turned into world units
      // on the plane so the shader can blur in its own space.
      const coc = APERTURE * Math.abs(1 - f.focus / d);
      const want = coc * 2 * d * tanH;
      const most = e.h * MARGIN * 0.92;
      const blur = Math.min(want, most);
      // Past what the quad can carry, a plane thins out instead of going
      // hard-edged: very defocused things are faint.
      const thin = want > most ? Math.pow(most / want, 1.4) : 1;
      const sharp = 1 - smooth(0.0012, 0.0045, coc);
      e.focus = sharp * smooth(0.5 * df, 0.8 * df, d);

      // Light falls off behind the focal plane; things closer than it are
      // silhouettes between the lens and the subject.
      const dim =
        d >= f.focus
          ? 1 - 0.5 * smooth(f.focus * 1.04, f.focus + 4.5 * df, d)
          : 0.72 + 0.28 * smooth(0.3 * f.focus, 0.94 * f.focus, d);

      uniforms.uBlur.value = blur;
      uniforms.uDim.value = dim;
      uniforms.uAlpha.value = fade * thin;
      uniforms.uFocus.value = e.subject ? e.focus : 0;
      uniforms.uGlow.value = 0.07 + 0.2 * sharp;
      uniforms.uSheen.value = f.px * 0.9 + Math.sin(t * 0.2 + e.seed) * 0.5;
    }

    renderer.render(scene, camera);
  };

  const clear = () => {
    if (disposed || renderer.getContext().isContextLost()) return;
    renderer.clear();
  };

  const cheaper = () => {
    const now = Math.min(window.devicePixelRatio || 1, dprCap);
    // Below 1 the picture softens, but a slow integrated GPU keeps its frame rate.
    if (now <= 0.75) return false;
    dprCap = Math.max(0.75, now - 0.25);
    resize(size.w, size.h);
    return true;
  };

  const focusOf = (plane: number) => entries[plane]?.focus ?? 0;
  const lost = () => renderer.getContext().isContextLost();

  const dispose = () => {
    disposed = true;
    for (const e of entries) dropEntry(e);
    entries = [];
    for (const tex of store.values()) tex.texture?.dispose();
    store.clear();
    blank.dispose();
    renderer.dispose();
  };

  return { setSources, request, keep, setWorld, resize, cheaper, render, clear, lost, focusOf, dispose };
}
