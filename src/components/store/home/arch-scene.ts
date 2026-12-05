import {
  ACESFilmicToneMapping,
  AmbientLight,
  Box3,
  CanvasTexture,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Raycaster,
  Vector2,
  Scene,
  Shape,
  ShapeGeometry,
  ShadowMaterial,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { ARCH_PIECES, type ArchPiece } from "./arch-pieces";

/**
 * Home hero 3D set. The niche and podium come from Blender (scripts/blender/hero-stage.py exports public/hero/set.glb
 * and bakes its light into public/hero/bake-*.webp). The plaster parts draw unlit from their baked textures; the
 * shadows the set casts on the wall and floor are baked too, as black-with-alpha planes over the CSS wall and floor.
 * The podium (brushed pewter plinth with a metal lip, flush smoked-glass bay, charcoal turntable) is lit live, and
 * only the turntable turns.
 *
 * The pieces (meshopt GLBs listed in arch-pieces.ts) float over the platter, cast a real shadow on it and on the back
 * of the niche, and take turns: `show(i)` slides the current one out and spins the next one in. The first piece loads
 * first, the rest one by one in the background, each also rendered once small for the preview cards (`onThumb`).
 *
 * Camera: fov 35 at (0, 1.2, 4.5) looking at the wall, the set at z = -2. The frame is shifted and sized (view offset
 * and fov) so that the stage box of the render script (x -1..1, y 2.52..-0.08 on the wall) lands exactly on the
 * page's `.hero-stage` element, so the still behind the canvas lines up. The camera and the set never move: a drag
 * that starts on the piece (mouse, pen or a sideways touch on `opts.pad`) turns only the piece about its vertical
 * axis, with damping and inertia; it rests at a three-quarter turn (`REST_YAW`) and returns there when it is swapped.
 * The CSS floor line sits where the wall meets the floor, through `--floor-y`. Loaded only on the client, after the page is idle, never under reduced motion.
 * Renders only while on screen and the tab is visible.
 */
export type ArchScene = { show: (index: number) => void; dispose: () => void };

const WALL_Z = -2;
const CAM_Y = 1.2;
const CAM_Z = 4.5;
const DIST = CAM_Z - WALL_Z;
const STAGE_H = 2.6;
const STAGE_TOP = 2.52;
/** Platter centre (front of the wall) and top, and where the piece floats, from the render script. */
const PLATTER_Z = WALL_Z + 0.66;
const PLATTER_TOP = 0.38;
const PIECE_Y = 1.25;
/** World size of a piece: its `fit` scaled, capped so a long piece (the sneaker) never reaches back into the wall. */
const pieceScale = (p: ArchPiece) => Math.min(p.fit * 0.44, 1.2) / p.fit;
const NICHE = { w: 1.18, h: 2.35, back: WALL_Z - 0.34 };
const BAKED = ["niche", "frame", "step", "track", "keystone"] as const;
/** Tint on the baked plaster (linear): the moulding's lit face sits just above the CSS wall colour (#D4CEC1), and
 * the recess (niche and its back rim) reads as the darker stone (#BEB7AA). */
const PLASTER_TINT: Record<"light" | "dark", { face: [number, number, number]; recess: [number, number, number] }> = {
  light: { face: [0.76, 0.75, 0.73], recess: [0.61, 0.6, 0.585] },
  dark: { face: [0.36, 0.35, 0.36], recess: [0.36, 0.35, 0.36] },
};
const plasterTint = (name: string, t: "light" | "dark") => PLASTER_TINT[t][name === "niche" || name === "track" ? "recess" : "face"];
/** Light levels per theme: the dark wall wants dimmer metal and a softer key. */
const LIGHT = { light: { env: 0.6, key: 2.2, fill: 0.5 }, dark: { env: 0.35, key: 1.3, fill: 0.25 } };
/** Resting turn of the piece: a slight three-quarter view (about 18 degrees). */
const REST_YAW = 0.31;
/** The rig's base yaw: each piece's own `yaw` in arch-pieces.ts already faces it to the camera through this. */
const RIG_YAW = -1.05;

/** The model ships as a pair side by side; keep the left shoe so the arch shows one. */
function keepLeftShoe(root: Object3D) {
  root.updateMatrixWorld(true);
  const box = new Box3().setFromObject(root);
  const cx = (box.min.x + box.max.x) / 2;
  const v = new Vector3();
  root.traverse((o) => {
    if (!(o instanceof Mesh) || !o.geometry.index) return;
    const pos = o.geometry.attributes.position;
    const idx = o.geometry.index;
    const keep: number[] = [];
    for (let i = 0; i < idx.count; i += 3) {
      let sx = 0;
      for (let k = 0; k < 3; k++) sx += v.fromBufferAttribute(pos, idx.getX(i + k)).applyMatrix4(o.matrixWorld).x;
      if (sx / 3 < cx) keep.push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
    }
    o.geometry.setIndex(keep);
    o.geometry = o.geometry.toNonIndexed();
    o.geometry.computeBoundingBox();
    o.geometry.computeBoundingSphere();
  });
}

/** A machined sheen for the platter: a faint turning sector in the roughness, so its slow spin catches the light. */
function platterSheen() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createConicGradient(0, 128, 128);
    g.addColorStop(0, "#5a5a5a");
    g.addColorStop(0.18, "#2a2a2a");
    g.addColorStop(0.5, "#4a4a4a");
    g.addColorStop(0.72, "#262626");
    g.addColorStop(1, "#5a5a5a");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    // Fine concentric turning marks.
    ctx.strokeStyle = "rgba(255,255,255,0.05)";
    for (let r = 6; r < 128; r += 3) {
      ctx.beginPath();
      ctx.arc(128, 128, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  return new CanvasTexture(c);
}

/** The niche's back wall as an arch, to catch the piece's shadow. */
function archShape(w: number, h: number) {
  const r = w / 2;
  const s = new Shape();
  s.moveTo(-r, 0);
  s.lineTo(-r, h - r);
  s.absarc(0, h - r, r, Math.PI, 0, true);
  s.lineTo(r, 0);
  s.lineTo(-r, 0);
  return new ShapeGeometry(s, 48);
}

const isDark = () => document.documentElement.classList.contains("dark");

export async function mountArchScene(
  host: HTMLElement,
  opts: { stage: HTMLElement; pad: HTMLElement; onReady: () => void; onThumb?: (index: number, url: string) => void },
): Promise<ArchScene> {
  const stageBox = opts.stage.querySelector<HTMLElement>(".hero-stage");
  if (!stageBox) throw new Error("hero stage missing");

  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.02).texture;
  scene.environment = envTexture;
  scene.environmentIntensity = 0.85;

  const camera = new PerspectiveCamera(35, 1, 0.1, 60);
  camera.position.set(0, CAM_Y, CAM_Z);

  // Warm-white key from the upper left (the same position as the baked key in hero-stage.py; casts the piece's soft
  // shadow down-right onto the platter), a faint rim from the back right for the edges of the piece and the podium, and
  // a warm taupe fill (#CFC8BA).
  const key = new DirectionalLight(0xfff6e8, 2.2);
  key.position.set(-5, 7, 5);
  key.target.position.set(0, PLATTER_TOP, PLATTER_Z);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 8;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, top: 1.8, bottom: -1.4, near: 4, far: 17 });
  const rim = new DirectionalLight(0xf3eee4, 0.9);
  rim.position.set(3, 3, WALL_Z - 1.5);
  const fill = new HemisphereLight(0xcfc8ba, 0xa89b84, 0.5);
  scene.add(key, key.target, rim, fill, new AmbientLight(0xcfc8ba, 0.12));

  // ---- the set ----
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const texLoader = new TextureLoader();
  const loadTex = async (url: string) => {
    const t = await texLoader.loadAsync(url);
    t.flipY = false;
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  const theme = (): "light" | "dark" => (isDark() ? "dark" : "light");
  const [setGltf, wallShadow, floorShadow, ...plaster] = await Promise.all([
    loader.loadAsync("/hero/set.glb"),
    loadTex("/hero/bake-wall_shadow.webp"),
    loadTex("/hero/bake-floor_shadow.webp"),
    ...BAKED.map((n) => loadTex(`/hero/bake-${n}-${theme()}.webp`)),
  ]);
  const set = setGltf.scene;
  set.position.z = WALL_Z;
  const textures: Texture[] = [wallShadow, floorShadow, ...plaster];
  const plasterMats = new Map<string, MeshBasicMaterial>();
  const metal = {
    // Darker brushed pewter / warm gunmetal plinth.
    base: new MeshPhysicalMaterial({ color: 0x8f8b83, metalness: 0.85, roughness: 0.28, envMapIntensity: 0.5 }),
    // Smoked glass in the flush front bay, over a dark backing wall.
    drum: new MeshPhysicalMaterial({ color: 0x141618, metalness: 0, roughness: 0.08, transmission: 0.45, ior: 1.5, thickness: 0.4, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.4 }),
    core: new MeshPhysicalMaterial({ color: 0x0e0f10, metalness: 0.3, roughness: 0.45, envMapIntensity: 0.3 }),
    // The thin metal lip along the plinth's bottom edge.
    bright: new MeshPhysicalMaterial({ color: 0xa8a49c, metalness: 0.9, roughness: 0.22 }),
    // Matte charcoal turntable.
    platter: new MeshPhysicalMaterial({ color: 0x18191b, metalness: 0.15, roughness: 0.35, envMapIntensity: 0.3 }),
  };
  const sheen = platterSheen();
  metal.platter.roughnessMap = sheen;
  textures.push(sheen);
  let platter: Object3D | null = null;
  set.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const name = o.name;
    const old = o.material as Material;
    if (name === "wall_shadow" || name === "floor_shadow") {
      o.material = new MeshBasicMaterial({ map: name === "wall_shadow" ? wallShadow : floorShadow, transparent: true, depthWrite: false, toneMapped: false });
      o.renderOrder = -1;
    } else if ((BAKED as readonly string[]).includes(name)) {
      const m = new MeshBasicMaterial({ map: plaster[BAKED.indexOf(name as (typeof BAKED)[number])], toneMapped: false });
      m.color.setRGB(...plasterTint(name, theme()));
      plasterMats.set(name, m);
      o.material = m;
    } else {
      o.material =
        name === "base" ? metal.base
        : name === "drum" ? metal.drum
        : name === "drum_core" ? metal.core
        : name === "platter" ? metal.platter
        : metal.bright;
      o.receiveShadow = name === "platter" || name === "base";
      if (name === "platter") platter = o;
    }
    old.dispose();
  });
  scene.add(set);

  function setLights(t: "light" | "dark") {
    scene.environmentIntensity = LIGHT[t].env;
    key.intensity = LIGHT[t].key;
    fill.intensity = LIGHT[t].fill;
  }
  setLights(theme());

  // The piece's shadow on the back of the niche.
  const backShadow = new Mesh(archShape(NICHE.w, NICHE.h), new ShadowMaterial({ opacity: 0.22, color: 0x2a1c10, side: DoubleSide }));
  backShadow.position.z = NICHE.back;
  backShadow.receiveShadow = true;
  scene.add(backShadow);

  // Dark mode swaps the plaster textures (fetched the first time they are needed).
  if (theme() === "dark") (backShadow.material as ShadowMaterial).opacity = 0.4;
  const themed = new Map<string, Texture[]>([[theme(), plaster]]);
  let shownTheme = theme();
  async function applyTheme() {
    const t = theme();
    if (t === shownTheme) return;
    shownTheme = t;
    let pack = themed.get(t);
    if (!pack) {
      pack = await Promise.all(BAKED.map((n) => loadTex(`/hero/bake-${n}-${t}.webp`)));
      themed.set(t, pack);
      textures.push(...pack);
    }
    if (disposed || shownTheme !== t) return;
    const maps = pack;
    BAKED.forEach((n, i) => {
      const m = plasterMats.get(n);
      if (m) {
        m.map = maps[i]!;
        m.color.setRGB(...plasterTint(n, t));
        m.needsUpdate = true;
      }
    });
    (backShadow.material as ShadowMaterial).opacity = t === "dark" ? 0.4 : 0.22;
    setLights(t);
    loop();
  }
  const themeWatch = new MutationObserver(() => void applyTheme());
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  // ---- thumbnails: each piece rendered once, small and transparent, through the same renderer ----
  const thumbScene = new Scene();
  thumbScene.environment = envTexture;
  const tk = new DirectionalLight(0xffe2bd, 1.7);
  tk.position.set(-4, 5, 6);
  const tr = new DirectionalLight(0xdde7ff, 1.2);
  tr.position.set(4, 3, -5);
  thumbScene.add(tk, tr, new HemisphereLight(0xfff6ea, 0xc9a77a, 0.6));
  const thumbCam = new PerspectiveCamera(30, 1, 0.1, 100);
  thumbCam.position.set(0, 0.2, 8.6);
  thumbCam.lookAt(0, 0, 0);
  const thumbHold = new Group();
  thumbHold.rotation.set(0.12, -0.75, 0);
  thumbScene.add(thumbHold);
  function snapshot(i: number, piece: Group) {
    if (!opts.onThumb) return;
    const w = host.clientWidth;
    const h = host.clientHeight;
    thumbHold.add(piece);
    renderer.shadowMap.enabled = false;
    renderer.setSize(192, 192, false);
    renderer.render(thumbScene, thumbCam);
    const url = renderer.domElement.toDataURL("image/webp", 0.85);
    thumbHold.remove(piece);
    renderer.shadowMap.enabled = true;
    if (w && h) renderer.setSize(w, h, false);
    if (!disposed && w && h) renderer.render(scene, camera);
    opts.onThumb(i, url);
  }

  // ---- pieces ----
  const loaded: Group[] = [];
  /** Loads a piece and wraps it centred, fitted to `fit` units and turned to its resting yaw. A `fabric` piece gets a
   * satin-matte finish instead of its baked metal/roughness maps, and with `mono` its colours are flattened to a dark
   * monochrome, so a bright badge on a black jacket reads as a dark one. */
  async function build(i: number, p: ArchPiece): Promise<Group> {
    const gltf = await loader.loadAsync(p.model);
    if (p.keepLeft) keepLeftShoe(gltf.scene);
    const turn = new Group();
    turn.add(gltf.scene);
    turn.rotation.y = p.yaw;
    turn.updateMatrixWorld(true);
    const b = new Box3().setFromObject(turn);
    const size = b.getSize(new Vector3());
    turn.position.sub(b.getCenter(new Vector3()));
    const piece = new Group();
    piece.add(turn);
    piece.scale.setScalar(p.fit / Math.max(size.x, size.y, size.z));
    turn.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      if (o.material instanceof MeshStandardMaterial && p.fabric) {
        const m = o.material;
        m.roughness = p.fabric.roughness;
        m.metalness = p.fabric.metalness;
        m.roughnessMap = null;
        m.metalnessMap = null;
        if (p.fabric.mono) {
          m.onBeforeCompile = (sh) => {
            sh.fragmentShader = sh.fragmentShader.replace(
              "#include <map_fragment>",
              `#include <map_fragment>
              float lum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
              diffuseColor.rgb = vec3(lum < 0.08 ? lum : 0.08 + (lum - 0.08) * 0.06) * 0.8;`,
            );
          };
        }
        m.needsUpdate = true;
      }
      if (o.material instanceof MeshStandardMaterial && p.dropEmissive) {
        o.material.roughness = 0.62;
        o.material.metalness = 0;
        o.material.emissive.set(0x000000);
        o.material.emissiveMap = null;
      }
    });
    loaded.push(piece);
    if (!disposed) snapshot(i, piece);
    return piece;
  }
  const cache = new Map<number, Promise<Group>>();
  const get = (i: number) => {
    let p = cache.get(i);
    if (!p) {
      p = build(i, ARCH_PIECES[i]!);
      cache.set(i, p);
    }
    return p;
  };

  let disposed = false;
  const rig = new Group();
  rig.position.set(0, PIECE_Y, PLATTER_Z);
  rig.add(await get(0));
  scene.add(rig);

  host.append(renderer.domElement);
  renderer.domElement.setAttribute("aria-hidden", "true");

  // ---- camera fitted to the page's stage box ----
  let unit = 0.005; // world units per CSS pixel on the wall plane
  const resize = () => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    const hr = host.getBoundingClientRect();
    const sr = stageBox.getBoundingClientRect();
    if (!sr.height) return;
    renderer.setSize(w, h, false);
    unit = STAGE_H / sr.height;
    camera.aspect = w / h;
    camera.fov = (2 * Math.atan((h * unit) / 2 / DIST) * 180) / Math.PI;
    // The camera looks level at y = CAM_Y; shift the frame so the stage box's centre lands on the element's centre.
    const sx = sr.left + sr.width / 2 - hr.left;
    const sy = sr.top + sr.height / 2 - hr.top;
    const above = (STAGE_TOP - STAGE_H / 2 - CAM_Y) / unit;
    camera.setViewOffset(w, h, w / 2 - sx, h / 2 - above - sy, w, h);
    camera.updateProjectionMatrix();
    syncFloor();
    loop();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  ro.observe(stageBox);

  // ---- drag to turn the piece (the camera and the set stay put) ----
  // A drag counts only when it starts on the piece: the ray from the pointer must hit the piece's own meshes (a cheap
  // bounds test first; hovering only uses that, for the grab cursor). Mouse and pen
  // turn it at once; touch too, sideways only (`touch-action: pan-y` leaves vertical swipes to scroll the page).
  const ray = new Raycaster();
  const ndc = new Vector2();
  const hitBox = new Box3();
  const pad = opts.pad;
  pad.style.touchAction = "pan-y";
  let dragId: number | null = null;
  let dragX = 0;
  let dragT = 0;
  let yaw = 0; // turn added by the visitor, eased toward `yawTo`
  let yawTo = 0;
  let yawVel = 0; // radians per second, carried on after release
  const YAW_PER_PX = 0.012;
  function onPiece(e: PointerEvent, exact: boolean) {
    const r = host.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    rig.updateMatrixWorld(true);
    hitBox.setFromObject(rig);
    if (hitBox.isEmpty() || !ray.ray.intersectsBox(hitBox)) return false;
    return !exact || ray.intersectObject(rig, true).length > 0;
  }
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || !onPiece(e, true)) return;
    dragId = e.pointerId;
    dragX = e.clientX;
    dragT = performance.now();
    yawVel = 0;
    pad.setPointerCapture(e.pointerId);
    pad.dataset.dragging = "true";
    loop();
  };
  const onMove = (e: PointerEvent) => {
    if (dragId === null) {
      if (e.pointerType === "mouse") pad.dataset.over = onPiece(e, false) ? "true" : "false";
      return;
    }
    if (e.pointerId !== dragId) return;
    const now = performance.now();
    const d = (e.clientX - dragX) * YAW_PER_PX;
    const dt = Math.max(1, now - dragT) / 1000;
    yawTo += d;
    yawVel = yawVel * 0.6 + (d / dt) * 0.4;
    dragX = e.clientX;
    dragT = now;
    loop();
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== dragId) return;
    dragId = null;
    if (performance.now() - dragT > 80) yawVel = 0; // held still before letting go: no fling
    yawVel = Math.max(-9, Math.min(9, yawVel));
    delete pad.dataset.dragging;
    loop();
  };
  pad.addEventListener("pointerdown", onDown);
  pad.addEventListener("pointermove", onMove);
  pad.addEventListener("pointerup", onUp);
  pad.addEventListener("pointercancel", onUp);

  // The CSS floor line: project where the wall meets the floor.
  const floorPt = new Vector3();
  let floorY = -1;
  function syncFloor() {
    floorPt.set(0, 0, WALL_Z).project(camera);
    const hr = host.getBoundingClientRect();
    const sr = stageBox!.getBoundingClientRect();
    const y = Math.round(((1 - floorPt.y) / 2) * hr.height + hr.top - sr.top);
    if (y !== floorY) {
      floorY = y;
      stageBox!.style.setProperty("--floor-y", `${y}px`);
    }
  }

  let visible = true;
  const io = new IntersectionObserver(
    ([en]) => {
      visible = Boolean(en?.isIntersecting);
      if (visible) loop();
    },
    { rootMargin: "100px" },
  );
  io.observe(host);
  const onVisibility = () => {
    if (!document.hidden) loop();
  };
  document.addEventListener("visibilitychange", onVisibility);
  const onScroll = () => loop();
  window.addEventListener("scroll", onScroll, { passive: true });

  let raf = 0;
  let running = false;
  let last = performance.now();
  const start = performance.now();
  // Piece swap: `want` is the piece asked for; once loaded it becomes `next`. The current one slides out to the left
  // and shrinks, then the next one glides in from the right, spinning onto the platter.
  let cur = 0;
  let want = 0;
  let next: { i: number; piece: Group } | null = null;
  let phase: "rest" | "out" | "in" = "rest";
  let curScale = pieceScale(ARCH_PIECES[0]!);
  let swapT = 0;
  const easeIn = (x: number) => x * x * x;
  const easeOut = (x: number) => 1 - (1 - x) ** 3;
  function show(i: number) {
    want = i;
    get(i)
      .then((piece) => {
        if (disposed || want !== i || (i === cur && !next)) return;
        next = { i, piece };
        if (phase !== "out") {
          phase = "out";
          swapT = 0;
        }
        loop();
      })
      .catch(() => {
        /* A piece that fails to load is skipped; the current one stays. */
      });
  }
  function frame(now: number) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = (now - start) / 1000;
    // The visitor's turn: eased toward where the drag put it, then coasting on and slowing after a fling.
    if (dragId === null && yawVel !== 0) {
      yawTo += yawVel * dt;
      yawVel *= Math.exp(-dt * 3.2);
      if (Math.abs(yawVel) < 0.02) yawVel = 0;
    }
    yaw += (yawTo - yaw) * Math.min(1, dt * 12);

    let slide = 0;
    let sc = 1;
    let spin = 0;
    if (phase === "out") {
      swapT = Math.min(1, swapT + dt / 0.35);
      const e = easeIn(swapT);
      slide = -0.9 * e;
      sc = 1 - e;
      spin = e * 1.4;
      if (swapT >= 1 && next) {
        rig.clear();
        rig.add(next.piece);
        cur = next.i;
        curScale = pieceScale(ARCH_PIECES[cur]!);
        // A new piece comes in at the resting turn.
        yaw = yawTo = 0;
        yawVel = 0;
        next = null;
        phase = "in";
        swapT = 0;
      }
    } else if (phase === "in") {
      swapT = Math.min(1, swapT + dt / 0.75);
      const e = easeOut(swapT);
      slide = 0.9 * (1 - e);
      sc = e;
      spin = -(1 - e) * Math.PI * 1.5;
      if (swapT >= 1) phase = "rest";
    }
    rig.scale.setScalar(Math.max(0.001, sc * curScale));
    rig.rotation.y = RIG_YAW + REST_YAW + yaw + spin;
    rig.rotation.x = 0.04;
    rig.rotation.z = 0;
    rig.position.x = slide;
    rig.position.y = PIECE_Y + Math.sin(t * 1.1) * 0.03;
    if (platter) platter.rotation.y = t * 0.15;
    renderer.render(scene, camera);
    if (visible && !document.hidden) raf = requestAnimationFrame(frame);
    else running = false;
  }
  function loop() {
    if (running || disposed) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  resize();
  loop();
  opts.onReady();
  // Warm the other pieces one at a time so a swap rarely waits on the network.
  void ARCH_PIECES.slice(1).reduce<Promise<unknown>>((chain, _, k) => chain.then(() => (disposed ? null : get(k + 1).catch(() => null))), Promise.resolve());

  return {
    show,
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      themeWatch.disconnect();
      pad.removeEventListener("pointerdown", onDown);
      pad.removeEventListener("pointermove", onMove);
      pad.removeEventListener("pointerup", onUp);
      pad.removeEventListener("pointercancel", onUp);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("scroll", onScroll);
      stageBox.style.removeProperty("--floor-y");
      rig.clear();
      for (const piece of loaded) scene.add(piece);
      scene.traverse((o) => {
        if (o instanceof Mesh) {
          o.geometry.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            for (const v of Object.values(m) as unknown[]) if (v instanceof Texture) v.dispose();
            m.dispose();
          }
        }
      });
      for (const tex of textures) tex.dispose();
      envTexture.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
