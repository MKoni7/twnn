import {
  ACESFilmicToneMapping,
  AmbientLight,
  BackSide,
  Box3,
  BoxGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Vector2,
  Scene,
  Shape,
  ShapeGeometry,
  ShadowMaterial,
  SpotLight,
  SRGBColorSpace,
  Texture,
  Vector3,
  VSMShadowMap,
  WebGLRenderer,
  type Material,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { ARCH_PIECES, type ArchPiece } from "./arch-pieces";

/**
 * Home hero 3D set. The niche and podium come from Blender (scripts/blender/hero-stage.py exports public/hero/set.glb,
 * geometry only). Every part gets its PBR material here and is lit live by one key and an ambient fill, the same as
 * the still behind the canvas, so the cross-fade does not jump. The canvas is transparent: the wall and floor are the
 * page's CSS, and invisible shadow catchers put the set's soft shadows on them. The podium is a brushed pewter plinth
 * with a metal lip, a flush curved smoked-glass bay and a charcoal turntable; only the turntable turns.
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
/** Platter centre (front of the wall) and where the piece floats, from the render script. */
const PLATTER_Z = WALL_Z + 0.66;
const PIECE_Y = 1.5;
/** World size of a piece: its `fit` scaled, capped so a long piece (the sneaker) never reaches back into the wall. */
const pieceScale = (p: ArchPiece) => Math.min(p.fit * 0.44, 1.2) / p.fit;
/** Tallest a piece may stand on screen, so a tall piece (the jacket) clears the thumbnail strip below it. */
const MAX_PIECE_H = 1.0;
const NICHE = { w: 1.18, h: 2.35, back: WALL_Z - 0.34 };
/** Bump when the files in public/hero change, so browsers fetch the new set instead of a cached one. */
const ASSET_V = 5;
/** Matte plaster colours (moulding and keystone; recess) per theme: the same values as hero-stage.py. */
const PLASTER = { light: { face: 0xcbc6ba, recess: 0xb3ada2 }, dark: { face: 0x24211e, recess: 0x1d1b18 } };
/** The plaster takes no room reflection: lit by the key and fill alone it matches the still's matte taupe (with
 * reflection on top it washes out to cream, the old reload pop). */
const PLASTER_ENV = 0;
/** Strength of the soft shadows the set casts on the CSS wall and floor. */
const SHADOW = { light: 0.22, dark: 0.4 };
/** Light levels per theme: the dark wall wants dimmer metal and a softer key. */
const LIGHT = { light: { env: 1, key: 1.2, fill: 0.45, rim: 1 }, dark: { env: 0.18, key: 0.9, fill: 0.3, rim: 0.8 } };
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

/** An arch outline (w wide, h tall, standing on y = 0). */
function archPath(w: number, h: number) {
  const r = w / 2;
  const s = new Shape();
  s.moveTo(-r, 0);
  s.lineTo(-r, h - r);
  s.absarc(0, h - r, r, Math.PI, 0, true);
  s.lineTo(r, 0);
  s.lineTo(-r, 0);
  return s;
}

/** The niche's back wall as an arch, to catch the piece's shadow. */
const archShape = (w: number, h: number) => new ShapeGeometry(archPath(w, h), 48);

/**
 * The room the set reflects, like the Blender still's: a warm taupe plaster studio (the wall colour) with a soft
 * warm-white panel at the upper left where the key is, so the pewter and glass pick up the wall's warmth, not grey.
 */
function studioRoom() {
  const room = new Scene();
  const walls = new Mesh(new BoxGeometry(24, 14, 24), new MeshBasicMaterial({ color: 0xd4cec1, side: BackSide }));
  walls.position.y = 5;
  const panel = (w: number, h: number, strength: number, x: number, y: number, z: number) => {
    const m = new MeshBasicMaterial({ color: 0xfff6e8 });
    m.color.multiplyScalar(strength);
    const p = new Mesh(new PlaneGeometry(w, h), m);
    p.position.set(x, y, z);
    p.lookAt(0, 1, 0);
    room.add(p);
  };
  room.add(walls);
  panel(5, 4, 3.2, -6, 7, 6);
  panel(8, 3, 1.1, 0, 11.5, 0);
  return room;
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
  renderer.toneMappingExposure = 0.88;
  renderer.shadowMap.enabled = true;
  // Variance shadows: wide, smooth penumbras like the still's area light (PCF gave a hard band across the recess).
  renderer.shadowMap.type = VSMShadowMap;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.02).texture;
  const studioTexture = pmrem.fromScene(studioRoom(), 0.03).texture;
  scene.environment = studioTexture;
  scene.environmentIntensity = 0.85;

  const camera = new PerspectiveCamera(35, 1, 0.1, 60);
  camera.position.set(0, CAM_Y, CAM_Z);

  // One warm-white key from the upper left (the same position as the key in hero-stage.py), with soft shadows, and a
  // subtle warm ambient fill (#CFC8BA). Nothing in the set is pre-lit, so this is the only light on it; the metal and
  // glass also reflect the warm studio room. Levels are calibrated against the still, so the cross-fade does not jump.
  const key = new DirectionalLight(0xfff6e8, LIGHT.light.key);
  key.position.set(-5, 7, 5);
  key.target.position.set(0, 1, WALL_Z);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 24;
  key.shadow.blurSamples = 25;
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -3.2, right: 3.2, top: 3, bottom: -3, near: 3, far: 20 });
  const fill = new AmbientLight(0xcfc8ba, LIGHT.light.fill);
  scene.add(key, key.target, fill);
  // Rim light from behind and above the piece (to its right), a tight cone on the piece only: it traces the edge of a
  // black garment (hood, shoulders, sleeves) against the wall. No shadow, so the wall does not block it, and lighting
  // from behind leaves the wall's front and the plaster as calibrated against the still.
  const rim = new SpotLight(0xfff8ee, LIGHT.light.rim, 0, 0.15, 0.6, 0);
  rim.position.set(2.5, PIECE_Y + 4.5, PLATTER_Z - 3.5);
  rim.target.position.set(0, PIECE_Y, PLATTER_Z);
  scene.add(rim, rim.target);

  // ---- the set ----
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const theme = (): "light" | "dark" => (isDark() ? "dark" : "light");
  const setGltf = await loader.loadAsync(`/hero/set.glb?v=${ASSET_V}`);
  const set = setGltf.scene;
  set.position.z = WALL_Z;
  // Matte plaster, lit live: the moulding and keystone in warm taupe, the recess a darker limestone.
  const plaster = {
    face: new MeshStandardMaterial({ color: PLASTER[theme()].face, roughness: 0.88, metalness: 0, envMapIntensity: PLASTER_ENV }),
    recess: new MeshStandardMaterial({ color: PLASTER[theme()].recess, roughness: 0.9, metalness: 0, envMapIntensity: PLASTER_ENV }),
  };
  const metal = {
    // Darker brushed pewter / warm gunmetal plinth: rough, and reflecting the warm room, not a bright light, so it
    // reads taupe-pewter as in the still, with no white glare on its corners.
    base: new MeshPhysicalMaterial({ color: 0x8a867e, metalness: 0.78, roughness: 0.36, envMapIntensity: 2.8 }),
    // Curved smoked-glass panel, flush with the front, over a dark metal wall that shows through it. Plain alpha
    // blending: three's transmission pass rendered it solid black here.
    drum: new MeshPhysicalMaterial({ color: 0x15171a, metalness: 0, roughness: 0.08, opacity: 0.8, transparent: true, ior: 1.5, envMapIntensity: 2.5 }),
    core: new MeshPhysicalMaterial({ color: 0x6a645c, metalness: 0.7, roughness: 0.4, envMapIntensity: 1.5 }),
    // The thin metal lip along the plinth's bottom edge.
    lip: new MeshPhysicalMaterial({ color: 0xa09c94, metalness: 0.85, roughness: 0.3, envMapIntensity: 2.4 }),
    // Matte charcoal turntable (no room reflection, so it stays charcoal) in a dark gunmetal edge ring.
    platter: new MeshPhysicalMaterial({ color: 0x141517, metalness: 0.1, roughness: 0.58, envMapIntensity: 0 }),
    rim: new MeshPhysicalMaterial({ color: 0x3a3b3e, metalness: 0.6, roughness: 0.4, envMapIntensity: 0.5 }),
  };
  let platter: Object3D | null = null;
  set.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const name = o.name;
    const old = o.material as Material;
    o.material =
      name === "niche" || name === "track" ? plaster.recess
      : name === "frame" || name === "step" || name === "keystone" ? plaster.face
      : name === "base" ? metal.base
      : name === "base_lip" ? metal.lip
      : name === "drum" ? metal.drum
      : name === "drum_core" ? metal.core
      : name === "platter" ? metal.platter
      : metal.rim;
    o.castShadow = name !== "drum";
    o.receiveShadow = true;
    if (name === "platter") platter = o;
    old.dispose();
  });
  scene.add(set);

  // Invisible shadow catchers: the CSS wall and floor show through everywhere except where the set (or the piece)
  // casts a soft shadow. The wall catcher leaves the niche opening clear; both run far past the canvas, so no edge
  // of them is ever seen.
  const shadowMat = new ShadowMaterial({ opacity: SHADOW[theme()], color: 0x2a1c10 });
  const wallShape = new Shape();
  wallShape.moveTo(-12, 0);
  wallShape.lineTo(12, 0);
  wallShape.lineTo(12, 10);
  wallShape.lineTo(-12, 10);
  wallShape.lineTo(-12, 0);
  wallShape.holes.push(archPath(NICHE.w + 0.01, NICHE.h + 0.005));
  const wallCatch = new Mesh(new ShapeGeometry(wallShape, 48), shadowMat);
  wallCatch.position.z = WALL_Z + 0.001;
  wallCatch.receiveShadow = true;
  // The floor catcher starts a little in front of the wall: seen edge-on at the back, the soft shadow map would
  // otherwise draw a thin dark line across the canvas where floor meets wall.
  const floorCatch = new Mesh(new PlaneGeometry(24, 14), shadowMat);
  floorCatch.rotation.x = -Math.PI / 2;
  floorCatch.position.set(0, 0.001, WALL_Z + 0.1 + 7);
  floorCatch.receiveShadow = true;
  scene.add(wallCatch, floorCatch);

  function setLights(t: "light" | "dark") {
    scene.environmentIntensity = LIGHT[t].env;
    key.intensity = LIGHT[t].key;
    fill.intensity = LIGHT[t].fill;
    rim.intensity = LIGHT[t].rim;
  }
  setLights(theme());

  // The piece's shadow on the back of the niche.
  const backShadow = new Mesh(archShape(NICHE.w, NICHE.h), new ShadowMaterial({ opacity: 0.22, color: 0x2a1c10, side: DoubleSide }));
  backShadow.position.z = NICHE.back;
  backShadow.receiveShadow = true;
  scene.add(backShadow);

  // Dark mode: darker plaster and dimmer light.
  if (theme() === "dark") (backShadow.material as ShadowMaterial).opacity = 0.4;
  let shownTheme = theme();
  function applyTheme() {
    const t = theme();
    if (t === shownTheme) return;
    shownTheme = t;
    plaster.face.color.set(PLASTER[t].face);
    plaster.recess.color.set(PLASTER[t].recess);
    shadowMat.opacity = SHADOW[t];
    (backShadow.material as ShadowMaterial).opacity = t === "dark" ? 0.4 : 0.22;
    setLights(t);
    loop();
  }
  const themeWatch = new MutationObserver(applyTheme);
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
    const fitK = p.fit / Math.max(size.x, size.y, size.z);
    piece.scale.setScalar(fitK * Math.min(1, MAX_PIECE_H / (size.y * fitK * pieceScale(p))));
    turn.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      // Grounded studio contrast: less room reflection than the default.
      if (o.material instanceof MeshStandardMaterial) o.material.envMapIntensity = p.env ?? 0.65;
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
      envTexture.dispose();
      studioTexture.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
