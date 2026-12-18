// three.js hero scene for the 3D landing page. Loaded on demand by landing-3d-motion.tsx
// only on capable desktop browsers; the CSS scene underneath stays the fallback.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export type WebglTile = { label: string; kind: string };

export type LandingSceneController = {
  setPointer: (x: number, y: number) => void;
  setRunning: (running: boolean) => void;
  dispose: () => void;
};

const MINT = new THREE.Color("#b7ecd8");
const TEAL = new THREE.Color("#36b9c6");
const NAVY = "#101d2e";

const TINTS: Record<string, [string, string]> = {
  LICENSE: ["#dfeaf0", "#254a60"],
  GIFTCARD: ["#eee5d9", "#5d4834"],
  CATEGORY: ["#e1ede5", "#29463a"],
};

function monogram(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase();
}

// An eight-pointed girih star, the motif of the site's background pattern.
function girihStar(outer: number, inner: number): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < 16; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (i / 16) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Text is drawn locally (no remote images), so textures never taint the canvas.
function tileTexture(tile: WebglTile, fontFamily: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 224;
  const ctx = canvas.getContext("2d")!;
  const rtl = /[؀-ۿ]/.test(tile.label);
  const [tint, ink] = TINTS[tile.kind] ?? TINTS.CATEGORY;
  const markX = rtl ? canvas.width - 40 - 144 : 40;
  ctx.fillStyle = tint;
  roundRect(ctx, markX, 40, 144, 144, 34);
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 58px ${fontFamily}`;
  ctx.fillText(tile.kind === "CATEGORY" ? "✦" : monogram(tile.label), markX + 72, 114);
  ctx.fillStyle = NAVY;
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.textAlign = rtl ? "right" : "left";
  ctx.font = `750 54px ${fontFamily}`;
  const textX = rtl ? markX - 34 : markX + 144 + 34;
  const maxWidth = canvas.width - 144 - 40 - 34 - 36;
  let label = tile.label;
  while (ctx.measureText(label).width > maxWidth && label.length > 4) {
    label = label.slice(0, -2);
  }
  ctx.fillText(label === tile.label ? label : `${label}…`, textX, 116);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function mountLandingScene(host: HTMLElement, tiles: WebglTile[]): LandingSceneController {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.dataset.landingWebgl = "";
  host.appendChild(canvas);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = environment;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
  camera.position.set(0, 1.3, 11.4);
  camera.lookAt(0, 0, 0);

  scene.add(new THREE.AmbientLight(0xffffff, 0.35));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(3, 4, 6);
  scene.add(key);
  const rim = new THREE.PointLight(MINT, 22, 12);
  rim.position.set(-3, -1.5, 2.5);
  scene.add(rim);
  const glow = new THREE.PointLight(TEAL, 18, 10);
  glow.position.set(2.5, 1.5, -2);
  scene.add(glow);

  const root = new THREE.Group();
  scene.add(root);

  // Centre: a beveled metal girih star with the Oosta mascot inset on its face.
  const emblem = new THREE.Group();
  emblem.scale.setScalar(1.05);
  root.add(emblem);
  const depth = 0.3;
  const starGeometry = new THREE.ExtrudeGeometry(girihStar(1.15, 0.8), {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 5,
  });
  starGeometry.center();
  const starMaterial = new THREE.MeshPhysicalMaterial({
    color: MINT,
    metalness: 0.85,
    roughness: 0.2,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
  });
  emblem.add(new THREE.Mesh(starGeometry, starMaterial));

  const innerGeometry = new THREE.ExtrudeGeometry(girihStar(0.86, 0.62), {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 3,
  });
  innerGeometry.center();
  const innerMaterial = new THREE.MeshPhysicalMaterial({
    color: "#176c80",
    metalness: 0.5,
    roughness: 0.15,
    clearcoat: 1,
  });
  const inner = new THREE.Mesh(innerGeometry, innerMaterial);
  inner.rotation.z = Math.PI / 8;
  inner.position.z = depth / 2 + 0.1;
  emblem.add(inner);

  const faceGeometry = new THREE.CircleGeometry(0.56, 64);
  const faceTexture = new THREE.TextureLoader().load("/brand/oosta-hero-v1-480.webp");
  faceTexture.colorSpace = THREE.SRGBColorSpace;
  const faceMaterial = new THREE.MeshBasicMaterial({ map: faceTexture, toneMapped: false });
  const face = new THREE.Mesh(faceGeometry, faceMaterial);
  face.position.z = depth / 2 + 0.24;
  emblem.add(face);

  // Orbit rings.
  const ringMaterials: THREE.MeshBasicMaterial[] = [];
  const ringGeometries: THREE.TorusGeometry[] = [];
  [2.75, 3.15].forEach((radius, index) => {
    const geometry = new THREE.TorusGeometry(radius, 0.007, 8, 160);
    const material = new THREE.MeshBasicMaterial({
      color: MINT,
      transparent: true,
      opacity: index === 0 ? 0.55 : 0.25,
    });
    ringGeometries.push(geometry);
    ringMaterials.push(material);
    const ring = new THREE.Mesh(geometry, material);
    ring.rotation.x = Math.PI / 2;
    root.add(ring);
  });

  // Real catalog items on the orbit, always turned toward the camera.
  const orbit = new THREE.Group();
  root.add(orbit);
  const fontFamily = getComputedStyle(document.body).fontFamily || "sans-serif";
  const tileGeometry = new RoundedBoxGeometry(1.3, 0.46, 0.1, 4, 0.08);
  const labelGeometry = new THREE.PlaneGeometry(1.24, 0.434);
  const tileMaterial = new THREE.MeshPhysicalMaterial({
    color: "#f3f6f8",
    metalness: 0.05,
    roughness: 0.35,
    clearcoat: 0.7,
  });
  const labelTextures: THREE.CanvasTexture[] = [];
  const labelMaterials: THREE.MeshBasicMaterial[] = [];
  const tileGroups: THREE.Group[] = [];
  tiles.forEach((tile, index) => {
    const group = new THREE.Group();
    group.scale.setScalar(1.1);
    const angle = (index / tiles.length) * Math.PI * 2;
    group.position.set(Math.cos(angle) * 2.75, Math.sin(angle * 2) * 0.15, Math.sin(angle) * 2.75);
    group.add(new THREE.Mesh(tileGeometry, tileMaterial));
    const texture = tileTexture(tile, fontFamily);
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true });
    labelTextures.push(texture);
    labelMaterials.push(material);
    const label = new THREE.Mesh(labelGeometry, material);
    label.position.z = 0.056;
    group.add(label);
    orbit.add(group);
    tileGroups.push(group);
  });
  // Let the canvas text use the storefront font once it is ready.
  void document.fonts?.ready.then(() => {
    tiles.forEach((tile, index) => {
      const fresh = tileTexture(tile, fontFamily);
      labelMaterials[index].map?.dispose();
      labelMaterials[index].map = fresh;
      labelTextures[index] = fresh;
      labelMaterials[index].needsUpdate = true;
    });
  });

  // A slow field of mint particles for depth.
  const count = 700;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const radius = 3 + Math.random() * 4;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.cos(phi) * 0.6;
    positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta) - 2;
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const dustMaterial = new THREE.PointsMaterial({
    color: MINT,
    size: 0.03,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
  });
  const dust = new THREE.Points(dustGeometry, dustMaterial);
  scene.add(dust);

  root.rotation.x = 0.36;

  const resize = () => {
    const { width, height } = host.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  const pointer = { x: 0, y: 0 };
  const clock = new THREE.Clock();
  let frame = 0;
  let running = false;
  let shown = false;
  let elapsed = 0;

  const render = () => {
    const delta = Math.min(clock.getDelta(), 0.05);
    elapsed += delta;
    orbit.rotation.y -= delta * 0.22;
    for (const group of tileGroups) group.lookAt(camera.position);
    emblem.rotation.y = Math.sin(elapsed * 0.5) * 0.35;
    emblem.position.y = Math.sin(elapsed * 0.9) * 0.06;
    inner.rotation.z = Math.PI / 8 + elapsed * 0.25;
    dust.rotation.y += delta * 0.015;
    root.rotation.x += (0.36 + pointer.y * 0.22 - root.rotation.x) * 0.06;
    root.rotation.y += (pointer.x * 0.5 - root.rotation.y) * 0.06;
    renderer.render(scene, camera);
    if (!shown) {
      shown = true;
      host.dataset.webgl = "on";
    }
  };
  const loop = () => {
    render();
    frame = requestAnimationFrame(loop);
  };

  return {
    setPointer(x, y) {
      pointer.x = x;
      pointer.y = y;
    },
    setRunning(next) {
      if (next === running) return;
      running = next;
      if (running) {
        clock.getDelta();
        frame = requestAnimationFrame(loop);
      } else {
        cancelAnimationFrame(frame);
      }
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      delete host.dataset.webgl;
      for (const disposable of [
        starGeometry,
        starMaterial,
        innerGeometry,
        innerMaterial,
        faceGeometry,
        faceMaterial,
        faceTexture,
        ...ringGeometries,
        ...ringMaterials,
        tileGeometry,
        labelGeometry,
        tileMaterial,
        ...labelTextures,
        ...labelMaterials,
        dustGeometry,
        dustMaterial,
        environment,
      ]) {
        disposable.dispose();
      }
      renderer.dispose();
      canvas.remove();
    },
  };
}
