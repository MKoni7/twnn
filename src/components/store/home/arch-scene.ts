import {
  ACESFilmicToneMapping,
  AmbientLight,
  BackSide,
  Box3,
  CanvasTexture,
  CatmullRomCurve3,
  DirectionalLight,
  FrontSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { ARCH_PIECES, type ArchPiece } from "./arch-pieces";

/**
 * Home arch 3D pieces (meshopt + WebP GLBs in /public/models, listed in arch-pieces.ts). Loaded only on the client,
 * after the page is idle, and never under reduced motion (the poster image stays instead). The first piece loads
 * first; the rest load one by one in the background. `show(i)` spins the current piece out and the next one in.
 * Floats, tilts toward the pointer, turns when dragged and lifts as the hero scrolls away. Renders only while on
 * screen and the tab is visible.
 *
 * The piece floats inside a real glass bubble (physical transmission, so the piece is seen through and bent by the
 * glass, with the room environment reflected on it) in front of a glowing arch of light that the glass picks up.
 * Both are placed over the stage's CSS bubble and arch (`.glass-sphere`, `.glass-arch`) so the drawn rings line up.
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

export async function mountArchScene(host: HTMLElement, opts: { stage: HTMLElement; onReady: () => void }): Promise<ArchScene> {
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
  const shadow = new Mesh(new PlaneGeometry(3.6, 0.9), new MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false }));
  shadow.position.set(0, -1.86, 0);
  shadow.rotation.x = -Math.PI / 2.4;
  scene.add(shadow);

  // Glass bubble: a thin shell that shows only what it reflects (the room environment), more strongly toward its edge,
  // so the piece inside stays sharp. Front and back halves are drawn separately so the far wall reflects too.
  // Unit sphere, scaled and placed over the CSS bubble on each resize.
  const glass = (backSide: boolean) => {
    const m = new MeshPhysicalMaterial({
      color: 0x000000,
      metalness: 0,
      roughness: 0.04,
      specularIntensity: 1,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      iridescence: 0.35,
      iridescenceIOR: 1.3,
      envMapIntensity: backSide ? 1.6 : 2.6,
      transparent: true,
      depthWrite: false,
      side: backSide ? BackSide : FrontSide,
    });
    const k = backSide ? "0.35" : "1.0";
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
        float glassL = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        float glassF = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 3.0);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.98, 0.95), glassF * 0.45);
        gl_FragColor.a = clamp((smoothstep(0.2, 0.85, glassL) * 1.1 + glassF * 0.55 + 0.015) * ${k}, 0.0, 0.92);`,
      );
    };
    return m;
  };
  const bubble = new Group();
  const bubbleGeo = new SphereGeometry(1, 128, 96);
  const bubbleBack = new Mesh(bubbleGeo, glass(true));
  const bubbleFront = new Mesh(bubbleGeo, glass(false));
  bubbleBack.renderOrder = 1;
  bubbleFront.renderOrder = 2;
  bubble.add(bubbleBack, bubbleFront);
  scene.add(bubble);

  // Arch of warm light behind the bubble: a bright core and two soft halos. Rebuilt to fit the CSS arch on resize.
  const archLight = new Group();
  archLight.position.z = -1.6;
  scene.add(archLight);
  const coreMat = new MeshBasicMaterial({ color: 0xffe6bd, toneMapped: false });
  const haloMats = [
    new MeshBasicMaterial({ color: 0xf5c987, transparent: true, opacity: 0.4, depthWrite: false, toneMapped: false }),
    new MeshBasicMaterial({ color: 0xe0a85e, transparent: true, opacity: 0.16, depthWrite: false, toneMapped: false }),
  ];
  function buildArchLight(w: number, h: number) {
    for (const c of archLight.children) (c as Mesh).geometry.dispose();
    archLight.clear();
    const r = w / 2;
    const pts: Vector3[] = [new Vector3(-r, -h / 2, 0), new Vector3(-r, h / 2 - r, 0)];
    for (let i = 1; i < 24; i++) {
      const a = Math.PI - (i / 24) * Math.PI;
      pts.push(new Vector3(Math.cos(a) * r, h / 2 - r + Math.sin(a) * r, 0));
    }
    // Over the crown and a short way down the right side, where it fades out.
    pts.push(new Vector3(r, h / 2 - r, 0), new Vector3(r * 0.99, h / 2 - r - h * 0.12, 0));
    const curve = new CatmullRomCurve3(pts, false, "centripetal");
    const unit = h / 100;
    archLight.add(new Mesh(new TubeGeometry(curve, 160, unit * 0.5, 12), coreMat));
    archLight.add(new Mesh(new TubeGeometry(curve, 160, unit * 1.6, 12), haloMats[0]));
    archLight.add(new Mesh(new TubeGeometry(curve, 160, unit * 4, 12), haloMats[1]));
  }

  /** World position (on the z = 0 plane, or at depth `z`) and size of a stage element, from the host's layout. */
  const VIEW_H = 2 * 11 * Math.tan((15 * Math.PI) / 180);
  function place(el: Element | null, z = 0) {
    if (!el) return null;
    const hr = host.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    if (!hr.height) return null;
    const u = (VIEW_H / hr.height) * ((11 - z) / 11);
    return {
      x: (er.left + er.width / 2 - (hr.left + hr.width / 2)) * u,
      y: -(er.top + er.height / 2 - (hr.top + hr.height / 2)) * u,
      w: er.width * u,
      h: er.height * u,
    };
  }
  let bubbleY = 0;
  let bubbleR = 1.9;

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const loaded: Group[] = [];
  /** Loads a piece and wraps it centred, fitted and turned to its resting yaw. */
  async function build(p: ArchPiece): Promise<Group> {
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
    return piece;
  }
  const cache = new Map<number, Promise<Group>>();
  const get = (i: number) => {
    let p = cache.get(i);
    if (!p) {
      p = build(ARCH_PIECES[i]!);
      cache.set(i, p);
    }
    return p;
  };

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
    const b = place(opts.stage.querySelector(".glass-sphere"));
    if (b) {
      bubbleR = b.w / 2;
      bubbleY = b.y;
      bubble.position.set(b.x, b.y, 0);
      rig.position.x = b.x;
      shadow.position.set(b.x, b.y - bubbleR * 0.97, 0);
    }
    const a = place(opts.stage.querySelector(".glass-arch"), archLight.position.z);
    if (a) {
      // The light runs just inside the arch's left edge and over its crown, as a lit inner bevel.
      archLight.position.x = a.x - a.w * 0.06;
      // Stop the light at the plinth's disc rather than the arch's foot.
      archLight.position.y = a.y + a.h * 0.03;
      buildArchLight(a.w * 0.82, a.h * 0.94);
    }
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
    // Pieces are fitted at 3.7 units; keep the largest side within about 80% of the bubble's width.
    const inBubble = Math.min(1, (bubbleR * 1.6) / 3.7);
    rig.scale.setScalar(Math.max(0.001, sc * inBubble * (1 + sp * 0.22)));
    rig.rotation.y = -1.05 + drag + spin + Math.sin(t * 0.5) * 0.22 + sp * Math.PI * 1.25 + px * 0.55;
    rig.rotation.x = 0.06 + Math.sin(t * 0.7) * 0.04 - sp * 0.35 + py * 0.35;
    rig.rotation.z = Math.sin(t * 0.4) * 0.03;
    rig.position.y = bubbleY + Math.sin(t * 1.1) * 0.06 + sp * 1.1;
    bubble.position.y = bubbleY + sp * 1.1;
    bubble.scale.setScalar(bubbleR * (1 + sp * 0.22));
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
      for (const c of archLight.children) (c as Mesh).geometry.dispose();
      coreMat.dispose();
      for (const m of haloMats) m.dispose();
      shadowMap.dispose();
      envTexture.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
