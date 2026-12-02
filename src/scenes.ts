/* 네 가지 실험 장면: 곡선(레일) · 표지 · 읽은 값 · 그래프 · 설명 */
import * as P from "./physics";

export type Params = Record<string, number | boolean>;
export type Ctl =
  | { kind: "slider"; key: string; label: string; min: number; max: number; step: number; fmt: (v: number) => string; note?: string }
  | { kind: "check"; key: string; label: string; color?: string };

export interface LaneDef { key: string; name: string; color: string; path: P.Path; s0?: number; tag?: boolean; loop?: boolean }
export interface RunInfo { lane: LaneDef; run: P.Run; dev: number }
export interface Mark { text: string; x: number; y: number; cls?: string }

/** 장면이 3차원 덧붙이기(구름원 등)를 만들 때 쓰는 도구 */
export interface Kit {
  line(pts: P.V2[], color: string, o?: { r?: number; alpha?: number; glow?: boolean; z?: number }): unknown;
  wheel(r: number, color: string): { set(x: number, y: number, rot: number): void; show(v: boolean): void };
  dot(x: number, y: number, color: string, size?: number): { set(x: number, y: number): void };
  /** 판 위에 놓인 빛나는 고리 (결승 표시) */
  marker(x: number, y: number, r: number, color: string): { set(intensity: number, color?: string): void };
  /** 출발 막대: lift 0 → 1 이면 판에서 들려 사라진다 */
  gate(x0: number, x1: number, y: number, color: string): { lift(v: number): void };
}

export interface Built {
  lanes: LaneDef[];
  ring?: boolean;            // 갈릴레이 원(같은 시각에 모든 공이 놓이는 원)
  /** ① 비탈길: 공들이 이루는 원호만 그린다. phi = 가장 바깥 길의 방향각, H = 아래 끝선까지 거리, rest = 원의 나머지 부분도 가는 선으로 */
  arc?: { phi: number; H: number; rest: boolean };
  tEnd: number;
  extras?(k: Kit, g: number): ((t: number, r: RunInfo[]) => void) | void;
  readouts(t: number, r: RunInfo[], g: number): [string, string, string?][];
  graph(c: CanvasRenderingContext2D, w: number, h: number, t: number, r: RunInfo[], g: number): void;
  marks: Mark[];
  note: string;
  graphH?: number;
}

export interface SceneDef {
  id: string; icon: string; tab: string; title: string; sub: string; chain: string[];
  params: Params; controls: Ctl[]; explain: string;
  build(p: Params, g: number): Built;
}

const f3 = (v: number) => v.toFixed(3);
const PI = Math.PI;

/* ── 그래프 도움 ── */
function axes(c: CanvasRenderingContext2D, w: number, h: number) {
  c.clearRect(0, 0, w, h);
  c.font = "12px system-ui, sans-serif"; c.textBaseline = "middle";
  return { L: 44, R: w - 12, T: 14, B: h - 26 };
}
function timeBars(c: CanvasRenderingContext2D, w: number, h: number, t: number, r: RunInfo[], sorted: boolean) {
  const A = axes(c, w, h);
  const items = r.filter(x => x.run.arrive !== null);
  if (!items.length) return;
  const order = sorted ? [...items].sort((a, b) => a.run.arrive! - b.run.arrive!) : items;
  const tMax = Math.max(...items.map(x => x.run.arrive!)) * 1.12;
  const bh = Math.min(26, (A.B - A.T) / order.length - 4);
  const best = Math.min(...items.map(x => x.run.arrive!));
  c.strokeStyle = "rgba(255,255,255,.15)"; c.fillStyle = "rgba(220,240,255,.6)"; c.textAlign = "center";
  for (let s = 0; s <= tMax; s += tMax > 3 ? 1 : tMax > 1.2 ? 0.5 : 0.2) {
    const x = A.L + (s / tMax) * (A.R - A.L);
    c.beginPath(); c.moveTo(x, A.T); c.lineTo(x, A.B); c.stroke(); c.fillText(s.toFixed(1) + " s", x, A.B + 13);
  }
  order.forEach((x, i) => {
    const y = A.T + i * (bh + 4), done = t >= x.run.arrive!;
    const tt = Math.min(t, x.run.arrive!);
    c.fillStyle = "rgba(255,255,255,.07)"; c.fillRect(A.L, y, A.R - A.L, bh);
    c.fillStyle = x.lane.color; c.globalAlpha = done ? 1 : 0.65;
    c.fillRect(A.L, y, (tt / tMax) * (A.R - A.L), bh); c.globalAlpha = 1;
    c.textAlign = "right"; c.fillStyle = "#fff";
    c.fillText(String(i + 1) + (sorted ? "위" : ""), A.L - 6, y + bh / 2);
    if (done) {
      c.textAlign = "left"; c.fillStyle = x.run.arrive! <= best + 1e-6 ? "#ffe17a" : "#fff";
      const xe = A.L + (x.run.arrive! / tMax) * (A.R - A.L);
      const txt = `${f3(x.run.arrive!)} s`;
      if (xe + 70 < A.R) c.fillText(txt, xe + 5, y + bh / 2); else { c.textAlign = "right"; c.fillStyle = "#021"; c.fillText(txt, xe - 5, y + bh / 2); }
    }
  });
}

/* ───────── ① 직선: 비탈길 위의 여러 직선 길 ───────── */
const galileo: SceneDef = {
  id: "lines", icon: "📐", tab: "① 비탈길의 직선",
  title: "한 비탈길, 여러 직선 길 — 공들이 원호를 이룬다",
  sub: "비탈길 위쪽 한 점에서 아래 끝선까지 곧은 길을 여러 방향으로 냈다. 공을 동시에 놓으면 바로 아래로 가는 길의 공이 가장 빠르고, 옆으로 비낀 길일수록 덜 가팔라 느리다. 그런데 어느 순간이든 구르고 있는 공들은 모두 한 원의 일부(노란 호) 위에 있다.",
  chain: ["한 비탈길", "방향이 다른 직선 길", "a = g′ cos φ", "어느 순간이든 한 원호 위", "끝선에는 가운데부터 도착"],
  params: { n: 9, spread: 42, H: 2.4, rest: true },
  controls: [
    { kind: "slider", key: "n", label: "직선 길 개수", min: 5, max: 15, step: 2, fmt: v => `${v} 개` },
    { kind: "slider", key: "spread", label: "가장 바깥 길의 방향 φ", min: 25, max: 60, step: 1, fmt: v => `±${v}°`, note: "비탈 바로 아래 방향에서 좌우로 벌어진 각" },
    { kind: "slider", key: "H", label: "비탈길 길이 (출발점 → 끝선)", min: 1.5, max: 3, step: 0.1, fmt: v => `${v.toFixed(1)} m` },
    { kind: "check", key: "rest", label: "원의 나머지 부분 (가는 선)", color: "#e09a00" },
  ],
  explain: `
<h3>왜 원호가 될까?</h3>
<p>기울기 α 인 비탈길에서 공을 비탈 바로 아래로 끄는 중력은 g sin α 이다. 그 방향과 각 φ 를 이루는 직선 길에서는 그 가운데 길 방향 성분만 작용하므로 가속도는 <span class="key">a = g′ cos φ</span>, 간 거리는</p>
<span class="eq">s = ½ g′ t² · cos φ<small>g′ = g sin α (미끄러짐) 또는 5/7 · g sin α (속이 찬 공이 구름)</small></span>
<p>출발점을 지나고 지름이 <b>d</b> 인 원에서, 출발점으로부터 각 φ 방향 현의 길이는 <span class="key">d · cos φ</span> 이다. 둘을 맞대면</p>
<span class="eq">d(t) = ½ g′ t²<small>시각 t 에 구르는 공은 모두 지름 d(t) 인 원 위에 있다 (방향 φ 와 무관)</small></span>
<p>길의 실제 기울기 β 는 <span class="key">sin β = sin α · cos φ</span> — 옆으로 비낄수록 완만하다. 끝선(출발점에서 H 아래)까지는 <span class="key">T = √(2H / g′) / cos φ</span> 가 걸려 가운데 공이 먼저, 바깥 공이 나중에 닿는다.</p>
<h3>보는 법</h3>
<ul><li>노란 굵은 호: 지금 구르고 있는 공들이 놓인 원호. 먼저 닿은 가운데 공들은 끝선에 멈추고 호는 좌우로 나뉜다</li>
<li>가는 선: 그 호를 출발점까지 이어 그린 같은 원의 나머지</li>
<li>스트로보(잔상): 0.1 초마다의 공과 호 — 호가 점점 커진다</li>
<li>‘옆에서’ 시점: 모든 길이 같은 비탈면 위에 있다 · ‘비탈면 정면’ 시점: 호가 원의 일부임이 가장 잘 보인다</li></ul>`,
  build(p, g) {
    const n = p.n as number, H = p.H as number, deg = p.spread as number, phi = (deg * PI) / 180, lanes: LaneDef[] = [];
    for (let i = 0; i < n; i++) {
      const a = -phi + (2 * phi * i) / (n - 1), hue = (i / (n - 1)) * 300;
      lanes.push({ key: "l" + i, name: `${Math.round((a * 180) / PI)}°`, color: `hsl(${hue} 85% 55%)`, path: P.line({ x: H * Math.tan(a), y: -H }, 60), tag: false });
    }
    const T0 = Math.sqrt((2 * H) / g), T1 = T0 / Math.cos(phi), X = H * Math.tan(phi) + 0.25;
    return {
      lanes, arc: { phi, H, rest: p.rest as boolean }, tEnd: T1 + 1.2,
      extras(k) { k.line([{ x: -X, y: -H }, { x: X, y: -H }], "#e0314f", { r: 0.014 }); },
      readouts(t, r) {
        const done = r.filter(x => t >= x.run.arrive!).length, maxDev = Math.max(...r.map(x => x.dev));
        return [["시각 t", `${f3(t)} s`], ["지금 원의 지름 ½g′t²", t >= T1 ? "— (모두 도착)" : `${f3(0.5 * g * t * t)} m`],
          ["가운데 공 도착 √(2H/g′)", `${f3(T0)} s`, "good"], [`바깥 공(±${deg}°) 도착`, `${f3(T1)} s`],
          ["끝선에 닿은 공", `${done} / ${r.length}`], ["구르는 공과 원 사이 최대 거리", maxDev < 0 ? "— (모두 도착)" : `${(maxDev * 1000).toFixed(1)} mm`, maxDev < 0.003 ? "good" : "warn"]];
      },
      graph(c, w, h, t, r) { timeBars(c, w, h, t, r, false); },
      marks: [{ text: "A 출발점", x: 0, y: 0.2, cls: "mark" }, { text: "끝선", x: X - 0.1, y: -H - 0.2, cls: "mark" }],
      note: "막대: 왼쪽 길부터 차례로 끝선까지 걸린 시간 — 가운데 길이 가장 짧다",
      graphH: Math.max(220, n * 18 + 44),
    };
  },
};

/* ───────── ② 곡선 경주: 원이 깨진다 ───────── */
const CURVES = [
  { key: "cyc", name: "사이클로이드", color: "#ffc21a" },
  { key: "line", name: "직선", color: "#3f8cff" },
  { key: "arc", name: "원호", color: "#22c08a" },
  { key: "steep", name: "급강하 곡선", color: "#ff4d6d" },
  { key: "gentle", name: "완만한 출발 곡선", color: "#b27bff" },
  { key: "bent", name: "변형 사이클로이드", color: "#ff8a3d" },
];
const EPS = Array.from({ length: 21 }, (_, i) => -0.5 + i * 0.05);
function raceLanes(W: number, H: number, eps: number, show: (k: string) => boolean): LaneDef[] {
  const B = { x: W, y: -H };
  const chordA = Math.atan2(H, W);
  const arcA = Math.min(86, Math.max(55, (chordA * 180) / PI + 22)) * PI / 180;
  const paths: Record<string, () => P.Path> = {
    cyc: () => P.cycloid(W, H).path,
    line: () => P.line(B),
    arc: () => P.arc(B, arcA),
    steep: () => P.bezier({ x: 0.02 * W, y: -1.0 * H }, { x: 0.32 * W, y: -1.0 * H }, B),
    gentle: () => P.bezier({ x: 0.35 * W, y: -0.12 * H }, { x: 0.75 * W, y: -0.6 * H }, B),
    bent: () => P.bentCycloid(W, H, eps),
  };
  return CURVES.filter(c => show(c.key)).map(c => ({ ...c, name: c.key === "bent" ? `변형 사이클로이드 (ε = ${eps >= 0 ? "+" : ""}${eps.toFixed(2)} m)` : c.name, path: paths[c.key](), tag: true }));
}

const race: SceneDef = {
  id: "race", icon: "🏁", tab: "② 사이클로이드 경주",
  title: "사이클로이드와 다른 곡선들의 경주",
  sub: "한 비탈면 위에서 같은 A 에서 같은 B 로 가는 여러 곡선 홈. 출발 막대가 들리면 공들이 동시에 출발한다. 처음에는 공들이 1번 장면처럼 한 원 위에 놓이지만(출발 방향의 직선을 따르므로), 곡선이 휘면서 원이 깨진다. 끝까지 가장 먼저 결승 고리에 닿는 것은 언제나 사이클로이드다. 사이클로이드를 조금 휜 ‘변형 사이클로이드’는 어느 쪽으로 휘든 늦어진다.",
  chain: ["출발 막대 들림", "처음: 접선 = 직선 → 원 위", "곡률 때문에 원이 깨짐", "휘면 늦어짐 T(ε)", "사이클로이드 1위"],
  params: { k: 1.2, eps: 0.3, cyc: true, line: true, arc: true, steep: true, gentle: true, bent: true, dirs: true },
  controls: [
    { kind: "slider", key: "k", label: "수평 거리 / 수직 낙차 (W / H)", min: 0.4, max: 3, step: 0.05, fmt: v => v.toFixed(2), note: "π/2 ≈ 1.57 보다 크면 사이클로이드가 B 보다 낮게 내려갔다가 올라온다" },
    { kind: "slider", key: "eps", label: "변형 사이클로이드의 휨 ε", min: -0.5, max: 0.5, step: 0.05, fmt: v => `${v >= 0 ? "+" : ""}${v.toFixed(2)} m`, note: "+ 는 얕게(직선 쪽), − 는 깊게. 0 이면 사이클로이드와 같다 — 아래 그래프 T(ε) 의 가장 낮은 점" },
    ...CURVES.map(c => ({ kind: "check" as const, key: c.key, label: c.name, color: c.color })),
    { kind: "check", key: "dirs", label: "출발 방향 화살표" },
  ],
  explain: `
<h3>처음에는 왜 원 위에 있을까?</h3>
<p>출발 직후 아주 짧은 시간 동안 공은 곡선의 <b>처음 접선</b>(직선)을 따라 움직인다 (A 에서 뻗은 흰 화살표). 1번 장면에서 본 것처럼 직선 위의 공들은 모두 지름 ½ g′ t² 인 원 위에 있으므로, 출발 방향이 다른 곡선들의 공도 처음에는 그 원 위에 놓인다. 곡선이 휘기 시작하면 가속도가 처음 기울기와 달라져 원에서 벗어난다.</p>
<h3>최단 시간 곡선 (요한 베르누이, 1696)</h3>
<p>판 위에서 속력은 비탈 아래로 내려온 거리 y 로만 정해진다: <span class="key">v = √(2 g′ y)</span>, g′ = g sin α (구르면 × 5/7). 걸리는 시간</p>
<span class="eq">T = ∫ ds / √(2 g′ y)</span>
<p>를 가장 작게 하는 곡선은 빛의 굴절(스넬 법칙 sin θ / v = 일정)과 같은 식을 만족하고, 그 답이</p>
<span class="eq">x = r(φ − sin φ),  y = r(1 − cos φ)<small>판 위에서, 반지름 r 인 원이 위쪽 수평선 아래를 구를 때 원 위 한 점의 자취 = 사이클로이드</small></span>
<p>도착 시간은 <span class="key">T = φ_B · √(r / g′)</span>.</p>
<h3>변형해 보면 — 변분법의 생각</h3>
<p>사이클로이드의 가운데를 법선 방향으로 <b>ε · sin²(πu)</b> 만큼 밀어 낸 곡선(주황)을 달려 보면, ε 가 + 든 − 든 도착 시간이 늘어난다. 그래프 T(ε) 는 ε = 0 에서 바닥(기울기 0)인 그릇 모양 — ‘조금 바꿔도 시간이 1차로는 변하지 않는 곡선’을 찾는 것이 베르누이 · 오일러 · 라그랑주의 <b>변분법</b>이다.</p>
<h3>곡선들</h3>
<ul><li><b>직선</b>: 길이는 가장 짧지만 처음 가속이 약하다</li>
<li><b>급강하 곡선</b>: 처음에 거의 수직으로 떨어져 빨리 빨라지지만, 바닥에서 너무 먼 길을 간다</li>
<li><b>원호</b>: 사이클로이드와 비슷하지만 조금 느리다</li>
<li><b>완만한 출발 곡선</b>: 처음에 천천히 출발해 가장 느리다</li></ul>
<p class="note">판의 기울기 α, 구름/미끄러짐은 모든 곡선에 같은 비율(g′)로 들어가므로 순위와 곡선 모양은 바뀌지 않고 시간만 1/√g′ 에 비례해 바뀐다. (공 반지름이 곡선 휘어짐보다 아주 작다고 본다)</p>`,
  build(p, g) {
    const H = 2, k = p.k as number, W = k * H, eps = p.eps as number;
    const lanes = raceLanes(W, H, eps, key => p[key] as boolean);
    const cyc = P.cycloid(W, H), Tth = cyc.phiE * Math.sqrt(cyc.r / g);
    // 변형 곡선의 도착 시간 T(ε) — 그래프용
    const Te = p.bent ? EPS.map(e => P.simulate(P.bentCycloid(W, H, e, 1500), g, { tMax: 20 }).arrive) : [];
    return {
      lanes, ring: true, tEnd: 0,
      extras(kit) {
        // 출발 방향 화살표 (처음 접선)
        if (p.dirs) for (const l of lanes) {
          const q = P.at(l.path, 0.002), L = 0.55, e = { x: q.tx * L, y: q.ty * L };
          kit.line([{ x: 0, y: 0 }, e], "#ffffff", { r: 0.007, alpha: 0.85, z: 0.13 });
          const hx = -q.tx * 0.09, hy = -q.ty * 0.09, px = -q.ty * 0.05, py = q.tx * 0.05;
          kit.line([{ x: e.x + hx + px, y: e.y + hy + py }, e, { x: e.x + hx - px, y: e.y + hy - py }], "#ffffff", { r: 0.007, alpha: 0.85, z: 0.13 });
        }
        const gate = kit.gate(-0.28, 0.28, -0.11, "#e8eef4");
        const fin = kit.marker(W, -H, 0.16, "#ffffff");
        return (t, r) => {
          gate.lift(Math.min(1, t / 0.06));
          // 결승 고리: 공이 닿은 순간 그 공의 색으로 번쩍
          let best = 0, col = "#ffffff";
          for (const x of r) if (x.run.arrive !== null && t >= x.run.arrive) { const f = Math.exp(-(t - x.run.arrive) / 0.25); if (f > best) { best = f; col = x.lane.color; } }
          const first = Math.min(...r.map(x => x.run.arrive ?? 1e9));
          fin.set(t >= first ? 0.35 + 0.65 * best : 0.25, best > 0.02 ? col : t >= first ? "#ffc21a" : "#ffffff");
        };
      },
      readouts(t, r) {
        const done = r.filter(x => x.run.arrive !== null).sort((a, b) => a.run.arrive! - b.run.arrive!);
        const rows: [string, string, string?][] = [["시각 t", `${f3(t)} s`], ["W / H", `${k.toFixed(2)} (π/2 ≈ 1.571)`], ["사이클로이드 이론 T = φ_B√(r/g′)", `${f3(Tth)} s`, "good"]];
        done.forEach((x, i) => {
          const arrived = t >= x.run.arrive!;
          const y = -P.at(x.lane.path, P.sAt(x.run, t)).y, v = Math.sqrt(Math.max(0, 2 * g * y));
          rows.push([`${i + 1}위 ${x.lane.name}`, arrived ? `${f3(x.run.arrive!)} s${i ? ` (+${((x.run.arrive! / done[0].run.arrive! - 1) * 100).toFixed(1)}%)` : ""}` : `v = ${v.toFixed(2)} m/s`, i === 0 ? "good" : undefined]);
        });
        const md = Math.max(...r.map(x => x.dev));
        rows.push(["원에서 벗어난 최대 거리", md < 0 ? "— (모두 도착)" : `${(md * 100).toFixed(1)} cm${md < 0.01 ? " · 원 위" : " · 원이 깨짐"}`, md < 0 ? undefined : md < 0.01 ? "good" : "warn"]);
        return rows;
      },
      graph(c, w, h, t, r) {
        if (!Te.length) { timeBars(c, w, h, t, r, true); return; }
        // 위: 도착 순위 막대, 아래: T(ε)
        const hb = Math.round(h * 0.56);
        timeBars(c, w, hb, t, r, true);
        c.save(); c.translate(0, hb);
        const hh = h - hb, L = 44, R = w - 12, T = 16, Bm = hh - 18;
        const vals = Te.filter((v): v is number => v !== null), tMin = Math.min(...vals), tMax = Math.max(...vals);
        const X = (e: number) => L + ((e + 0.5) / 1.0) * (R - L), Y = (v: number) => Bm - ((v - tMin) / Math.max(1e-6, tMax - tMin)) * (Bm - T);
        c.strokeStyle = "rgba(255,255,255,.2)"; c.beginPath(); c.moveTo(L, Bm); c.lineTo(R, Bm); c.moveTo(X(0), T - 4); c.lineTo(X(0), Bm); c.stroke();
        c.strokeStyle = "#ff8a3d"; c.lineWidth = 2.2; c.beginPath();
        let started = false;
        EPS.forEach((e, i) => { const v = Te[i]; if (v === null) return; started ? c.lineTo(X(e), Y(v)) : c.moveTo(X(e), Y(v)); started = true; });
        c.stroke(); c.lineWidth = 1;
        c.fillStyle = "#ffc21a"; c.beginPath(); c.arc(X(0), Y(Te[10] ?? tMin), 5, 0, 2 * PI); c.fill();
        const ie = Math.round((eps + 0.5) / 0.05), ve = Te[ie];
        if (ve !== null && ve !== undefined) { c.fillStyle = "#fff"; c.beginPath(); c.arc(X(eps), Y(ve), 4.5, 0, 2 * PI); c.fill(); }
        c.font = "11.5px system-ui, sans-serif"; c.textBaseline = "middle";
        c.fillStyle = "rgba(220,240,255,.75)"; c.textAlign = "center";
        c.fillText("−0.5", X(-0.5) + 10, Bm + 10); c.fillText("ε = 0 (사이클로이드)", X(0), Bm + 10); c.fillText("+0.5 m", X(0.5) - 18, Bm + 10);
        c.textAlign = "left"; c.fillStyle = "#ffb27a"; c.fillText("T(ε): 휘면 어느 쪽이든 늦어진다", L, T - 6);
        c.textAlign = "right"; c.fillStyle = "#ffe17a"; c.fillText(`최소 ${f3(Te[10] ?? tMin)} s`, R, T - 6);
        c.restore();
      },
      marks: [{ text: "A 출발", x: 0, y: 0.16, cls: "mark" }, { text: "B 결승", x: W + 0.05, y: -H - 0.26, cls: "mark" }],
      graphH: 330,
      note: "위: 도착 순위(노란 숫자가 최단). 아래: 변형 사이클로이드의 휨 ε 에 따른 도착 시간 — 흰 점이 지금 ε, 노란 점(ε = 0)이 최소",
    };
  },
};

/* ───────── ③ W/H > π/2: 최저점을 지나 다시 올라간다 ───────── */
const dip: SceneDef = {
  id: "dip", icon: "↩", tab: "③ π/2 를 넘으면",
  title: "수평 거리 / 수직 거리 > π/2 이면 — 내려갔다 다시 올라간다",
  sub: "한 비탈면 위에서, B 가 멀리 있으면(W/H > π/2) 가장 빠른 사이클로이드는 B 보다 더 낮은 최저점까지 내려가 속력을 충분히 얻은 다음 다시 올라와 B 에 닿는다. 내려가기만 하는 어떤 길보다도 빠르다.",
  chain: ["더 깊이 내려감", "속력 √(2g′y) 증가", "올라가며 조금 잃음", "그래도 가장 빠름"],
  params: { k: 2.6, wheel: true, cont: true },
  controls: [
    { kind: "slider", key: "k", label: "수평 거리 / 수직 낙차 (W / H)", min: 0.6, max: 5, step: 0.05, fmt: v => v.toFixed(2) + (v > PI / 2 ? "  > π/2" : v < PI / 2 ? "  < π/2" : ""), note: "π/2 ≈ 1.571 이 경계: 이때 B 가 바로 사이클로이드의 최저점" },
    { kind: "check", key: "wheel", label: "사이클로이드를 그리는 구름원" },
    { kind: "check", key: "cont", label: "사이클로이드 나머지 부분 (흐리게)" },
  ],
  explain: `
<h3>경계값 π/2</h3>
<p>사이클로이드 x = r(φ − sin φ), y = −r(1 − cos φ) 의 최저점은 <b>φ = π</b> 일 때 (x, y) = (πr, −2r). 이 점에서 <span class="key">수평 / 수직 = πr / 2r = π/2</span>.</p>
<span class="eq">W / H = (φ_B − sin φ_B) / (1 − cos φ_B)<small>B 의 위치로 끝 매개변수 φ_B 를 정한다 (오른쪽 그래프)</small></span>
<ul><li>W/H &lt; π/2 → φ_B &lt; π : 최저점에 닿기 전에 B 에 도착 (계속 내려가기만 함)</li>
<li>W/H = π/2 → φ_B = π : B 가 바로 최저점, 수평으로 들어옴</li>
<li>W/H &gt; π/2 → φ_B &gt; π : <b>최저점을 지나 다시 올라가서</b> B 에 도착</li></ul>
<h3>왜 올라가는 길이 더 빠를까?</h3>
<p>속력은 비탈 아래로 내려온 거리로만 정해진다(v = √(2 g′ y)). 멀리 가야 할 때는 깊이 내려가 빠른 속력으로 대부분의 거리를 달리는 편이, 얕은 곳에서 느리게 가는 것보다 시간이 덜 든다. 비교 레일 ‘B 아래로 내려가지 않는 곡선’은 반지름 H/2 사이클로이드로 B 높이까지 내려간 뒤 수평으로 가는 레일이다.</p>
<h3>구름원</h3>
<p>판 위에서 반지름 r 인 원이 위쪽 수평선 아래를 미끄러짐 없이 구르면 원 위 한 점이 사이클로이드를 그린다. 놀랍게도 공이 사이클로이드를 따라 갈 때 이 원은 <span class="key">일정한 빠르기 ω = √(g′/r)</span> 로 구르며 공을 정확히 데리고 간다 (φ = ω t).</p>`,
  build(p, g) {
    const k = p.k as number, H = 1.6, W = k * H, B = { x: W, y: -H };
    const c = P.cycloid(W, H);
    const lanes: LaneDef[] = [{ key: "cyc", name: "사이클로이드", color: "#ffc21a", path: c.path, tag: true }, { key: "line", name: "직선", color: "#3f8cff", path: P.line(B), tag: true }];
    if (k > PI / 2 + 0.02) {
      const first = P.cycloidR(H / 2, PI, 1500);
      lanes.push({ key: "mono", name: "B 아래로 안 내려가는 곡선", color: "#22c08a", path: P.join(first, [{ x: 0, y: 0 }, { x: W - (PI * H) / 2, y: 0 }]), tag: true });
    } else lanes.push({ key: "arc", name: "원호", color: "#22c08a", path: P.arc(B, Math.min(86, (Math.atan2(H, W) * 180) / PI + 25) * PI / 180), tag: true });
    const om = Math.sqrt(g / c.r), Tc = c.phiE / om;
    const deep = 2 * c.r - H;
    const marks: Mark[] = [{ text: "A", x: 0, y: 0.14, cls: "mark" }, { text: "B", x: W, y: -H + 0.16, cls: "mark" }];
    if (c.phiE > PI) marks.push({ text: `최저점 (B 보다 ${(deep * 100).toFixed(0)} cm 낮음)`, x: PI * c.r, y: -2 * c.r - 0.16, cls: "warn" });
    return {
      lanes, tEnd: 0,
      extras(kit) {
        kit.line([{ x: -0.4, y: 0 }, { x: W + 0.4, y: 0 }], "#1d5f8c", { r: 0.02 });       // 천장(구름원이 굴러가는 선)
        kit.line([{ x: -0.2, y: -H }, { x: W + 0.6, y: -H }], "#d94a5a", { r: 0.006, alpha: 0.85 });                              // B 높이
        if (p.cont) { const rest: P.V2[] = []; for (let i = 0; i <= 200; i++) { const ph = c.phiE + (2 * PI - c.phiE) * (i / 200); rest.push({ x: c.r * (ph - Math.sin(ph)), y: -c.r * (1 - Math.cos(ph)) }); } if (c.phiE < 2 * PI - 0.01) kit.line(rest, "#ffc21a", { r: 0.008, alpha: 0.3 }); }
        if (c.phiE > PI) kit.dot(PI * c.r, -2 * c.r, "#ff5a6a", 0.07);
        if (!p.wheel) return;
        const wh = kit.wheel(c.r, "#1479c9"), tip = kit.dot(0, 0, "#ff3b6b", 0.06);
        return (t: number) => {
          const ph = Math.min(om * t, c.phiE);
          wh.set(c.r * ph, -c.r, ph);
          tip.set(c.r * (ph - Math.sin(ph)), -c.r * (1 - Math.cos(ph)));
        };
      },
      readouts(t, r) {
        const rows: [string, string, string?][] = [["W / H", `${k.toFixed(2)}  ${k > PI / 2 ? ">" : "≤"} π/2`, k > PI / 2 ? "warn" : "good"],
          ["끝 매개변수 φ_B", `${(c.phiE * 180 / PI).toFixed(1)}°  (π = 180°)`], ["구름원 반지름 r", `${c.r.toFixed(3)} m`],
          ["최저점 깊이 − B 깊이", deep > 1e-3 ? `${(deep * 100).toFixed(1)} cm 더 내려감` : "최저점에 닿지 않음"],
          ["이론 T = φ_B √(r/g′)", `${f3(Tc)} s`, "good"]];
        r.forEach(x => rows.push([x.lane.name, x.run.arrive !== null ? (t >= x.run.arrive ? `${f3(x.run.arrive)} s` : "달리는 중…") : "—"]));
        return rows;
      },
      graph(cx, w, h) {
        const A = axes(cx, w, h), kMax = 5.5, X = (ph: number) => A.L + (ph / (2 * PI)) * (A.R - A.L), Y = (v: number) => A.B - (Math.min(v, kMax) / kMax) * (A.B - A.T);
        cx.fillStyle = "rgba(255,90,106,.12)"; cx.fillRect(X(PI), A.T, X(2 * PI) - X(PI), A.B - A.T);
        cx.strokeStyle = "rgba(255,255,255,.25)"; cx.beginPath(); cx.moveTo(A.L, A.B); cx.lineTo(A.R, A.B); cx.moveTo(A.L, A.T); cx.lineTo(A.L, A.B); cx.stroke();
        cx.setLineDash([4, 4]); cx.beginPath(); cx.moveTo(X(PI), A.T); cx.lineTo(X(PI), A.B); cx.moveTo(A.L, Y(PI / 2)); cx.lineTo(A.R, Y(PI / 2)); cx.stroke(); cx.setLineDash([]);
        cx.strokeStyle = "#ffc21a"; cx.lineWidth = 2.5; cx.beginPath();
        for (let i = 1; i <= 300; i++) { const ph = (i / 300) * 2 * PI * 0.985; const x = X(ph), y = Y(P.cycRatio(ph)); i === 1 ? cx.moveTo(x, y) : cx.lineTo(x, y); }
        cx.stroke(); cx.lineWidth = 1;
        cx.fillStyle = "#fff"; cx.beginPath(); cx.arc(X(c.phiE), Y(k), 5, 0, 2 * PI); cx.fill();
        cx.fillStyle = "rgba(220,240,255,.75)"; cx.textAlign = "center";
        [["0", 0], ["π/2", PI / 2], ["π", PI], ["3π/2", 1.5 * PI], ["2π", 2 * PI]].forEach(([s, v]) => cx.fillText(s as string, X(v as number), A.B + 13));
        cx.textAlign = "right"; [0, 1, 2, 3, 4, 5].forEach(v => cx.fillText(String(v), A.L - 6, Y(v)));
        cx.textAlign = "right"; cx.fillStyle = "#cfe8ff"; cx.fillText("W/H = π/2", A.R - 4, Y(PI / 2) - 9);
        cx.textAlign = "left"; cx.fillStyle = "#ffb0b8"; cx.fillText("최저점을 지남", X(PI) + 6, A.T + 8);
        cx.fillStyle = "#fff6d0"; cx.fillText("φ_B", A.R - 26, A.B - 10);
      },
      marks, note: "W/H = (φ − sin φ)/(1 − cos φ) 그래프. 흰 점이 지금 B — 붉은 영역(φ > π)이면 최저점을 지나 올라간다",
    };
  },
};

/* ───────── ④ 덤: 등시곡선 ───────── */
const tauto: SceneDef = {
  id: "tauto", icon: "⏱", tab: "④ 등시곡선 (덤)",
  title: "사이클로이드는 등시곡선이기도 하다",
  sub: "비탈면 위에 판 사이클로이드 그릇의 서로 다른 높이(왼쪽 · 오른쪽)에서 공을 동시에 놓으면, 높이와 상관없이 모두 같은 순간에 바닥의 한 점에서 만난다 (하위헌스, 1673). 높은 곳의 공은 길이 길지만 더 가파르게 가속한다. (시뮬레이션에서는 공끼리 부딪치지 않고 서로 지나간다)",
  chain: ["다른 높이에서 출발", "가파를수록 더 가속", "바닥에 동시 도착", "주기도 진폭과 무관"],
  params: { r: 1 },
  controls: [{ kind: "slider", key: "r", label: "구름원 반지름 r (그릇 크기)", min: 0.6, max: 1.4, step: 0.05, fmt: v => `${v.toFixed(2)} m`, note: "바닥 도착 시간 π √(r/g′) 은 r 로만 정해진다" }],
  explain: `
<h3>왜 동시에 도착할까?</h3>
<p>바닥에서 잰 호의 길이를 u 라 하면 사이클로이드에서 높이는 <span class="key">h = u² / (8r)</span>. 접선 방향 운동방정식이</p>
<span class="eq">u″ = −g′ dh/du = −(g′ / 4r) · u<small>진폭과 상관없이 정확한 단진동</small></span>
<p>이 되어, 어디서 놓든 주기 <span class="key">4π √(r / g′)</span>, 바닥까지 <span class="key">π √(r / g′)</span> 가 걸린다. 그래서 하위헌스는 사이클로이드 진자로 정확한 시계를 만들려 했다.</p>
<p class="note">원 모양 그릇(보통 진자)에서는 높이 놓을수록 주기가 조금 길어진다.</p>`,
  build(p, g) {
    const r = p.r as number, path = P.cycloidR(r, 2 * PI, 4000);
    const phis = [0.35, 2 * PI - 0.75, 1.25, 2 * PI - 1.8, 2.45];          // 왼쪽 · 오른쪽에서 번갈아 놓는다
    const cols = ["#ff4d6d", "#ff9f40", "#ffc21a", "#22c08a", "#3f8cff"];
    const lanes: LaneDef[] = phis.map((ph, i) => ({ key: "b" + i, name: `${i + 1}번 공`, color: cols[i], path, s0: 4 * r * (1 - Math.cos(ph / 2)), tag: true, loop: true }));
    const Tq = PI * Math.sqrt(r / g);
    return {
      lanes, tEnd: 4 * Tq,
      extras(kit) { kit.line([{ x: PI * r, y: -2 * r - 0.25 }, { x: PI * r, y: 0.2 }], "#d94a5a", { r: 0.006, alpha: 0.7 }); },
      readouts(t, rr) {
        const n = Math.floor(t / (2 * Tq) + 0.5), next = (2 * n + 1) * Tq;
        const atBottom = Math.abs(((t - Tq) % (2 * Tq) + 2 * Tq) % (2 * Tq)) < 0.015 || Math.abs((((t - Tq) % (2 * Tq)) + 2 * Tq) % (2 * Tq) - 2 * Tq) < 0.015;
        const xs = rr.map(x => P.at(x.lane.path, P.sAt(x.run, t)).x - PI * r);
        const spread = Math.max(...xs) - Math.min(...xs);
        return [["시각 t", `${f3(t)} s`], ["바닥 도착 π√(r/g′)", `${f3(Tq)} s`, "good"], ["주기 4π√(r/g′)", `${f3(4 * Tq)} s`], ["다음 바닥 도착", `${f3(next)} s`],
          ["공들의 수평 위치 차이", atBottom ? "0 — 모두 바닥!" : `${(spread * 100).toFixed(1)} cm`, atBottom ? "good" : undefined]];
      },
      graph(c, w, h, t, rr) {
        const A = axes(c, w, h), tM = 4 * Tq, X = (tt: number) => A.L + (tt / tM) * (A.R - A.L), Y = (v: number) => (A.T + A.B) / 2 - (v / (PI * r)) * (A.B - A.T) / 2;
        c.strokeStyle = "rgba(255,255,255,.25)"; c.beginPath(); c.moveTo(A.L, Y(0)); c.lineTo(A.R, Y(0)); c.stroke();
        c.setLineDash([4, 4]); [Tq, 3 * Tq].forEach(tt => { c.beginPath(); c.moveTo(X(tt), A.T); c.lineTo(X(tt), A.B); c.stroke(); }); c.setLineDash([]);
        rr.forEach(x => { c.strokeStyle = x.lane.color; c.lineWidth = 2; c.beginPath(); for (let i = 0; i <= 240; i++) { const tt = (i / 240) * tM, v = P.at(x.lane.path, P.sAt(x.run, tt)).x - PI * r; i ? c.lineTo(X(tt), Y(v)) : c.moveTo(X(tt), Y(v)); } c.stroke(); });
        c.lineWidth = 1; c.strokeStyle = "#fff"; c.beginPath(); c.moveTo(X(t % tM), A.T); c.lineTo(X(t % tM), A.B); c.stroke();
        c.fillStyle = "rgba(220,240,255,.75)"; c.textAlign = "center"; c.fillText("T/4", X(Tq), A.B + 13); c.fillText("3T/4", X(3 * Tq), A.B + 13);
        c.textAlign = "right"; c.fillText("바닥", A.L - 6, Y(0));
      },
      marks: [{ text: "바닥", x: PI * r, y: -2 * r - 0.22, cls: "mark" }],
      note: "가로: 시간, 세로: 바닥으로부터 수평 위치. 진폭은 달라도 모든 선이 같은 순간에 0(바닥)을 지난다",
    };
  },
};

export const SCENES: SceneDef[] = [galileo, race, dip, tauto];
