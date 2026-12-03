import {
  ACESFilmicToneMapping,
  AmbientLight,
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Scene,
  SRGBColorSpace,
  Texture,
  TorusGeometry,
  Box3,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { ARCH_PIECES, type ArchPiece } from "./arch-pieces";

/**
 * Home arch 3D pieces (meshopt + WebP GLBs in /public/models, listed in arch-pieces.ts). Loaded only on the client,
 * after the page is idle, and never under reduced motion (the poster image stays instead). The first piece loads
 * first; the rest load one by one in the background. `show(i)` spins the current piece out and the next one in.
 * Floats, tilts toward the pointer, turns when dragged and lifts as the hero scrolls away. Renders only while on
 * screen and the tab is visible.
 *
 * The piece floats over a layered metal podium (steel base with panel lines, dark grooved middle tier, black platter
 * that turns slowly). The arch, wall and floor are drawn in CSS behind the canvas; the podium and piece are fitted to
 * the stage's `.podium-slot` and `.piece-slot` boxes on every resize. Each piece is also rendered once to a small
 * transparent image for the preview cards (`onThumb`).
 */
export type ArchScene = { show: (index: number) => void; dispose: () => void };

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

/** A soft round shadow as a texture, for contact shadows. */
function shadowTexture(rgb: string, alpha: number) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    const gr = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, `rgba(${rgb},${alpha})`);
    gr.addColorStop(0.55, `rgba(${rgb},${alpha * 0.45})`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 128, 128);
  }
  return new CanvasTexture(c);
}

/**
 * Podium, one unit wide (x), standing on y = 0, front at z ≈ 0.31. Returns the group, the platter (which turns) and the
 * platter's top height.
 */
function buildPodium() {
  const steel = new MeshPhysicalMaterial({ color: 0xc4c0b8, metalness: 0.92, roughness: 0.44, clearcoat: 0.15, clearcoatRoughness: 0.5 });
  const steelEdge = new MeshPhysicalMaterial({ color: 0xece8e0, metalness: 1, roughness: 0.16 });
  const darkMetal = new MeshPhysicalMaterial({ color: 0x232326, metalness: 0.85, roughness: 0.3, clearcoat: 0.4, clearcoatRoughness: 0.2 });
  const groove = new MeshStandardMaterial({ color: 0x0a0a0b, metalness: 0.5, roughness: 0.65 });
  const obsidian = new MeshPhysicalMaterial({ color: 0x0a0a0c, metalness: 0.8, roughness: 0.14, clearcoat: 0.6, clearcoatRoughness: 0.08, envMapIntensity: 0.28 });
  const tick = new MeshStandardMaterial({ color: 0x8a857c, metalness: 0.9, roughness: 0.3 });

  const g = new Group();
  const add = (m: Mesh, y: number, x = 0, z = 0) => {
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  // Base: two brushed-steel slabs with a dark recessed seam between them, a vertical panel line and a dark plinth foot.
  const D = 0.62;
  add(new Mesh(new BoxGeometry(0.96, 0.016, D - 0.04), groove), 0.008);
  add(new Mesh(new RoundedBoxGeometry(1, 0.07, D, 4, 0.025), steel), 0.051);
  add(new Mesh(new BoxGeometry(0.975, 0.011, D - 0.025), groove), 0.0915);
  add(new Mesh(new RoundedBoxGeometry(1, 0.06, D, 4, 0.025), steel), 0.127);
  const baseTop = 0.157;
  for (const [x, y, h] of [
    [-0.16, 0.051, 0.07],
    [-0.16, 0.127, 0.06],
    [0.21, 0.051, 0.07],
  ] as const) {
    add(new Mesh(new BoxGeometry(0.0045, h - 0.01, 0.004), groove), y, x, D / 2 + 0.0005);
  }
  // Middle tier: a thick dark-metal drum with grooves, lens-like notches and a bright bevel on its top edge.
  const R = 0.37;
  const H = 0.07;
  add(new Mesh(new CylinderGeometry(R + 0.012, R + 0.02, 0.012, 128), steelEdge), baseTop + 0.006);
  add(new Mesh(new CylinderGeometry(R, R + 0.006, H, 128), darkMetal), baseTop + 0.012 + H / 2);
  for (const y of [0.3, 0.62]) {
    const ring = add(new Mesh(new TorusGeometry(R + 0.004, 0.0035, 8, 160), groove), baseTop + 0.012 + H * y);
    ring.rotation.x = Math.PI / 2;
  }
  const notchGeo = new BoxGeometry(0.035, H * 0.22, 0.012);
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2;
    const n = add(new Mesh(notchGeo, groove), baseTop + 0.012 + H * 0.82, Math.sin(a) * R, Math.cos(a) * R);
    n.rotation.y = a;
  }
  const drumTop = baseTop + 0.012 + H;
  const bevel = add(new Mesh(new TorusGeometry(R - 0.004, 0.0065, 12, 160), steelEdge), drumTop);
  bevel.rotation.x = Math.PI / 2;
  // Top platter: thin obsidian disc with a fine steel rim and engraved ticks, so its slow turn reads.
  const platter = new Group();
  platter.position.y = drumTop + 0.004;
  g.add(platter);
  const P = 0.405;
  const pt = new Mesh(new CylinderGeometry(P, P, 0.022, 160), obsidian);
  pt.position.y = 0.011;
  platter.add(pt);
  const rim = new Mesh(new TorusGeometry(P, 0.004, 10, 180), steelEdge);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.022;
  platter.add(rim);
  const tickGeo = new BoxGeometry(0.0035, 0.002, 0.022);
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * Math.PI * 2;
    const t = new Mesh(tickGeo, tick);
    t.position.set(Math.sin(a) * (P - 0.03), 0.0225, Math.cos(a) * (P - 0.03));
    t.rotation.y = a;
    t.scale.z = k % 6 === 0 ? 1.8 : 1;
    platter.add(t);
  }
  const inner = new Mesh(new TorusGeometry(P * 0.62, 0.0018, 6, 160), tick);
  inner.rotation.x = Math.PI / 2;
  inner.position.y = 0.0225;
  platter.add(inner);

  return { group: g, platter, top: platter.position.y + 0.023 };
}

export async function mountArchScene(
  host: HTMLElement,
  opts: { stage: HTMLElement; onReady: () => void; onThumb?: (index: number, url: string) => void },
): Promise<ArchScene> {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.02).texture;
  scene.environment = envTexture;
  const camera = new PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(0, 0, 11);
  // Three-point light: warm key from the top left, a cooler rim from the back right, a warm bounce from below, and a
  // small warm point near the podium's foot for glints on its metal edges.
  const key = new DirectionalLight(0xffe2bd, 1.7);
  key.position.set(-4, 5, 6);
  const rim = new DirectionalLight(0xdde7ff, 1.2);
  rim.position.set(4, 3, -5);
  const bounce = new HemisphereLight(0xfff6ea, 0xc9a77a, 0.45);
  const glint = new PointLight(0xffd9a8, 5, 6, 2);
  scene.add(key, rim, bounce, glint, new AmbientLight(0xfff1df, 0.15));

  // Soft contact shadows: the podium on the floor, the piece on the platter.
  const footMap = shadowTexture("40,28,16", 0.6);
  const foot = new Mesh(new PlaneGeometry(1.5, 1), new MeshBasicMaterial({ map: footMap, transparent: true, depthWrite: false }));
  foot.rotation.x = -Math.PI / 2;
  foot.position.y = 0.001;
  const shadowMap = shadowTexture("0,0,0", 0.7);
  const shadow = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;

  const podium = buildPodium();
  podium.group.add(foot);
  scene.add(podium.group, shadow);

  /** World position (on the z = 0 plane) and size of a stage element, from the host's layout. */
  const VIEW_H = 2 * 11 * Math.tan((15 * Math.PI) / 180);
  function place(el: Element | null) {
    if (!el) return null;
    const hr = host.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    if (!hr.height) return null;
    const u = VIEW_H / hr.height;
    return {
      x: (er.left + er.width / 2 - (hr.left + hr.width / 2)) * u,
      y: -(er.top + er.height / 2 - (hr.top + hr.height / 2)) * u,
      w: er.width * u,
      h: er.height * u,
    };
  }
  let pieceY = 0;
  let pieceS = 1;
  let platterY = -2;

  // Thumbnails: each piece rendered once, small and transparent, through the same renderer.
  const thumbScene = new Scene();
  thumbScene.environment = envTexture;
  const tk = new DirectionalLight(0xffe2bd, 1.7);
  tk.position.copy(key.position);
  const tr = new DirectionalLight(0xdde7ff, 1.2);
  tr.position.copy(rim.position);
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
    renderer.setSize(192, 192, false);
    renderer.render(thumbScene, thumbCam);
    const url = renderer.domElement.toDataURL("image/webp", 0.85);
    thumbHold.remove(piece);
    if (w && h) renderer.setSize(w, h, false);
    // Redraw at once so the canvas never shows the small frame.
    if (!disposed && w && h) renderer.render(scene, camera);
    opts.onThumb(i, url);
  }

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const loaded: Group[] = [];
  /** Loads a piece and wraps it centred, fitted and turned to its resting yaw. */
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
      if (o instanceof Mesh && o.material instanceof MeshStandardMaterial && p.dropEmissive) {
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
  rig.add(await get(0));
  scene.add(rig);

  host.append(renderer.domElement);
  renderer.domElement.setAttribute("aria-hidden", "true");

  const resize = () => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const ps = place(opts.stage.querySelector(".podium-slot"));
    if (ps) {
      // Pushed back by half its depth, so its front face lies on the z = 0 plane the slot maps to.
      const s = ps.w;
      podium.group.scale.setScalar(s);
      podium.group.position.set(ps.x, ps.y - ps.h / 2, -s * 0.31);
      platterY = podium.group.position.y + podium.top * s;
      glint.position.set(ps.x - s * 0.42, platterY - s * 0.05, s * 0.5);
      glint.distance = s * 2.2;
    }
    const pc = place(opts.stage.querySelector(".piece-slot"));
    if (pc) {
      // Pieces are fitted at up to 3.7 units on their largest side; fit them inside the slot.
      pieceS = Math.min(pc.w, pc.h) / 3.5;
      pieceY = pc.y;
      rig.position.x = pc.x;
      shadow.position.set(pc.x, platterY + 0.003, podium.group.position.z);
      shadow.scale.set(pc.w * 0.55, pc.w * 0.32, 1);
    }
    loop();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  // Pointer tilt (whole stage) and drag to turn (the arch). Controls inside the arch keep their own pointer events.
  let tx = 0;
  let ty = 0;
  let px = 0;
  let py = 0;
  let drag = 0;
  let dragV = 0;
  let down: number | null = null;
  const onStageMove = (e: PointerEvent) => {
    const r = host.getBoundingClientRect();
    tx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width * 1.5)));
    ty = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height * 1.5)));
    loop();
  };
  const onStageLeave = () => {
    tx = ty = 0;
  };
  const dragTarget = host.parentElement ?? host;
  const onDown = (e: PointerEvent) => {
    if (e.target instanceof Element && e.target.closest("button, a, [data-no-drag]")) return;
    down = e.clientX;
    dragTarget.setPointerCapture(e.pointerId);
    dragTarget.dataset.dragging = "true";
  };
  const onMove = (e: PointerEvent) => {
    if (down === null) return;
    const dx = e.clientX - down;
    down = e.clientX;
    drag += dx * 0.012;
    dragV = dx * 0.012;
    loop();
  };
  const onUp = () => {
    down = null;
    delete dragTarget.dataset.dragging;
  };
  opts.stage.addEventListener("pointermove", onStageMove);
  opts.stage.addEventListener("pointerleave", onStageLeave);
  dragTarget.addEventListener("pointerdown", onDown);
  dragTarget.addEventListener("pointermove", onMove);
  dragTarget.addEventListener("pointerup", onUp);
  dragTarget.addEventListener("pointercancel", onUp);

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
  let sp = 0;
  const start = performance.now();
  // Piece swap: `want` is the piece asked for; once loaded it becomes `next`, which spins in after the current one spins out.
  let cur = 0;
  let want = 0;
  let next: { i: number; piece: Group } | null = null;
  let swapT = 1;
  const ease = (x: number) => 1 - (1 - x) ** 3;
  const back = (x: number) => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;
  function show(i: number) {
    want = i;
    get(i)
      .then((piece) => {
        if (disposed || want !== i || (i === cur && !next)) return;
        next = { i, piece };
        swapT = 0;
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
    // Scroll progress through the stage: 0 at rest, 1 once the stage has scrolled away.
    const r = opts.stage.getBoundingClientRect();
    const target = Math.max(0, Math.min(1, (window.innerHeight * 0.25 - r.top) / (r.height * 0.9)));
    sp += (target - sp) * Math.min(1, dt * 6);
    px += (tx - px) * Math.min(1, dt * 4);
    py += (ty - py) * Math.min(1, dt * 4);
    if (down === null) {
      drag += dragV;
      dragV *= 0.92;
    }
    let sc = 1;
    let spin = 0;
    if (next) {
      swapT += dt / 0.38;
      if (swapT >= 1) {
        rig.clear();
        rig.add(next.piece);
        cur = next.i;
        next = null;
        swapT = 0;
      } else {
        sc = 1 - ease(swapT);
        spin = ease(swapT) * Math.PI;
      }
    }
    if (!next && swapT < 1) {
      swapT = Math.min(1, swapT + dt / 0.7);
      sc = back(swapT);
      spin = (1 - ease(swapT)) * -Math.PI;
    }
    rig.scale.setScalar(Math.max(0.001, sc * pieceS * (1 + sp * 0.22)));
    rig.rotation.y = -1.05 + drag + spin + Math.sin(t * 0.5) * 0.22 + sp * Math.PI * 1.25 + px * 0.55;
    rig.rotation.x = 0.06 + Math.sin(t * 0.7) * 0.04 - sp * 0.35 + py * 0.35;
    rig.rotation.z = Math.sin(t * 0.4) * 0.03;
    const bob = Math.sin(t * 1.1);
    rig.position.y = pieceY + bob * 0.06 + sp * 1.1;
    podium.platter.rotation.y = t * 0.12;
    (shadow.material as MeshBasicMaterial).opacity = Math.max(0, (0.75 - sp * 1.2 - bob * 0.12) * Math.min(1, sc));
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
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("scroll", onScroll);
      opts.stage.removeEventListener("pointermove", onStageMove);
      opts.stage.removeEventListener("pointerleave", onStageLeave);
      dragTarget.removeEventListener("pointerdown", onDown);
      dragTarget.removeEventListener("pointermove", onMove);
      dragTarget.removeEventListener("pointerup", onUp);
      dragTarget.removeEventListener("pointercancel", onUp);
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
      footMap.dispose();
      shadowMap.dispose();
      envTexture.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
