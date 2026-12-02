import "./styles.css";
import {
  ArcRotateCamera, Color3, Color4, DirectionalLight, DynamicTexture, Engine, GlowLayer, HemisphericLight, Matrix, Mesh, MeshBuilder,
  Scene, ShadowGenerator, StandardMaterial, TransformNode, Vector3,
} from "@babylonjs/core";
import * as P from "./physics";
import { SCENES, type Built, type Kit, type LaneDef, type Params, type RunInfo, type SceneDef } from "./scenes";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("canvas");
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
const scene = new Scene(engine);
scene.clearColor = new Color4(0, 0, 0, 0);

const cam = new ArcRotateCamera("cam", -Math.PI / 2, Math.PI / 2, 8, Vector3.Zero(), scene);
cam.attachControl(canvas, true);
cam.wheelPrecision = 60; cam.panningSensibility = 600; cam.minZ = 0.05; cam.lowerRadiusLimit = 0.5; cam.upperRadiusLimit = 40; cam.fov = 0.75;
cam.wheelDeltaPercentage = 0.01;

const hemi = new HemisphericLight("hemi", new Vector3(0, 1, -0.3), scene);
hemi.intensity = 0.75; hemi.groundColor = new Color3(0.35, 0.45, 0.55);
const sun = new DirectionalLight("sun", new Vector3(0.35, -0.7, 1), scene);
sun.position = new Vector3(-6, 10, -10); sun.intensity = 0.9;
const shadows = new ShadowGenerator(2048, sun);
shadows.useBlurExponentialShadowMap = true; shadows.blurKernel = 16; shadows.darkness = 0.45;
const glow = new GlowLayer("glow", scene, { blurKernelSize: 32 }); glow.intensity = 0.7;

/* ── 상태 ── */
const st = {
  tab: 0, t: 0, playing: false, slow: 0.25, rolling: true, spread: false, strobe: true, tags: true, loop: true, sound: false,
  params: SCENES.map(s => ({ ...s.params })) as Params[],
};
const G_EFF = () => P.G * (st.rolling ? 5 / 7 : 1);
const BALL_R = 0.06, RAIL_R = 0.011, RAIL_GAP = 0.034, H_BALL = Math.sqrt((BALL_R + RAIL_R) ** 2 - RAIL_GAP ** 2);
const STROBE = 0.1;

interface Lane extends LaneDef {
  run: P.Run; z: number; ball: Mesh; ghost: Mesh; ghostM: number[]; strobeK: number; tagEl?: HTMLElement; dinged: boolean; dir: number;
}
let built: Built, lanes: Lane[] = [], root: TransformNode | null = null, off = { x: 0, y: 0 }, tEnd = 3, extraTick: ((t: number) => void) | void;
let ringMat: StandardMaterial | null = null, ringFillMat: StandardMaterial | null = null;
let ring: Mesh | null = null, ringBack: Mesh | null = null, ringFill: Mesh | null = null, ringT = 0, ringRuns = 0;
let ghostRings: Mesh[] = [], ghostRingK = 0, zFront = 0, zBack = 0;
const markEls: { el: HTMLElement; p: Vector3 }[] = [];

const W3 = (x: number, y: number, z = 0) => new Vector3(x + off.x, y + off.y, z);
const C3 = (css: string) => { const c = document.createElement("canvas").getContext("2d")!; c.fillStyle = css; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return new Color3(d[0] / 255, d[1] / 255, d[2] / 255); };
function mat(name: string, color: string | Color3, o: { alpha?: number; emissive?: number; spec?: number } = {}) {
  const m = new StandardMaterial(name, scene), c = typeof color === "string" ? C3(color) : color;
  m.diffuseColor = c; m.specularColor = new Color3(1, 1, 1).scale(o.spec ?? 0.5); m.specularPower = 64;
  if (o.emissive) m.emissiveColor = c.scale(o.emissive);
  if (o.alpha !== undefined && o.alpha < 1) { m.alpha = o.alpha; }
  return m;
}
function ballMat(name: string, color: string) {
  const tex = new DynamicTexture(name + "Tex", { width: 256, height: 128 }, scene, true);
  const c = tex.getContext() as CanvasRenderingContext2D;
  c.fillStyle = color; c.fillRect(0, 0, 256, 128);
  c.fillStyle = "rgba(255,255,255,.92)"; c.fillRect(0, 54, 256, 20);           // 적도 띠: 구르는 모습이 보이게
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
const circlePts = (d: number, z: number, n = 96) => Array.from({ length: n + 1 }, (_, i) => { const a = (i / n) * Math.PI * 2; return W3((d / 2) * Math.sin(a), -d / 2 + (d / 2) * Math.cos(a), z); });

/* ── 장면 만들기 ── */
function build() {
  root?.dispose(false, true);
  ghostRings = []; ghostRingK = 0;
  $("tags").innerHTML = ""; markEls.length = 0;
  root = new TransformNode("root", scene);
  const def = SCENES[st.tab], g = G_EFF();
  built = def.build(st.params[st.tab], g);
  const spread = st.spread || !!built.forceSpread;
  const n = built.lanes.length, gapZ = n > 12 ? 0.2 : 0.3;

  // 경계 → 가운데 맞춤
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const l of built.lanes) for (const p of l.path.pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  off = { x: -(x0 + x1) / 2, y: -(y0 + y1) / 2 };
  const wid = x1 - x0, hei = y1 - y0;
  zFront = spread ? -((n - 1) / 2) * gapZ : 0; zBack = -zFront;

  // 뒤판 (모눈)
  const bw = wid + 1.6, bh = hei + 1.4, bz = zBack + 0.32;
  const board = MeshBuilder.CreatePlane("board", { width: bw, height: bh }, scene); board.parent = root; board.position.set(0, 0, bz);
  const gt = new DynamicTexture("grid", { width: 2048, height: Math.round(2048 * bh / bw) }, scene, true);
  { const c = gt.getContext() as CanvasRenderingContext2D, W = gt.getSize().width, H = gt.getSize().height, s = W / bw;
    c.fillStyle = "#dbe8f2"; c.fillRect(0, 0, W, H);
    for (let k = 0; k <= bw / 0.1 + 1; k++) { const x = k * 0.1 * s + (((off.x - bw / 2) % 0.1) + 0.1) % 0.1 * -s; c.fillStyle = k % 5 === 0 ? "rgba(40,110,170,.35)" : "rgba(40,110,170,.13)"; c.fillRect(x, 0, k % 5 === 0 ? 2 : 1, H); }
    for (let k = 0; k <= bh / 0.1 + 1; k++) { const y = k * 0.1 * s; c.fillStyle = k % 5 === 0 ? "rgba(40,110,170,.35)" : "rgba(40,110,170,.13)"; c.fillRect(0, y, W, k % 5 === 0 ? 2 : 1); }
    gt.update(); }
  const bm = new StandardMaterial("boardM", scene); bm.diffuseTexture = gt; bm.specularColor = new Color3(0.05, 0.05, 0.05); bm.emissiveColor = new Color3(0.02, 0.03, 0.04);
  board.material = bm; board.receiveShadows = true; board.isPickable = false;
  const frame = MeshBuilder.CreateBox("frame", { width: bw + 0.12, height: bh + 0.12, depth: 0.05 }, scene); frame.parent = root; frame.position.set(0, 0, bz + 0.04);
  frame.material = mat("frameM", "#1d5f8c", { spec: 0.3 });

  // 레일 · 공
  const railM = new Map<string, StandardMaterial>();
  lanes = built.lanes.map((d, i) => {
    const z = spread ? zFront + i * gapZ : 0;
    const shared = built.lanes.findIndex(o => o.path === d.path) !== i && !spread;   // 같은 레일(④)은 한 번만
    if (!railM.has(d.color)) railM.set(d.color, mat("rail" + i, d.color, { spec: 0.8 }));
    const rm = railM.get(d.color)!;
    if (!shared) {
      const pts = thin(d.path);
      for (const s of [-1, 1]) { const t = tube("rail", pts.map(p => W3(p.x, p.y, z + s * RAIL_GAP)), RAIL_R, rm); shadows.addShadowCaster(t); }
      // 받침 기둥: 레일 아래에서 뒤판으로
      const nPost = Math.max(2, Math.round(d.path.len / 0.7));
      for (let k = 0; k <= nPost; k++) {
        const q = P.at(d.path, (d.path.len * k) / nPost), post = MeshBuilder.CreateCylinder("post", { diameter: 0.014, height: bz - z }, scene);
        post.rotation.x = Math.PI / 2; post.position = W3(q.x, q.y, (z + bz) / 2); post.parent = root; post.material = mat("postM", "#9fb7c8", { spec: 0.6 });
      }
    }
    const ball = MeshBuilder.CreateSphere("ball" + i, { diameter: 2 * BALL_R, segments: 24 }, scene);
    ball.material = ballMat("ballM" + i, d.color); ball.parent = root; shadows.addShadowCaster(ball);
    const ghost = MeshBuilder.CreateSphere("ghost" + i, { diameter: 2 * BALL_R * 0.9, segments: 10 }, scene);
    const gm = mat("ghostM" + i, d.color, { alpha: 0.38, emissive: 0.35 }); gm.disableLighting = false; ghost.material = gm; ghost.parent = root; ghost.isVisible = false;
    glow.addExcludedMesh(ghost);
    const end = d.path.pts[d.path.pts.length - 1];
    const run = P.simulate(d.path, g, { s0: d.s0, tMax: (built.tEnd || 12) + 0.5, stopAtEnd: !d.loop });
    const ln: Lane = { ...d, run, z, ball, ghost, ghostM: [], strobeK: 0, dinged: false, dir: end.x < 0 ? -1 : 1 };
    if (d.tag) { const el = document.createElement("div"); el.className = "tag"; $("tags").appendChild(el); ln.tagEl = el; }
    return ln;
  });
  tEnd = built.tEnd || Math.max(...lanes.map(l => l.run.arrive ?? 0)) + 1.2;

  // 갈릴레이 원
  ring = ringBack = ringFill = null; ringRuns = Math.max(...lanes.map(l => l.run.arrive ?? 0));
  if (built.ring) {
    const rm = mat("ringM", "#ffd84a", { emissive: 0.9 }); rm.disableLighting = true; ringMat = rm;
    ring = MeshBuilder.CreateTube("ring", { path: circlePts(0.01, zFront - 0.09), radius: 0.012, tessellation: 8, updatable: true }, scene); ring.material = rm; ring.parent = root; glow.addExcludedMesh(ring);
    if (spread) { ringBack = MeshBuilder.CreateTube("ringB", { path: circlePts(0.01, zBack + 0.09), radius: 0.012, tessellation: 8, updatable: true }, scene); ringBack.material = rm; ringBack.parent = root; glow.addExcludedMesh(ringBack); }
    const fm = mat("ringF", "#ffd84a", { alpha: spread ? 0.1 : 0.13, emissive: 0.6 }); fm.disableLighting = true; fm.backFaceCulling = false; ringFillMat = fm;
    ringFill = spread ? MeshBuilder.CreateCylinder("ringFill", { diameter: 1, height: 1, tessellation: 64, cap: Mesh.NO_CAP }, scene) : MeshBuilder.CreateDisc("ringFill", { radius: 0.5, tessellation: 96 }, scene);
    if (spread) ringFill.rotation.x = Math.PI / 2;
    ringFill.material = fm; ringFill.parent = root; ringFill.isPickable = false; glow.addExcludedMesh(ringFill);
  }

  // 표지
  for (const m of built.marks) { const el = document.createElement("div"); el.className = "tag " + (m.cls ?? ""); el.textContent = m.text; $("tags").appendChild(el); markEls.push({ el, p: W3(m.x, m.y, zFront - 0.05) }); }

  // 장면별 덧붙이기
  const kit: Kit = {
    line(pts, color, o = {}) {
      const m = mat("kitL", color, { alpha: o.alpha, emissive: o.glow ? 0.8 : 0.35 });
      return tube("kitLine", pts.map(p => W3(p.x, p.y, o.z ?? zFront - 0.02)), o.r ?? 0.01, m);
    },
    wheel(r, color) {
      const node = new TransformNode("wheel", scene); node.parent = root;
      const m = mat("wheelM", color, { alpha: 0.9, emissive: 0.12 });
      const z = zFront - 0.12;
      const rim = MeshBuilder.CreateTorus("rim", { diameter: 2 * r, thickness: 0.025, tessellation: 96 }, scene); rim.rotation.x = Math.PI / 2; rim.parent = node; rim.material = m;
      const fill = MeshBuilder.CreateDisc("wfill", { radius: r, tessellation: 96 }, scene); fill.parent = node; const fmm = mat("wf", color, { alpha: 0.08, emissive: 0.5 }); fmm.backFaceCulling = false; fill.material = fmm; glow.addExcludedMesh(fill);
      for (let k = 0; k < 6; k++) { const sp = MeshBuilder.CreateCylinder("spoke", { diameter: 0.012, height: r }, scene); sp.parent = node; sp.material = m; const a = (k / 6) * Math.PI * 2; sp.rotation.z = a; sp.position.set(-Math.sin(a) * r / 2, Math.cos(a) * r / 2, 0); }
      const hub = MeshBuilder.CreateSphere("hub", { diameter: 0.05 }, scene); hub.parent = node; hub.material = m;
      return { set(x, y, rot) { node.position = W3(x, y, z); node.rotation.z = rot; }, show(v) { node.setEnabled(v); } };
    },
    dot(x, y, color, size = 0.06) {
      const s = MeshBuilder.CreateSphere("dot", { diameter: size }, scene); s.parent = root; const m = mat("dotM", color, { emissive: 1 }); m.disableLighting = true; s.material = m;
      const z = zFront - 0.13; s.position = W3(x, y, z);
      return { set(px, py) { s.position = W3(px, py, z); } };
    },
  };
  extraTick = built.extras?.(kit, g);

  // 사진기
  const asp = canvas.clientWidth / Math.max(1, canvas.clientHeight), vh = 2 * Math.tan(cam.fov / 2);
  if (built.forceSpread && curCam === "front") curCam = "oblique";
  const fitR = Math.max(bh / vh, bw / (vh * asp)) * 1.12 + (spread ? (zBack - zFront) * 0.5 : 0);
  cam.target = new Vector3(0, 0, (zFront + zBack) / 2); cam.radius = fitR;
  camDefault = fitR;
  setCam(curCam);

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
function reset(play = true) { st.t = 0; clearGhosts(); ringT = -1; if (play) setPlaying(true); render(0); }
function ballPos(l: Lane, s: number) {
  const q = P.at(l.path, s);
  const nx = q.tx >= 0 ? -q.ty : q.ty, ny = q.tx >= 0 ? q.tx : -q.tx;
  return { q, p: W3(q.x + nx * H_BALL, q.y + ny * H_BALL, l.z) };
}
/** 시각 t 에 공들이 갈릴레이 원(지름 ½g′t²)에서 벗어난 최대 거리 */
function ringDev(t: number) {
  const d = 0.5 * G_EFF() * t * t;
  let m = 0;
  for (const l of lanes) { if (!l.loop && l.run.arrive !== null && t > l.run.arrive) continue; const q = P.at(l.path, P.sAt(l.run, t)); m = Math.max(m, Math.abs(Math.hypot(q.x, q.y + d / 2) - d / 2)); }
  return m;
}
const ringFade = (dev: number) => Math.min(1, Math.max(0, 1 - (dev - 0.015) / 0.12));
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
  if (built.ring) {
    while ((ghostRingK + 1) * STROBE <= t + 1e-9 && (ghostRingK + 1) * STROBE <= ringRuns) {
      ghostRingK++;
      if (ringFade(ringDev(ghostRingK * STROBE)) < 0.5) continue;      // 원이 깨진 뒤에는 자국을 남기지 않는다
      const d = 0.5 * G_EFF() * (ghostRingK * STROBE) ** 2;
      const m = MeshBuilder.CreateTube("gring", { path: circlePts(d, zFront - 0.06, 72), radius: 0.004, tessellation: 6 }, scene);
      const gm = mat("gringM", "#ffd84a", { alpha: 0.45, emissive: 0.7 }); gm.disableLighting = true; m.material = gm; m.parent = root; glow.addExcludedMesh(m);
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

function render(t: number) {
  const g = G_EFF();
  // 공
  const order = lanes.filter(l => !l.loop && l.run.arrive !== null).sort((a, b) => a.run.arrive! - b.run.arrive!);
  for (const l of lanes) {
    const s = P.sAt(l.run, t), { p } = ballPos(l, s);
    l.ball.position = p;
    l.ball.rotation.z = st.rolling ? -l.dir * s / BALL_R : 0;
    const arrived = !l.loop && l.run.arrive !== null && t >= l.run.arrive;
    if (arrived && !l.dinged) { l.dinged = true; if (st.playing) ding(order.indexOf(l)); }
    if (l.tagEl) {
      const rank = order.indexOf(l);
      l.tagEl.innerHTML = `<span class="dot" style="background:${l.color}"></span>${l.name}${arrived ? ` · ${rank + 1}위 ${l.run.arrive!.toFixed(3)} s` : ""}`;
      l.tagEl.classList.toggle("win", arrived && rank === 0);
      (l.tagEl as any)._p = p;
    }
  }
  // 갈릴레이 원
  const dev: number[] = lanes.map(() => 0);
  if (built.ring && ring) {
    const fade = ringFade(ringDev(t));
    const showRing = t > 0.002 && t <= ringRuns + 0.02 && fade > 0.02;
    ringMat!.alpha = fade; ringFillMat!.alpha = (ringBack ? 0.1 : 0.13) * fade;
    const d = 0.5 * g * Math.min(t, ringRuns) ** 2;
    lanes.forEach((l, i) => { const q = P.at(l.path, P.sAt(l.run, t)); dev[i] = l.run.arrive !== null && t > l.run.arrive ? -1 : Math.abs(Math.hypot(q.x, q.y + d / 2) - d / 2); });
    ring.setEnabled(showRing); ringBack?.setEnabled(showRing); ringFill?.setEnabled(showRing);
    if (showRing && Math.abs(ringT - t) > 1e-6) {
      MeshBuilder.CreateTube("ring", { path: circlePts(d, zFront - 0.09), instance: ring });
      if (ringBack) MeshBuilder.CreateTube("ringB", { path: circlePts(d, zBack + 0.09), instance: ringBack });
      if (ringFill) {
        ringFill.position = W3(0, -d / 2, ringBack ? (zFront + zBack) / 2 : zFront - 0.085);
        if (ringBack) ringFill.scaling.set(d, zBack - zFront + 0.18, d); else ringFill.scaling.set(d, d, 1);
      }
      ringT = t;
    }
  }
  extraTick?.(t);
  // 읽은 값 · 그래프
  const info: RunInfo[] = lanes.map((l, i) => ({ lane: l, run: l.run, dev: dev[i] }));
  lastInfo = info;
  $("clock").textContent = `t = ${t.toFixed(3)} s`;
  ($("scrub") as HTMLInputElement).value = String(t);
  panelDirty = true;
}
let lastInfo: RunInfo[] = [], panelDirty = true, panelClock = 0;
function drawPanel() {
  const rows = built.readouts(st.t, lastInfo, G_EFF());
  $("readouts").innerHTML = rows.map(([k, v, c]) => `<div class="ro ${c ?? ""}"><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  const gc = $<HTMLCanvasElement>("graph"), dpr = Math.min(2, devicePixelRatio || 1), w = gc.clientWidth, h = gc.clientHeight;
  if (gc.width !== Math.round(w * dpr)) { gc.width = Math.round(w * dpr); gc.height = Math.round(h * dpr); }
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
  lanes.forEach(l => { if (l.tagEl && (l.tagEl as any)._p) put(l.tagEl, (l.tagEl as any)._p, -22); });
  markEls.forEach(m => put(m.el, m.p, 0));
}

/* ── 사진기 시점 ── */
let curCam = "front", camDefault = 8;
const CAMS: [string, string, number, number, number][] = [["front", "정면", -Math.PI / 2, Math.PI / 2, 1], ["oblique", "비스듬히", -Math.PI / 2 - 0.55, 1.2, 1.05], ["side", "옆에서 (레일 앞뒤)", -Math.PI / 2 - 1.15, 1.35, 1.0], ["close", "출발점 가까이", -Math.PI / 2 - 0.25, 1.45, 0.42]];
function setCam(k: string) {
  curCam = k; const c = CAMS.find(x => x[0] === k)!;
  cam.alpha = c[2]; cam.beta = c[3]; cam.radius = camDefault * c[4];
  if (k === "close" && lanes.length) { const tg = lanes[0].path.pts[0]; cam.target = W3(tg.x + 0.4, tg.y - 0.5, (zFront + zBack) / 2); }
  else cam.target = new Vector3(0, 0, (zFront + zBack) / 2);
  document.querySelectorAll<HTMLButtonElement>("#cams button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.k === k)));
}
$("cams").innerHTML = CAMS.map(c => `<button type="button" data-k="${c[0]}">${c[1]}</button>`).join("");
$("cams").addEventListener("click", e => { const b = (e.target as HTMLElement).closest("button"); if (b) setCam(b.dataset.k!); });

/* ── 탭 · 조작 ── */
function tabs() {
  $("tabs").innerHTML = SCENES.map((s, i) => `<button type="button" role="tab" aria-selected="${i === st.tab}" data-i="${i}"><span class="ico">${s.icon}</span>${s.tab}</button>`).join("");
}
$("tabs").addEventListener("click", e => {
  const b = (e.target as HTMLElement).closest("button"); if (!b) return;
  st.tab = +b.dataset.i!; location.hash = SCENES[st.tab].id; tabs(); controls(); build(); setPlaying(true);
});
function controls() {
  const d: SceneDef = SCENES[st.tab], p = st.params[st.tab], box = $("controls");
  let h = "";
  const checks: string[] = [];
  for (const c of d.controls) {
    if (c.kind === "slider") h += `<div class="slider"><div class="slider-top"><label for="c-${c.key}">${c.label}</label><output id="o-${c.key}">${c.fmt(p[c.key] as number)}</output></div><input id="c-${c.key}" data-k="${c.key}" type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${p[c.key]}">${c.note ? `<small>${c.note}</small>` : ""}</div>`;
    else checks.push(`<label class="check"><input type="checkbox" data-k="${c.key}" ${p[c.key] ? "checked" : ""}>${c.color ? `<span class="sw-dot" style="background:${c.color}"></span>` : ""}${c.label}</label>`);
  }
  if (checks.length) h += `<div class="checks">${checks.join("")}</div>`;
  h += `<div class="sel"><label for="g-mode">공의 운동</label><select id="g-mode"><option value="roll" ${st.rolling ? "selected" : ""}>구른다 (속이 찬 공, g′ = 5/7 g)</option><option value="slide" ${!st.rolling ? "selected" : ""}>미끄러진다 (마찰 없음, g′ = g)</option></select></div>`;
  h += `<div class="checks">
    <label class="check"><input type="checkbox" id="g-strobe" ${st.strobe ? "checked" : ""}>스트로보 잔상 (0.1 s 마다)</label>
    <label class="check" ${d.id === "tauto" ? "hidden" : ""}><input type="checkbox" id="g-spread" ${st.spread ? "checked" : ""}>레일 앞뒤로 펼치기</label>
    <label class="check"><input type="checkbox" id="g-tags" ${st.tags ? "checked" : ""}>이름표</label>
    <label class="check"><input type="checkbox" id="g-loop" ${st.loop ? "checked" : ""}>끝나면 다시 출발</label>
    <label class="check"><input type="checkbox" id="g-sound" ${st.sound ? "checked" : ""}>🔔 도착 소리</label></div>`;
  box.innerHTML = h;
  box.querySelectorAll<HTMLInputElement>("input[data-k]").forEach(inp => inp.addEventListener("input", () => {
    const k = inp.dataset.k!, c = d.controls.find(x => x.key === k)!;
    if (inp.type === "checkbox") p[k] = inp.checked;
    else { p[k] = +inp.value; if (c.kind === "slider") $("o-" + k).textContent = c.fmt(+inp.value); }
    build(); setPlaying(true);
  }));
  const on = (id: string, f: (el: HTMLInputElement) => void) => $(id).addEventListener("change", e => f(e.target as HTMLInputElement));
  on("g-mode", el => { st.rolling = el.value === "roll"; build(); setPlaying(true); });
  on("g-strobe", el => { st.strobe = el.checked; clearGhosts(); addStrobes(st.t); });
  on("g-spread", el => { st.spread = el.checked; build(); setPlaying(true); });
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
tabs(); controls(); build(); setCam("front"); setPlaying(true);
(window as any).BrachApp = { st, scene, engine, setCam, reset, build };
