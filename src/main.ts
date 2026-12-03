import "./styles.css";
import {
  ArcRotateCamera, Color3, Color4, DirectionalLight, DynamicTexture, Engine, GlowLayer, HemisphericLight, Matrix, Mesh, MeshBuilder,
  PointerEventTypes, Quaternion, Scene, ShadowGenerator, StandardMaterial, TransformNode, Vector3, VertexData,
} from "@babylonjs/core";
import * as P from "./physics";
import { SCENES, type Built, type Kit, type LaneDef, type Params, type RunInfo, type SceneDef } from "./scenes";

/* 모든 레일(홈)은 기울기 α 인 한 장의 비탈면 위에 있다.
 *  비탈면 위 좌표 (x: 가로 · 수평, y: 비탈 위쪽) 에서 곡선을 그리고, 공은 판 위를 구른다.
 *  판 방향으로 작용하는 중력 = g sin α → 운동은 2차원 문제에서 g 를 g sin α 로 바꾼 것과 같다.
 *  옆에서 보면 판 전체가 하나의 비탈선으로 보인다. */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("canvas");
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
const scene = new Scene(engine);
scene.clearColor = new Color4(0, 0, 0, 0);

const cam = new ArcRotateCamera("cam", -Math.PI / 2, 1.0, 8, Vector3.Zero(), scene);
cam.attachControl(canvas, true);
cam.wheelPrecision = 60; cam.panningSensibility = 600; cam.minZ = 0.05; cam.lowerRadiusLimit = 0.5; cam.upperRadiusLimit = 40; cam.fov = 0.75;
cam.wheelDeltaPercentage = 0.01;

const hemi = new HemisphericLight("hemi", new Vector3(0, 1, -0.3), scene);
hemi.intensity = 0.7; hemi.groundColor = new Color3(0.3, 0.4, 0.5);
const sun = new DirectionalLight("sun", new Vector3(0.45, -1, 0.35), scene);
sun.position = new Vector3(-6, 12, -6); sun.intensity = 0.95;
const shadows = new ShadowGenerator(2048, sun);
shadows.useBlurExponentialShadowMap = true; shadows.blurKernel = 16; shadows.darkness = 0.4;
const glow = new GlowLayer("glow", scene, { blurKernelSize: 32 }); glow.intensity = 0.6;

/* ── 상태 ── */
const st = {
  tab: 0, t: 0, playing: false, slow: 0.25, rolling: true, slope: 30, strobe: true, tags: true, loop: true, sound: false,
  params: SCENES.map(s => ({ ...s.params })) as Params[],
};
const UPRIGHT = () => !!SCENES[st.tab]?.upright?.(st.params[st.tab]);
const SIN = () => (SCENES[st.tab]?.vertical || UPRIGHT() ? 1 : Math.sin((st.slope * Math.PI) / 180));
const SLIDE = () => !!SCENES[st.tab]?.slide?.(st.params[st.tab]);
const G_EFF = () => P.G * SIN() * (st.rolling && !SLIDE() ? 5 / 7 : 1);
// 공은 판 크기(낙차 2 m)에 비해 작게, 홈은 공 양옆 아래를 받치는 가는 두 줄
const BALL_R = 0.032, RAIL_R = 0.0055, RAIL_GAP = BALL_R * 0.78;
const STROBE = 0.1;

interface Lane extends LaneDef {
  run: P.Run; h: number; ball: Mesh; ghost: Mesh; ghostM: number[]; strobeK: number; tagEl?: HTMLElement; dinged: boolean; lastS: number;
}
let built: Built, lanes: Lane[] = [], root: TransformNode | null = null, off = { x: 0, y: 0 }, tEnd = 3, extraTick: ((t: number, r: RunInfo[]) => void) | void;
let ring: Mesh | null = null, arcL: Mesh | null = null, arcR: Mesh | null = null, arcRest: Mesh | null = null, ringFill: Mesh | null = null, ringMat: StandardMaterial | null = null, ringFillMat: StandardMaterial | null = null, ringT = 0, ringRuns = 0;
let ghostRings: Mesh[] = [], ghostRingK = 0, boardW = 4, boardH = 3;
const markEls: { el: HTMLElement; p: Vector3; world?: boolean }[] = [];
/** 세로 경주로 배치: 홈 하나의 폭 · 앞면 깊이 · 바닥 높이 */
let VERT: { laneW: number; front: number; yBase: number } | null = null;
const LIP = 0.035, WALL = 0.018;
let handleMeshes: Mesh[] = [], dragPts: P.V2[] | null = null, dragI = -1, preview: Mesh | null = null;

/** 비탈면 위 좌표 (x, y) 와 판에서의 높이 h → root 안의 좌표 (판의 법선 = −z) */
const L3 = (x: number, y: number, h = 0) => new Vector3(x + off.x, y + off.y, -h);
const toWorld = (v: Vector3) => Vector3.TransformCoordinates(v, root!.getWorldMatrix());
const C3 = (css: string) => { const c = document.createElement("canvas").getContext("2d")!; c.fillStyle = css; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return new Color3(d[0] / 255, d[1] / 255, d[2] / 255); };
function mat(name: string, color: string | Color3, o: { alpha?: number; emissive?: number; spec?: number } = {}) {
  const m = new StandardMaterial(name, scene), c = typeof color === "string" ? C3(color) : color;
  m.diffuseColor = c; m.specularColor = new Color3(1, 1, 1).scale(o.spec ?? 0.5); m.specularPower = 64;
  if (o.emissive) m.emissiveColor = c.scale(o.emissive);
  if (o.alpha !== undefined && o.alpha < 1) m.alpha = o.alpha;
  return m;
}
function ballMat(name: string, color: string) {
  const tex = new DynamicTexture(name + "Tex", { width: 256, height: 128 }, scene, true);
  const c = tex.getContext() as CanvasRenderingContext2D;
  c.fillStyle = color; c.fillRect(0, 0, 256, 128);
  c.fillStyle = "rgba(255,255,255,.92)"; c.fillRect(0, 54, 256, 20);           // 띠: 구르는 모습이 보이게
  c.fillRect(60, 0, 14, 128); c.fillRect(188, 0, 14, 128);
  tex.update();
  const m = new StandardMaterial(name, scene); m.diffuseTexture = tex; m.specularColor = new Color3(0.9, 0.9, 0.9); m.specularPower = 96;
  m.emissiveColor = C3(color).scale(0.12);
  return m;
}
function tube(name: string, pts: Vector3[], r: number, m: StandardMaterial) {
  const t = MeshBuilder.CreateTube(name, { path: pts, radius: r, tessellation: 10, cap: Mesh.CAP_ALL }, scene);
  t.material = m; t.parent = root; t.isPickable = false; return t;
}
const thin = (p: P.Path, n = 400) => { const step = Math.max(1, Math.floor(p.pts.length / n)); const out = p.pts.filter((_, i) => i % step === 0); if (out[out.length - 1] !== p.pts[p.pts.length - 1]) out.push(p.pts[p.pts.length - 1]); return out; };
const circlePts = (d: number, h: number, n = 96) => Array.from({ length: n + 1 }, (_, i) => { const a = (i / n) * Math.PI * 2; return L3((d / 2) * Math.sin(a), -d / 2 + (d / 2) * Math.cos(a), h); });
/** A 를 지나고 지름 d 인 원에서, A 에서 본 방향 φ ∈ [f0, f1] 의 원호 (φ = 0: 비탈 바로 아래) */
const arcPts = (d: number, h: number, f0: number, f1: number, n = 48) => Array.from({ length: n + 1 }, (_, i) => { const f = f0 + ((f1 - f0) * i) / n, r = d * Math.cos(f); return L3(r * Math.sin(f), -r * Math.cos(f), h); });
/** 아직 구르는 공들의 방향: φc ≤ |φ| ≤ φmax (φc 보다 안쪽 공은 이미 아래 끝선에 닿았다) */
const arcFrom = (d: number, H: number) => (d > H ? Math.acos(Math.sqrt(H / d)) : 0);
/** 곡선 양옆으로 나란한 안내 레일(홈 벽) */
function sideRails(pts: P.V2[], gap: number) {
  const A: Vector3[] = [], B: Vector3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L;
    A.push(L3(pts[i].x + nx * gap, pts[i].y + ny * gap, RAIL_R)); B.push(L3(pts[i].x - nx * gap, pts[i].y - ny * gap, RAIL_R));
  }
  return [A, B];
}
function tri(name: string, a: Vector3, b: Vector3, c: Vector3, m: StandardMaterial) {
  const mesh = new Mesh(name, scene), vd = new VertexData();
  vd.positions = [a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z]; vd.indices = [0, 1, 2, 0, 2, 1];
  const nr: number[] = []; VertexData.ComputeNormals(vd.positions, [0, 1, 2], nr); vd.normals = nr;
  vd.applyToMesh(mesh); mesh.material = m; m.backFaceCulling = false; return mesh;
}

/* ── 장면 만들기 ── */
function build(keepCam = false) {
  root?.dispose(false, true);
  scene.getMeshByName("ground")?.dispose(false, true);
  scene.meshes.filter(m => m.name === "wedge" || m.name === "angleArc").forEach(m => m.dispose(false, true));
  ghostRings = []; ghostRingK = 0;
  $("tags").innerHTML = ""; markEls.length = 0;
  const alpha = UPRIGHT() ? Math.PI / 2 : (st.slope * Math.PI) / 180;
  root = new TransformNode("root", scene);
  const def = SCENES[st.tab], g = G_EFF();
  root.rotation.x = def.vertical ? 0 : Math.PI / 2 - alpha;   // 판의 위쪽(y) 이 비탈 위쪽으로, 앞면(−z) 이 하늘 쪽으로 (세로 경주로는 판이 수직)
  root.computeWorldMatrix(true);
  built = def.build(st.params[st.tab], g);
  VERT = null;

  // 경계 → 판 가운데 맞춤
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const l of built.lanes) for (const p of l.path.pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  let pad = { x: 1.3, y: 1.1 };
  if (built.bounds) ({ x0, x1, y0, y1 } = built.bounds), pad = { x: 0.2, y: 0.2 };
  off = { x: -(x0 + x1) / 2, y: -(y0 + y1) / 2 };
  const bw = x1 - x0 + pad.x, bh = y1 - y0 + pad.y; boardW = bw; boardH = bh;

  if (def.vertical) {
    let yb = Infinity; for (const l of built.lanes) for (const p of l.path.pts) yb = Math.min(yb, p.y);
    VERT = { laneW: 0.15, front: 0.15 * built.lanes.length, yBase: yb - 0.3 };
    boardH = y1 - VERT.yBase + 0.5; boardW = x1 - x0 + 1.4;
    const ground = MeshBuilder.CreateGround("ground", { width: 40, height: 40 }, scene); ground.position.y = VERT.yBase + off.y - 0.002;
    const gm = new StandardMaterial("groundM", scene); gm.diffuseColor = C3("#0a3a5e"); gm.specularColor = Color3.Black(); gm.alpha = 0.55; ground.material = gm; ground.receiveShadows = true; ground.isPickable = false;
  } else {
  // 비탈면 판 (모눈) + 두께
  const board = MeshBuilder.CreatePlane("board", { width: bw, height: bh }, scene); board.parent = root; board.position.set(0, 0, -0.001);
  const gt = new DynamicTexture("grid", { width: 2048, height: Math.round(2048 * bh / bw) }, scene, true);
  { const c = gt.getContext() as CanvasRenderingContext2D, W = gt.getSize().width, H = gt.getSize().height, s = W / bw;
    c.fillStyle = "#dbe8f2"; c.fillRect(0, 0, W, H);
    for (let k = 0; k <= bw / 0.1 + 1; k++) { const x = k * 0.1 * s; c.fillStyle = k % 5 === 0 ? "rgba(40,110,170,.35)" : "rgba(40,110,170,.13)"; c.fillRect(x, 0, k % 5 === 0 ? 2 : 1, H); }
    for (let k = 0; k <= bh / 0.1 + 1; k++) { const y = k * 0.1 * s; c.fillStyle = k % 5 === 0 ? "rgba(40,110,170,.35)" : "rgba(40,110,170,.13)"; c.fillRect(0, y, W, k % 5 === 0 ? 2 : 1); }
    gt.update(); }
  const bm = new StandardMaterial("boardM", scene); bm.diffuseTexture = gt; bm.specularColor = new Color3(0.05, 0.05, 0.05); bm.emissiveColor = UPRIGHT() ? new Color3(0.2, 0.22, 0.24) : new Color3(0.03, 0.04, 0.05);   // 세운 판은 위에서 오는 빛을 덜 받으므로 밝게
  board.material = bm; board.receiveShadows = true; board.isPickable = false; glow.addExcludedMesh(board);
  const slab = MeshBuilder.CreateBox("slab", { width: bw + 0.1, height: bh + 0.1, depth: 0.06 }, scene); slab.parent = root; slab.position.set(0, 0, 0.033);
  const slabM = mat("slabM", "#1d5f8c", { spec: 0.3 }); slab.material = slabM; slab.receiveShadows = true;

  // 바닥 · 옆 받침(직각삼각형): 옆에서 보면 판 전체가 하나의 비탈선
  root.computeWorldMatrix(true);
  const lowL = new Vector3(0, -bh / 2 - 0.05, 0.06), highL = new Vector3(0, bh / 2 + 0.05, 0.06);
  const low = toWorld(lowL), high = toWorld(highL), floorY = low.y;
  const ground = MeshBuilder.CreateGround("ground", { width: 40, height: 40 }, scene); ground.position.y = floorY - 0.002;
  const gm = new StandardMaterial("groundM", scene); gm.diffuseColor = C3("#0a3a5e"); gm.specularColor = Color3.Black(); gm.alpha = 0.55; ground.material = gm; ground.receiveShadows = true; ground.isPickable = false;
  const wm = mat("wedgeM", "#2a86c4", { alpha: 0.92, spec: 0.2 });
  for (const sx of UPRIGHT() ? [] : [-1, 1]) {
    const x = sx * (bw / 2 + 0.05);
    const w = tri("wedge", new Vector3(x, low.y, low.z), new Vector3(x, high.y, high.z), new Vector3(x, low.y, high.z), wm);
    shadows.addShadowCaster(w);
  }
  // 기울기 표시: 왼쪽 받침의 아래 모서리에 각 α
  if (!SCENES[st.tab].geo && !UPRIGHT()) { const x = -(bw / 2 + 0.07), R = Math.min(0.6, (high.z - low.z) * 0.35), pts: Vector3[] = [];
    for (let i = 0; i <= 24; i++) { const a = (i / 24) * alpha; pts.push(new Vector3(x, low.y + R * Math.sin(a), low.z + R * Math.cos(a))); }
    const arc = MeshBuilder.CreateTube("angleArc", { path: pts, radius: 0.012 }, scene); const am = mat("arcM", "#ffd84a", { emissive: 0.9 }); am.disableLighting = true; arc.material = am;
    const el = document.createElement("div"); el.className = "tag val"; el.textContent = `α = ${st.slope}°`; $("tags").appendChild(el);
    markEls.push({ el, p: new Vector3(x - 0.05, low.y + R * Math.sin(alpha / 2) + 0.05, low.z + R * 1.25), world: true }); }
  }

  // 홈(안내 레일) · 공
  const railM = new Map<string, StandardMaterial>(), seen = new Set<P.Path>();
  let roadM: StandardMaterial | undefined;
  lanes = built.lanes.map((d, i) => {
    if (!railM.has(d.color)) railM.set(d.color, mat("rail" + i, d.color, { spec: 0.8, emissive: 0.15 }));
    const h = VERT ? VERT.laneW * (built.lanes.length - 0.5 - i) : BALL_R;      // 첫 곡선(사이클로이드)이 맨 앞
    if (VERT) vTrack(d.path, h - VERT.laneW / 2, h + VERT.laneW / 2, VERT.yBase, d.color, i);
    else if (!d.noTrack && !seen.has(d.path)) {
      seen.add(d.path);
      if (built.arc) {
        // 비탈길 위의 곧은 길: 납작한 길바닥 + 가운데 색 선 (공의 중심이 이 선 위를 지난다)
        const e = d.path.pts[d.path.pts.length - 1], road = MeshBuilder.CreateBox("road", { width: 0.075, height: d.path.len, depth: 0.004 }, scene);
        road.parent = root; road.position = L3(e.x / 2, e.y / 2, 0.001); road.rotation.z = Math.atan2(e.x, -e.y);
        roadM ??= mat("roadM", "#5b7288", { spec: 0.1 }); road.material = roadM; road.receiveShadows = true; road.isPickable = false;
        const lm = mat("roadL" + i, d.color, { emissive: 0.5, spec: 0 }), st2 = tube("stripe", thin(d.path).map(p => L3(p.x, p.y, 0.004)), 0.0065, lm); st2.scaling.z = 0.6; glow.addExcludedMesh(st2);
      } else {
        for (const side of sideRails(thin(d.path), RAIL_GAP)) { const t = tube("rail", side, RAIL_R, railM.get(d.color)!); shadows.addShadowCaster(t); t.receiveShadows = true; }
        // 홈 바닥 띠 (곡선을 판 위에 그린 선)
        const stripe = tube("stripe", thin(d.path).map(p => L3(p.x, p.y, 0.0015)), 0.0035, railM.get(d.color)!); stripe.scaling.z = 0.2;
      }
    }
    const ball = MeshBuilder.CreateSphere("ball" + i, { diameter: 2 * BALL_R, segments: 24 }, scene);
    ball.material = ballMat("ballM" + i, d.color); ball.parent = root; shadows.addShadowCaster(ball); ball.rotationQuaternion = Quaternion.Identity();
    const ghost = MeshBuilder.CreateSphere("ghost" + i, { diameter: 2 * BALL_R * 0.9, segments: 10 }, scene);
    ghost.material = mat("ghostM" + i, d.color, { alpha: 0.38, emissive: 0.35 }); ghost.parent = root; ghost.isVisible = false;
    glow.addExcludedMesh(ghost);
    const run = P.simulate(d.path, g, { s0: d.s0, tMax: (built.tEnd || 14) + 0.5, stopAtEnd: !d.loop });
    const ln: Lane = { ...d, run, h, ball, ghost, ghostM: [], strobeK: 0, dinged: false, lastS: d.s0 ?? 0 };
    if (d.tag) { const el = document.createElement("div"); el.className = "tag"; $("tags").appendChild(el); ln.tagEl = el; }
    return ln;
  });
  tEnd = built.tEnd || Math.max(...lanes.map(l => l.run.arrive ?? 0)) + 1.2;

  // 갈릴레이 원 (판 위, 공 중심 높이)
  ring = ringFill = arcL = arcR = arcRest = null; ringRuns = Math.max(...lanes.map(l => l.run.arrive ?? 0));
  if (built.arc) {
    const am = mat("arcM2", "#ffc400", { emissive: 1 }); am.disableLighting = true;
    const rm = mat("arcRestM", "#e09a00", { emissive: 1, alpha: 0.55 }); rm.disableLighting = true;
    const mk = (n: string, r: number, k: number, m: StandardMaterial) => { const t = MeshBuilder.CreateTube(n, { path: arcPts(0.01, BALL_R, 0, 0.5, k), radius: r, tessellation: 8, updatable: true }, scene); t.material = m; t.parent = root; t.isPickable = false; t.alwaysSelectAsActiveMesh = true; glow.addExcludedMesh(t); return t; };
    arcL = mk("arcL", 0.009, 48, am); arcR = mk("arcR", 0.009, 48, am);
    if (built.arc.rest) arcRest = mk("arcRest", 0.0038, 72, rm);
  }
  if (built.ring) {
    ringMat = mat("ringM", "#ffc400", { emissive: 1 }); ringMat.disableLighting = true;
    ring = MeshBuilder.CreateTube("ring", { path: circlePts(0.01, RING_H()), radius: 0.008, tessellation: 8, updatable: true }, scene); ring.material = ringMat; ring.parent = root; glow.addExcludedMesh(ring);
    ringFillMat = mat("ringF", "#ffd84a", { alpha: 0.16, emissive: 0.6 }); ringFillMat.disableLighting = true; ringFillMat.backFaceCulling = false;
    ringFill = MeshBuilder.CreateDisc("ringFill", { radius: 0.5, tessellation: 96 }, scene);
    ringFill.material = ringFillMat; ringFill.parent = root; ringFill.isPickable = false; glow.addExcludedMesh(ringFill);
  }

  // 표지
  for (const m of built.marks) { const el = document.createElement("div"); el.className = "tag " + (m.cls ?? ""); el.textContent = m.text; $("tags").appendChild(el); markEls.push({ el, p: L3(m.x, m.y, VERT ? VERT.front + 0.05 : 0.08) }); }

  // 장면별 덧붙이기 (모두 판 위)
  const kit: Kit = {
    line(pts, color, o = {}) {
      const m = mat("kitL", color, { alpha: o.alpha, emissive: o.glow ? 0.8 : 0.35 });
      return tube("kitLine", pts.map(p => L3(p.x, p.y, VERT ? VERT.front + 0.02 : o.z ?? (o.r ?? 0.006))), o.r ?? 0.006, m);
    },
    wheel(r, color) {
      const node = new TransformNode("wheel", scene); node.parent = root;
      const m = mat("wheelM", color, { alpha: 0.9, emissive: 0.12 });
      const rim = MeshBuilder.CreateTorus("rim", { diameter: 2 * r, thickness: 0.018, tessellation: 96 }, scene); rim.rotation.x = Math.PI / 2; rim.parent = node; rim.material = m;
      const fill = MeshBuilder.CreateDisc("wfill", { radius: r, tessellation: 96 }, scene); fill.parent = node; fill.position.z = 0.012;
      const fmm = mat("wf", color, { alpha: 0.1, emissive: 0.5 }); fmm.backFaceCulling = false; fill.material = fmm; glow.addExcludedMesh(fill);
      for (let k = 0; k < 6; k++) { const sp = MeshBuilder.CreateCylinder("spoke", { diameter: 0.009, height: r }, scene); sp.parent = node; sp.material = m; const a = (k / 6) * Math.PI * 2; sp.rotation.z = a; sp.position.set(-Math.sin(a) * r / 2, Math.cos(a) * r / 2, 0); }
      const hub = MeshBuilder.CreateSphere("hub", { diameter: 0.04 }, scene); hub.parent = node; hub.material = m;
      return { set(x, y, rot) { node.position = L3(x, y, 0.02); node.rotation.z = rot; }, show(v) { node.setEnabled(v); } };
    },
    dot(x, y, color, size = 0.045) {
      const s = MeshBuilder.CreateSphere("dot", { diameter: size }, scene); s.parent = root; const m = mat("dotM", color, { emissive: 1 }); m.disableLighting = true; s.material = m;
      s.position = L3(x, y, size / 2 + 0.01);
      return { set(px, py) { s.position = L3(px, py, size / 2 + 0.01); } };
    },
    marker(x, y, r, color) {
      if (VERT) return finishBanner(x, y, color);
      const tr = MeshBuilder.CreateTorus("finish", { diameter: 2 * r, thickness: 0.02, tessellation: 64 }, scene); tr.rotation.x = Math.PI / 2; tr.parent = root;
      tr.position = L3(x, y, 0.025);
      const m = mat("finishM", color, { emissive: 0.3 }); m.disableLighting = true; tr.material = m;
      const post = MeshBuilder.CreateCylinder("flagPost", { diameter: 0.014, height: 0.32 }, scene); post.rotation.x = -Math.PI / 2; post.parent = root; post.position = L3(x + r + 0.04, y, 0.16); post.material = mat("postM2", "#e8eef4");
      const flag = MeshBuilder.CreatePlane("flag", { width: 0.15, height: 0.09 }, scene); flag.parent = root; flag.rotation.x = -Math.PI / 2; flag.position = L3(x + r + 0.115, y, 0.275);
      const ft = new DynamicTexture("flagT", { width: 64, height: 40 }, scene, true), fc = ft.getContext() as CanvasRenderingContext2D;
      for (let a = 0; a < 8; a++) for (let b = 0; b < 5; b++) { fc.fillStyle = (a + b) % 2 ? "#111" : "#fff"; fc.fillRect(a * 8, b * 8, 8, 8); } ft.update();
      const fm = new StandardMaterial("flagM", scene); fm.diffuseTexture = ft; fm.backFaceCulling = false; fm.emissiveColor = new Color3(0.3, 0.3, 0.3); flag.material = fm;
      return { set(k, c) { m.emissiveColor = C3(c ?? color).scale(k); } };
    },
    gate(x0, x1, y, color) {
      if (VERT) {
        // 출발판: A 바로 앞을 막는 얇은 판 (모든 홈을 가로지름), 들리며 사라진다
        const V = VERT, b = MeshBuilder.CreateBox("gate", { width: 0.018, height: 0.14, depth: V.front + 0.04 }, scene); b.parent = root;
        const m = mat("gateM", color, { spec: 0.6 }); b.material = m; shadows.addShadowCaster(b);
        const base = L3(BALL_R * 2.4, 0.02, V.front / 2);
        return { lift(v) { b.position = base.add(new Vector3(0, 0.35 * v, 0)); m.alpha = 1 - v; b.setEnabled(v < 0.99); } };
      }
      const b = MeshBuilder.CreateBox("gate", { width: x1 - x0, height: 0.022, depth: 0.03 }, scene); b.parent = root;
      const m = mat("gateM", color, { spec: 0.6 }); b.material = m; shadows.addShadowCaster(b);
      const base = L3((x0 + x1) / 2, y, 0.015);
      return { lift(v) { b.position = base.add(new Vector3(0, 0, -0.4 * v)); m.alpha = 1 - v; b.setEnabled(v < 0.99); } };
    },
    band(pts, yTop, color, alpha = 1) {
      const m = mat("bandM", color, { alpha, emissive: 0.25, spec: 0 }); m.backFaceCulling = false;
      const r = MeshBuilder.CreateRibbon("band", { pathArray: [pts.map(p => L3(p.x, p.y, 0.004)), pts.map(p => L3(p.x, yTop, 0.004))], sideOrientation: Mesh.DOUBLESIDE }, scene);
      r.parent = root; r.material = m; r.isPickable = false; r.receiveShadows = true; glow.addExcludedMesh(r); return r;
    },
    poly(n, color, o = {}) {
      const r = o.r ?? 0.006, z = o.z ?? r, m = mat("polyM", color, { alpha: o.alpha, emissive: 0.8 }); m.disableLighting = true;
      const path = (pts: P.V2[]) => Array.from({ length: n }, (_, i) => { const q = pts[Math.min(pts.length - 1, Math.round((i * (pts.length - 1)) / Math.max(1, n - 1)))]; return L3(q.x, q.y, z); });
      const t = MeshBuilder.CreateTube("poly", { path: Array.from({ length: n }, (_, i) => L3(i * 1e-3, 0, z)), radius: r, tessellation: 8, updatable: true }, scene);
      t.material = m; t.parent = root; t.isPickable = false; t.alwaysSelectAsActiveMesh = true; glow.addExcludedMesh(t);
      return {
        set(pts) { if (pts.length < 2) { t.setEnabled(false); return; } t.setEnabled(true); MeshBuilder.CreateTube("poly", { path: path(pts), instance: t }); },
        show(v) { t.setEnabled(v); },
      };
    },
    tag(text, cls = "mark") {
      const el = document.createElement("div"); el.className = "tag " + cls; el.textContent = text; $("tags").appendChild(el);
      const me = { el, p: L3(0, 0, 0.06) }; markEls.push(me);
      return { set(x, y, tx) { me.p = L3(x, y, 0.06); if (tx !== undefined && el.textContent !== tx) el.textContent = tx; }, show(v) { el.classList.toggle("hide", !v); } };
    },
  };
  extraTick = built.extras?.(kit, g);

  // 끌 수 있는 손잡이 (⑤)
  handleMeshes = []; dragPts = null; preview = null;
  if (built.handles) {
    const hd = built.handles, hm = mat("handleM", hd.color, { emissive: 0.45, spec: 0.9 });
    hd.pts.forEach((q, i) => {
      const s = MeshBuilder.CreateSphere("handle" + i, { diameter: 0.06, segments: 16 }, scene);
      s.parent = root; s.material = hm; s.position = L3(q.x, q.y, 0.045); s.metadata = { hi: i }; shadows.addShadowCaster(s);
      const pin = MeshBuilder.CreateCylinder("handlePin", { diameter: 0.008, height: 0.045 }, scene); pin.parent = s; pin.rotation.x = Math.PI / 2; pin.position.z = 0.022; pin.material = hm; pin.isPickable = false;
      handleMeshes.push(s);
    });
    const pm = mat("previewM", hd.color, { emissive: 0.9, alpha: 0.85 }); pm.disableLighting = true;
    preview = MeshBuilder.CreateTube("preview", { path: hd.preview(hd.pts).map(p => L3(p.x, p.y, 0.012)), radius: 0.006, tessellation: 6, updatable: true }, scene);
    preview.material = pm; preview.parent = root; preview.isPickable = false; preview.setEnabled(false);
  }

  // 사진기
  if (!keepCam) setCam(built.cam && !camTouched ? built.cam : curCam);

  // 패널
  const d = SCENES[st.tab];
  $("p-title").textContent = d.title; $("p-sub").textContent = d.sub;
  $("chain").innerHTML = d.chain.map((c, i) => `<span class="chip">${c}</span>${i < d.chain.length - 1 ? '<span class="arrow">→</span>' : ""}`).join("");
  $("explain").innerHTML = d.explain;
  $("graph-note").textContent = built.note;
  ($("scrub") as HTMLInputElement).max = String(tEnd);
  reset(false);
}

/* ── 시간 ── */
function clearGhosts() {
  for (const l of lanes) { l.ghostM = []; l.strobeK = 0; l.ghost.thinInstanceSetBuffer("matrix", null); l.ghost.isVisible = false; l.dinged = false; }
  ghostRings.forEach(m => m.dispose()); ghostRings = []; ghostRingK = 0;
}
function reset(play = true) {
  st.t = 0; clearGhosts(); ringT = -1;
  for (const l of lanes) { l.ball.rotationQuaternion = Quaternion.Identity(); l.lastS = l.s0 ?? 0; }
  if (play) setPlaying(true); render(0);
}
const ballPos = (l: Lane, s: number) => {
  const q = P.at(l.path, s);
  if (VERT) return { q, p: L3(q.x - q.ty * BALL_R, q.y + q.tx * BALL_R, l.h) };     // 홈 바닥 위: 곡선에서 위쪽 법선 방향으로 R
  return { q, p: L3(q.x, q.y, BALL_R) };
};
const RING_H = () => (VERT ? VERT.front + 0.03 : BALL_R);
/** 시각 t 에 공들이 갈릴레이 원(지름 ½g′t²)에서 벗어난 최대 거리 (모두 도착했으면 −1) */
function ringDev(t: number) {
  const d = 0.5 * G_EFF() * t * t;
  let m = -1;
  for (const l of lanes) { if (!l.loop && l.run.arrive !== null && t > l.run.arrive) continue; const q = P.at(l.path, P.sAt(l.run, t)); m = Math.max(m, Math.abs(Math.hypot(q.x, q.y + d / 2) - d / 2)); }
  return m;
}
const ringFade = (dev: number) => (dev < 0 ? 0 : Math.min(1, Math.max(0, 1 - (dev - 0.015) / 0.12)));
function addStrobes(t: number) {
  if (!st.strobe) return;
  for (const l of lanes) {
    while ((l.strobeK + 1) * STROBE <= t + 1e-9) {
      l.strobeK++;
      const tk = l.strobeK * STROBE;
      if (!l.loop && l.run.arrive !== null && tk > l.run.arrive) continue;
      if (l.loop && tk > tEnd / 2) continue;
      const { p } = ballPos(l, P.sAt(l.run, tk));
      l.ghostM.push(...Matrix.Translation(p.x, p.y, p.z).asArray());
      l.ghost.thinInstanceSetBuffer("matrix", new Float32Array(l.ghostM), 16); l.ghost.isVisible = true;
    }
  }
  if (built.arc) {
    const { phi, H } = built.arc;
    while ((ghostRingK + 1) * STROBE <= t + 1e-9 && (ghostRingK + 1) * STROBE <= ringRuns) {
      ghostRingK++;
      const d = 0.5 * G_EFF() * (ghostRingK * STROBE) ** 2, f = arcFrom(d, H);
      if (f >= phi) continue;
      for (const path of f > 0 ? [arcPts(d, 0.008, -phi, -f), arcPts(d, 0.008, f, phi)] : [arcPts(d, 0.008, -phi, phi, 72)]) {
        const m = MeshBuilder.CreateTube("garc", { path, radius: 0.0038, tessellation: 6 }, scene);
        const gm = mat("garcM", "#d08a00", { alpha: 0.75, emissive: 0.7 }); gm.disableLighting = true; m.material = gm; m.parent = root; glow.addExcludedMesh(m);
        ghostRings.push(m);
      }
    }
  }
  if (built.ring) {
    while ((ghostRingK + 1) * STROBE <= t + 1e-9 && (ghostRingK + 1) * STROBE <= ringRuns) {
      ghostRingK++;
      if (ringFade(ringDev(ghostRingK * STROBE)) < 0.5) continue;      // 원이 깨진 뒤에는 자국을 남기지 않는다
      const d = 0.5 * G_EFF() * (ghostRingK * STROBE) ** 2;
      const m = MeshBuilder.CreateTube("gring", { path: circlePts(d, VERT ? RING_H() - 0.002 : 0.004, 72), radius: 0.0032, tessellation: 6 }, scene);
      const gm = mat("gringM", "#e0a800", { alpha: 0.6, emissive: 0.7 }); gm.disableLighting = true; m.material = gm; m.parent = root; glow.addExcludedMesh(m);
      ghostRings.push(m);
    }
  }
}
let audio: AudioContext | null = null;
function ding(rank: number) {
  if (!st.sound) return;
  audio ??= new AudioContext();
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.type = "sine"; o.frequency.value = [1046, 880, 784, 698, 587, 523][Math.min(rank, 5)];
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.65);
}

const UP = new Vector3(0, 0, -1);    // 판의 법선 (root 좌표)
function render(t: number) {
  const g = G_EFF();
  const order = lanes.filter(l => !l.loop && l.run.arrive !== null).sort((a, b) => a.run.arrive! - b.run.arrive!);
  for (const l of lanes) {
    const s = P.sAt(l.run, t), { q, p } = ballPos(l, s);
    l.ball.position = p;
    // 판 위를 미끄러짐 없이 구른다: 회전축 = 법선 × 진행 방향, 각 = Δs / R
    const ds = s - l.lastS; l.lastS = s;
    if (st.rolling && !l.noTrack && Math.abs(ds) > 1e-7) {
      const axis = VERT ? new Vector3(0, 0, -1) : Vector3.Cross(UP, new Vector3(q.tx, q.ty, 0)).normalize();
      l.ball.rotationQuaternion = Quaternion.RotationAxis(axis, ds / BALL_R).multiply(l.ball.rotationQuaternion!);
    }
    const arrived = !l.loop && l.run.arrive !== null && t >= l.run.arrive;
    if (arrived && !l.dinged) { l.dinged = true; if (st.playing) ding(order.indexOf(l)); }
    if (l.tagEl) {
      const rank = order.indexOf(l);
      l.tagEl.innerHTML = `<span class="dot" style="background:${l.color}"></span>${l.name}${arrived ? ` · ${rank + 1}위 ${l.run.arrive!.toFixed(3)} s` : ""}`;
      l.tagEl.classList.toggle("win", arrived && rank === 0);
    }
  }
  // 갈릴레이 원
  const dev: number[] = lanes.map(() => 0);
  if (built.arc && arcL && arcR) {
    const { phi, H } = built.arc, d = 0.5 * g * t * t, f = arcFrom(d, H), on = t > 0.002 && f < phi - 1e-3;
    lanes.forEach((l, i) => { const q = P.at(l.path, P.sAt(l.run, t)); dev[i] = t > l.run.arrive! ? -1 : Math.abs(Math.hypot(q.x, q.y + d / 2) - d / 2); });
    arcL.setEnabled(on); arcR.setEnabled(on); arcRest?.setEnabled(on);
    if (on) {
      MeshBuilder.CreateTube("arcL", { path: arcPts(d, BALL_R, -phi, -f), instance: arcL });
      MeshBuilder.CreateTube("arcR", { path: arcPts(d, BALL_R, f, phi), instance: arcR });
      if (arcRest) MeshBuilder.CreateTube("arcRest", { path: arcPts(d, BALL_R, phi, Math.PI - phi, 72), instance: arcRest });
    }
  }
  if (built.ring && ring) {
    const d = 0.5 * g * Math.min(t, ringRuns) ** 2;
    lanes.forEach((l, i) => { const q = P.at(l.path, P.sAt(l.run, t)); dev[i] = l.run.arrive !== null && t > l.run.arrive ? -1 : Math.abs(Math.hypot(q.x, q.y + d / 2) - d / 2); });
    const fade = ringFade(ringDev(t));
    const showRing = t > 0.002 && t <= ringRuns + 0.02 && fade > 0.02;
    ringMat!.alpha = fade; ringFillMat!.alpha = 0.16 * fade;
    ring.setEnabled(showRing); ringFill?.setEnabled(showRing);
    if (showRing && Math.abs(ringT - t) > 1e-6) {
      MeshBuilder.CreateTube("ring", { path: circlePts(d, RING_H()), instance: ring });
      if (ringFill) { ringFill.position = L3(0, -d / 2, VERT ? RING_H() - 0.004 : 0.003); ringFill.scaling.set(d, d, 1); }
      ringT = t;
    }
  }
  lastInfo = lanes.map((l, i) => ({ lane: l, run: l.run, dev: dev[i] }));
  extraTick?.(t, lastInfo);
  $("clock").textContent = `t = ${t.toFixed(3)} s`;
  ($("scrub") as HTMLInputElement).value = String(t);
  panelDirty = true;
}
let lastInfo: RunInfo[] = [], panelDirty = true, panelClock = 0;
function drawPanel() {
  const rows: [string, string, string?][] = [...(SCENES[st.tab].geo || SCENES[st.tab].vertical || UPRIGHT() ? [] : [["비탈면 기울기 α", `${st.slope}°  (판 방향 중력 g sin α = ${(P.G * SIN()).toFixed(2)} m/s²)`] as [string, string]]), ...built.readouts(st.t, lastInfo, G_EFF())];
  $("readouts").innerHTML = rows.map(([k, v, c], i) => `<div class="ro ${c ?? ""} ${i === 0 ? "wide" : ""}"><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  $("graph").style.height = `${built.graphH ?? 220}px`;
  const gc = $<HTMLCanvasElement>("graph"), dpr = Math.min(2, devicePixelRatio || 1), w = gc.clientWidth, h = gc.clientHeight;
  if (gc.width !== Math.round(w * dpr) || gc.height !== Math.round(h * dpr)) { gc.width = Math.round(w * dpr); gc.height = Math.round(h * dpr); }
  const c = gc.getContext("2d")!; c.setTransform(dpr, 0, 0, dpr, 0, 0);
  built.graph(c, w, h, st.t, lastInfo, G_EFF());
}

/* ── 이름표 투영 ── */
function placeTags() {
  const w = engine.getRenderWidth(), h = engine.getRenderHeight(), vp = cam.viewport.toGlobal(w, h), M = scene.getTransformMatrix();
  const sx = canvas.clientWidth / w, sy = canvas.clientHeight / h;
  const put = (el: HTMLElement, p: Vector3, dy: number) => {
    const s = Vector3.Project(p, Matrix.Identity(), M, vp);
    if (s.z < 0 || s.z > 1 || !st.tags) { el.style.display = "none"; return; }
    el.style.display = ""; el.style.transform = `translate(${s.x * sx - el.offsetWidth / 2}px, ${s.y * sy - el.offsetHeight / 2 + dy}px)`;
  };
  if (!root) return;
  lanes.forEach(l => { if (l.tagEl) put(l.tagEl, l.ball.getAbsolutePosition(), -24); });
  markEls.forEach(m => put(m.el, m.world ? m.p : toWorld(m.p), 0));
}

/* ── 사진기 시점 ── */
let curCam = "oblique", camTouched = false;
const CAMS: [string, string][] = [["oblique", "비스듬히"], ["side", "옆에서 (비탈면 하나)"], ["normal", "비탈면 정면"], ["top", "위에서"]];
function setCam(k: string) {
  curCam = k;
  const a = UPRIGHT() ? Math.PI / 2 : (st.slope * Math.PI) / 180, asp = canvas.clientWidth / Math.max(1, canvas.clientHeight), vh = 2 * Math.tan(cam.fov / 2);
  const fit = Math.max(boardH / vh, boardW / (vh * asp)) * 1.12;
  if (VERT) {
    // 세로 경주로: 블록의 가운데를 보고, ‘옆에서’ = 곡선 옆모습이 그대로 보이는 앞면
    const yc = (VERT.yBase + boardH - 0.5 + VERT.yBase) / 2 + off.y;
    cam.target = new Vector3(0, yc, -VERT.front / 2);
    if (k === "side") { cam.alpha = -Math.PI / 2; cam.beta = Math.PI / 2 - 0.02; cam.radius = fit; }
    else if (k === "normal") { cam.alpha = -Math.PI / 2 + 0.75; cam.beta = 1.15; cam.radius = fit * 1.15; }
    else if (k === "top") { cam.alpha = -Math.PI / 2; cam.beta = 0.15; cam.radius = fit; }
    else { cam.alpha = -Math.PI / 2 - 0.62; cam.beta = 0.72; cam.radius = fit * 1.12; }
  } else {
    cam.target = new Vector3(0, 0, 0);
    if (k === "normal") { cam.alpha = -Math.PI / 2; cam.beta = a; cam.radius = fit; }
    else if (k === "side") { cam.alpha = Math.PI; cam.beta = Math.PI / 2 - 0.04; cam.radius = Math.max(boardH * 1.6, 3); }
    else if (k === "top") { cam.alpha = -Math.PI / 2; cam.beta = 0.12; cam.radius = fit; }
    else if (built.arc) { cam.alpha = -Math.PI / 2 - 0.62; cam.beta = Math.min(1.2, a + 0.62); cam.radius = fit * 1.28; }       // 비탈이 잘 보이게 낮은 시점
    else { cam.alpha = -Math.PI / 2 - 0.42; cam.beta = Math.min(1.1, a + 0.32); cam.radius = fit * (1.05 + 0.12 * Math.min(2, Math.max(0, boardW / boardH - 1.4))); }   // 옆으로 넓은 판은 비스듬히 볼 때 가장자리가 잘리지 않게 조금 물러난다
  }
  document.querySelectorAll<HTMLButtonElement>("#cams button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.k === k)));
}

/* ── 세로 경주로: 곡선 하나 = 홈을 판 블록 하나 ──
 *  옆면(앞 · 뒤)은 바닥에서 곡선(+턱)까지 채운 면, 위는 턱 · 안쪽 벽 · 홈 바닥. B 뒤로는 평평한 주로가 이어진다. */
const RUNOUT = 0.9;
function vTrack(path: P.Path, h0: number, h1: number, yBase: number, color: string, i: number) {
  const trackM = mat("trackM", "#e6eef6", { spec: 0.25 }); trackM.backFaceCulling = false;
  const grooveM = mat("grooveM", "#b8cadc", { spec: 0.15, emissive: 0.35 }); grooveM.backFaceCulling = false;
  const pts = thin(path, 320).slice();
  const e = pts[pts.length - 1];
  for (let k = 1; k <= 12; k++) pts.push({ x: e.x + (RUNOUT * k) / 12, y: e.y });
  const nrm = pts.map((_, k) => { const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)], L = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: -(b.y - a.y) / L, y: (b.x - a.x) / L }; });
  const up = pts.map((p, k) => ({ x: p.x + nrm[k].x * LIP, y: p.y + nrm[k].y * LIP }));
  const at = (arr: P.V2[], h: number) => arr.map(p => L3(p.x, p.y, h));
  const base = up.map(p => ({ x: p.x, y: yBase }));
  const mk = (name: string, paths: Vector3[][], m: StandardMaterial) => {
    const r = MeshBuilder.CreateRibbon(name, { pathArray: paths, sideOrientation: Mesh.DOUBLESIDE }, scene);
    r.parent = root; r.material = m; r.receiveShadows = true; r.isPickable = false; return r;
  };
  const a0 = h0 + WALL, a1 = h1 - WALL;
  mk("lip", [at(up, h0), at(up, a0)], trackM); mk("lip", [at(up, a1), at(up, h1)], trackM);
  mk("wall", [at(up, a0), at(pts, a0)], grooveM); mk("wall", [at(pts, a1), at(up, a1)], grooveM);
  mk("floor", [at(pts, a0), at(pts, a1)], grooveM);
  mk("side", [at(base, h0), at(up, h0)], trackM); mk("side", [at(base, h1), at(up, h1)], trackM);
  const cap = (k: number) => mk("cap", [[L3(base[k].x, base[k].y, h0), L3(base[k].x, base[k].y, h1)], [L3(up[k].x, up[k].y, h0), L3(up[k].x, up[k].y, h1)]], trackM);
  cap(0); cap(pts.length - 1);
  // 홈 바닥 가운데 색 띠 (어느 곡선인지)
  const lm = mat("laneStripe" + i, color, { emissive: 0.45, spec: 0 });
  const hc = (h0 + h1) / 2, st2 = tube("stripe", pts.map((p, k) => L3(p.x + nrm[k].x * 0.002, p.y + nrm[k].y * 0.002, hc)), 0.004, lm);
  st2.scaling.z = 1; glow.addExcludedMesh(st2);
  // 앞쪽 옆면에 곡선 색으로 옆모습 선
  for (const hh of [h0 - 0.002, h1 + 0.002]) tube("profile", pts.map((p, k) => L3(up[k].x, up[k].y, hh)), 0.004, lm);
}
function finishBanner(x: number, y: number, color: string) {
  const V = VERT!, top = y + 0.95, yb = V.yBase;
  const pm = mat("postM", "#8a3a2a", { spec: 0.4 });
  for (const h of [-0.05, V.front + 0.05]) {
    const post = MeshBuilder.CreateCylinder("post", { diameter: 0.025, height: top - yb + 0.06 }, scene); post.parent = root;
    post.position = L3(x + 0.03, (top + yb) / 2, h); post.material = pm; shadows.addShadowCaster(post);
  }
  const ban = MeshBuilder.CreatePlane("banner", { width: V.front + 0.1, height: 0.24 }, scene); ban.parent = root;
  ban.rotation.y = Math.PI / 2; ban.position = L3(x + 0.03, top - 0.14, V.front / 2);
  const bt = new DynamicTexture("bannerT", { width: 1024, height: 240 }, scene, true), c = bt.getContext() as CanvasRenderingContext2D;
  c.fillStyle = "#ffffff"; c.fillRect(0, 0, 1024, 240);
  for (let a = 0; a < 64; a++) for (let b = 0; b < 2; b++) { c.fillStyle = (a + b) % 2 ? "#111" : "#fff"; c.fillRect(a * 16, b * 16, 16, 16); c.fillRect(a * 16, 208 + b * 16, 16, 16); }
  c.fillStyle = "#1a2b3c"; c.font = "bold 120px 'Noto Sans KR', system-ui, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("🏁 결승 B", 512, 124);
  bt.update();
  const bm = new StandardMaterial("bannerM", scene); bm.diffuseTexture = bt; bm.backFaceCulling = false; bm.emissiveColor = new Color3(0.35, 0.35, 0.35); ban.material = bm;
  // 홈마다 보라 결승선 (B 바로 뒤 평평한 바닥)
  const lm = mat("finLine", "#9b2fd4", { emissive: 0.5 }); lm.disableLighting = true;
  for (let k = 0; k < Math.round(V.front / V.laneW); k++) {
    const hc = V.laneW * (k + 0.5), bx = MeshBuilder.CreateBox("finLine", { width: 0.018, height: 0.004, depth: V.laneW - 2 * WALL }, scene);
    bx.parent = root; bx.position = L3(x + 0.03, y + 0.003, hc); bx.material = lm;
  }
  return { set(k: number, col?: string) { bm.emissiveColor = C3(col ?? color).scale(0.25 + 0.5 * k); lm.emissiveColor = C3("#c45cff").scale(0.4 + 0.6 * k); } };
}
$("cams").innerHTML = CAMS.map(c => `<button type="button" data-k="${c[0]}">${c[1]}</button>`).join("");
$("cams").addEventListener("click", e => { const b = (e.target as HTMLElement).closest("button"); if (b) { camTouched = true; setCam(b.dataset.k!); } });

/* ── 탭 · 조작 ── */
function tabs() {
  $("tabs").innerHTML = SCENES.map((s, i) => `<button type="button" role="tab" aria-selected="${i === st.tab}" data-i="${i}"><span class="ico">${s.icon}</span>${s.tab}</button>`).join("");
}
$("tabs").addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest("button"); if (!b) return;
  st.tab = +b.dataset.i!; location.hash = SCENES[st.tab].id; camTouched = false; if (!SCENES[st.tab].id.startsWith("tan") && curCam === "normal") curCam = "oblique"; tabs(); controls(); build(); setPlaying(true);
});
function controls() {
  const d: SceneDef = SCENES[st.tab], p = st.params[st.tab], box = $("controls");
  let h = d.geo || d.vertical || UPRIGHT() ? "" : `<div class="slider"><div class="slider-top"><label for="c-slope">비탈면 기울기 α (모든 홈이 이 한 판 위에)</label><output id="o-slope">${st.slope}°</output></div><input id="c-slope" type="range" min="5" max="60" step="1" value="${st.slope}"><small>판을 따라 작용하는 중력은 g sin α — 기울기를 바꿔도 공들의 순위와 원은 그대로, 시간만 늘거나 준다</small></div>`;
  const checks: string[] = [], btns: string[] = [];
  for (const c of d.controls) {
    if (c.kind === "button") { btns.push(`<button type="button" class="act" data-act="${c.key}"${c.note ? ` title="${c.note}"` : ""}>${c.label}</button>`); continue; }
    if (c.kind === "slider") h += `<div class="slider"><div class="slider-top"><label for="c-${c.key}">${c.label}</label><output id="o-${c.key}">${c.fmt(p[c.key] as number)}</output>${c.num ? `<input class="num" id="n-${c.key}" data-n="${c.key}" type="number" min="${c.num[0]}" max="${c.num[1]}" step="0.01" value="${p[c.key]}" aria-label="${c.label} 직접 입력">` : ""}</div><input id="c-${c.key}" data-k="${c.key}" type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${p[c.key]}">${c.note ? `<small>${c.note}</small>` : ""}</div>`;
    else checks.push(`<label class="check"><input type="checkbox" data-k="${c.key}" ${p[c.key] ? "checked" : ""}>${c.color ? `<span class="sw-dot" style="background:${c.color}"></span>` : ""}${c.label}</label>`);
  }
  if (checks.length) h += `<div class="checks">${checks.join("")}</div>`;
  if (btns.length) {
    const notes = d.controls.filter(c => c.kind === "button" && c.note).map(c => (c as { note: string }).note);
    h += `<div class="acts">${btns.join("")}</div>${notes.length ? `<small class="act-note">${notes.join(" · ")}</small>` : ""}`;
  }
  if (!d.geo && !SLIDE()) h += `<div class="sel"><label for="g-mode">공의 운동</label><select id="g-mode"><option value="roll" ${st.rolling ? "selected" : ""}>구른다 (속이 찬 공, × 5/7)</option><option value="slide" ${!st.rolling ? "selected" : ""}>미끄러진다 (마찰 없음)</option></select></div>`;
  h += `<div class="checks">
    ${d.geo ? "" : `<label class="check"><input type="checkbox" id="g-strobe" ${st.strobe ? "checked" : ""}>스트로보 잔상 (0.1 s 마다)</label>`}
    <label class="check"><input type="checkbox" id="g-tags" ${st.tags ? "checked" : ""}>이름표</label>
    <label class="check"><input type="checkbox" id="g-loop" ${st.loop ? "checked" : ""}>끝나면 다시 ${d.geo ? "굴리기" : "출발"}</label>
    ${d.geo ? "" : `<label class="check"><input type="checkbox" id="g-sound" ${st.sound ? "checked" : ""}>🔔 도착 소리</label>`}</div>`;
  box.innerHTML = h;
  box.querySelectorAll<HTMLButtonElement>("button[data-act]").forEach(b => b.addEventListener("click", () => {
    d.actions?.[b.dataset.act!]?.(p, G_EFF(), keepCam => { build(keepCam); setPlaying(true); });
  }));
  box.querySelectorAll<HTMLInputElement>("input[data-k]").forEach(inp => inp.addEventListener("input", () => {
    const k = inp.dataset.k!, c = d.controls.find(x => x.key === k)!;
    if (inp.type === "checkbox") { p[k] = inp.checked; if (d.slide) { camTouched = false; build(); controls(); setPlaying(true); return; } }
    else { p[k] = +inp.value; if (c.kind === "slider") { $("o-" + k).textContent = c.fmt(+inp.value); const n = document.getElementById("n-" + k) as HTMLInputElement | null; if (n) n.value = inp.value; } }
    build(); setPlaying(true);
  }));
  box.querySelectorAll<HTMLInputElement>("input[data-n]").forEach(inp => inp.addEventListener("change", () => {
    const k = inp.dataset.n!, c = d.controls.find(x => x.key === k)!;
    if (c.kind !== "slider" || !c.num) return;
    let v = parseFloat(inp.value); if (!Number.isFinite(v)) v = p[k] as number;
    v = Math.min(c.num[1], Math.max(c.num[0], Math.round(v * 1000) / 1000)); inp.value = String(v);
    p[k] = v; ($("c-" + k) as HTMLInputElement).value = String(v); $("o-" + k).textContent = c.fmt(v);
    build(); setPlaying(true);
  }));
  document.getElementById("c-slope")?.addEventListener("input", e => { st.slope = +(e.target as HTMLInputElement).value; $("o-slope").textContent = `${st.slope}°`; build(); setPlaying(true); });
  const on = (id: string, f: (el: HTMLInputElement) => void) => document.getElementById(id)?.addEventListener("change", e => f(e.target as HTMLInputElement));
  on("g-mode", el => { st.rolling = el.value === "roll"; build(); setPlaying(true); });
  on("g-strobe", el => { st.strobe = el.checked; clearGhosts(); addStrobes(st.t); });
  on("g-tags", el => { st.tags = el.checked; });
  on("g-loop", el => { st.loop = el.checked; });
  on("g-sound", el => { st.sound = el.checked; if (el.checked) { audio ??= new AudioContext(); audio.resume(); } });
}

function setPlaying(v: boolean) {
  st.playing = v; $("pause").setAttribute("aria-pressed", String(!v)); $("pause").textContent = v ? "❚❚ 멈춤" : "▶ 계속";
}
$("go").addEventListener("click", () => reset(true));
$("pause").addEventListener("click", () => { if (!st.playing && st.t >= tEnd - 1e-6) reset(true); else setPlaying(!st.playing); });
$("slow").addEventListener("input", e => { st.slow = +(e.target as HTMLInputElement).value; $("slow-out").textContent = `×${st.slow}`; });
$("scrub").addEventListener("input", e => {
  setPlaying(false); const t = +(e.target as HTMLInputElement).value;
  if (t < st.t) clearGhosts();
  st.t = t; addStrobes(t); render(t);
});
$("fullscreen").addEventListener("click", () => { document.fullscreenElement ? document.exitFullscreen() : $("stage").requestFullscreen(); });
addEventListener("keydown", e => {
  if ((e.target as HTMLElement).tagName === "INPUT" || (e.target as HTMLElement).tagName === "SELECT") return;
  if (e.code === "Space") { e.preventDefault(); $("pause").click(); }
  if (e.key === "r" || e.key === "R") reset(true);
});
addEventListener("resize", () => engine.resize());

/* ── 손잡이 끌기: 판 평면(root 의 z = 0)과 시선의 교점 ── */
function boardPoint(): P.V2 | null {
  if (!root) return null;
  const ray = scene.createPickingRay(scene.pointerX, scene.pointerY, Matrix.Identity(), cam);
  const inv = root.getWorldMatrix().clone().invert();
  const o = Vector3.TransformCoordinates(ray.origin, inv), d = Vector3.TransformNormal(ray.direction, inv);
  if (Math.abs(d.z) < 1e-9) return null;
  const k = -o.z / d.z; if (k < 0) return null;
  return { x: o.x + d.x * k - off.x, y: o.y + d.y * k - off.y };
}
/** 판 위 클릭 점에서 가장 가까운 손잡이 (작은 공이라도 쉽게 잡히게 10 cm 안이면 잡는다) */
function nearHandle(): number {
  const hd = built?.handles, q = boardPoint(); if (!hd || !q) return -1;
  let best = -1, bd = 0.1;
  hd.pts.forEach((h, i) => { const d = Math.hypot(h.x - q.x, h.y - q.y); if (d < bd) { bd = d; best = i; } });
  return best;
}
scene.onPointerObservable.add(pi => {
  const hd = built?.handles;
  if (!hd) return;
  if (pi.type === PointerEventTypes.POINTERDOWN && pi.event.button === 0) {
    const hi = nearHandle();
    if (hi >= 0) {
      dragI = hi; dragPts = hd.pts.map(q => ({ ...q }));
      cam.detachControl(); setPlaying(false); preview?.setEnabled(true); canvas.style.cursor = "grabbing";
    }
  } else if (pi.type === PointerEventTypes.POINTERMOVE) {
    if (dragPts && dragI >= 0) {
      const q = boardPoint(); if (!q) return;
      dragPts[dragI] = hd.clamp(q);
      handleMeshes[dragI].position = L3(dragPts[dragI].x, dragPts[dragI].y, 0.045);
      if (preview) MeshBuilder.CreateTube("preview", { path: hd.preview(dragPts).map(p => L3(p.x, p.y, 0.012)), instance: preview });
    } else {
      canvas.style.cursor = nearHandle() >= 0 ? "grab" : "";
    }
  } else if (pi.type === PointerEventTypes.POINTERUP && dragPts) {
    const pts = dragPts; dragPts = null; dragI = -1; canvas.style.cursor = "";
    cam.attachControl(canvas, true);
    hd.commit(pts); build(true); setPlaying(true);
  }
});

/* ── 고리 ── */
let hold = 0;
engine.runRenderLoop(() => {
  const dt = Math.min(0.05, engine.getDeltaTime() / 1000);
  if (st.playing) {
    if (st.t < tEnd) { st.t = Math.min(tEnd, st.t + dt * st.slow); addStrobes(st.t); render(st.t); hold = 0; }
    else { hold += dt; if (hold > 1.6) { hold = 0; if (st.loop) reset(true); else setPlaying(false); } }
  }
  panelClock += dt;
  if (panelDirty && panelClock > 0.08) { panelClock = 0; panelDirty = false; drawPanel(); }
  scene.render();
  placeTags();
});

const hi = SCENES.findIndex(s => "#" + s.id === location.hash);
if (hi >= 0) st.tab = hi;
tabs(); controls(); build(); setPlaying(true);
(window as any).BrachApp = { st, scene, engine, setCam, reset, build };
