import {
  ACESFilmicToneMapping,
  AmbientLight,
  Box3,
  CanvasTexture,
  DirectionalLight,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  Texture,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

/**
 * Home arch 3D piece: the AJ1 sneaker model (meshopt + WebP GLB in /public/models). Loaded only on the client, after
 * the page is idle, and never under reduced motion (the poster image stays instead). Floats, tilts toward the pointer,
 * turns when dragged and lifts as the hero scrolls away. Renders only while on screen and the tab is visible.
 */
export type ShoeScene = { dispose: () => void };

const MODEL_URL = "/models/aj1-dior.glb";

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

export async function mountShoeScene(host: HTMLElement, opts: { stage: HTMLElement; onReady: () => void }): Promise<ShoeScene> {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTexture;
  const camera = new PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(0, 0, 11);
  const key = new DirectionalLight(0xffe2bd, 1.6);
  key.position.set(-3, 5, 6);
  const rim = new DirectionalLight(0xffc98a, 1.1);
  rim.position.set(4, 2, -5);
  scene.add(key, rim, new AmbientLight(0xfff1df, 0.25));

  // Soft contact shadow under the piece.
  const sc = document.createElement("canvas");
  sc.width = sc.height = 128;
  const ctx = sc.getContext("2d");
  if (ctx) {
    const gr = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(60,38,20,.55)");
    gr.addColorStop(1, "rgba(60,38,20,0)");
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 128, 128);
  }
  const shadowMap = new CanvasTexture(sc);
  const shadow = new Mesh(new PlaneGeometry(4.4, 1.2), new MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false }));
  shadow.position.set(0, -2.2, 0);
  shadow.rotation.x = -Math.PI / 2.4;
  scene.add(shadow);

  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(MODEL_URL);
  keepLeftShoe(gltf.scene);
  const turn = new Group();
  turn.add(gltf.scene);
  turn.rotation.y = Math.PI / 2; // side-on, outer side toward the viewer
  turn.updateMatrixWorld(true);
  const b = new Box3().setFromObject(turn);
  const centre = b.getCenter(new Vector3());
  const size = b.getSize(new Vector3());
  turn.position.sub(centre);
  const piece = new Group();
  piece.add(turn);
  piece.scale.setScalar(3.7 / Math.max(size.x, size.y, size.z));
  // The export carries a full-strength emissive copy of the texture, which flattens the lighting.
  turn.traverse((o) => {
    if (o instanceof Mesh && o.material instanceof MeshStandardMaterial) {
      o.material.roughness = 0.62;
      o.material.metalness = 0;
      o.material.emissive.set(0x000000);
      o.material.emissiveMap = null;
    }
  });
  const rig = new Group();
  rig.add(piece);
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
    loop();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  // Pointer tilt (whole stage) and drag to turn (the arch).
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
    rig.scale.setScalar(1 + sp * 0.22);
    rig.rotation.y = -1.05 + drag + Math.sin(t * 0.5) * 0.22 + sp * Math.PI * 1.25 + px * 0.55;
    rig.rotation.x = 0.06 + Math.sin(t * 0.7) * 0.04 - sp * 0.35 + py * 0.35;
    rig.rotation.z = Math.sin(t * 0.4) * 0.03;
    rig.position.y = -0.25 + Math.sin(t * 1.1) * 0.09 + sp * 1.1;
    shadow.material.opacity = Math.max(0, 0.9 - sp * 1.2 - Math.sin(t * 1.1) * 0.15);
    shadow.scale.setScalar(1 - Math.sin(t * 1.1) * 0.06);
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

  let disposed = false;
  resize();
  loop();
  opts.onReady();

  return {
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
      shadowMap.dispose();
      envTexture.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
