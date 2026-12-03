/* 네 가지 실험 장면: 곡선(레일) · 표지 · 읽은 값 · 그래프 · 설명 */
import * as P from "./physics";

export type Params = Record<string, number | boolean>;
export type Ctl =
  | { kind: "slider"; key: string; label: string; min: number; max: number; step: number; fmt: (v: number) => string; note?: string; /** 숫자 칸으로 직접 넣을 수 있는 범위 (없으면 슬라이더와 같다) */ num?: [number, number] }
  | { kind: "check"; key: string; label: string; color?: string }
  | { kind: "button"; key: string; label: string; note?: string };

/** 장면이 판 위에 끌 수 있는 손잡이를 둘 때 */
export interface Handles {
  pts: P.V2[]; color: string;
  /** 끄는 동안 미리 보여 줄 곡선 */
  preview(pts: P.V2[]): P.V2[];
  /** 놓았을 때: 새 위치를 저장 (그다음 장면을 다시 만든다) */
  commit(pts: P.V2[]): void;
  clamp(p: P.V2): P.V2;
}

export interface LaneDef { key: string; name: string; color: string; path: P.Path; s0?: number; tag?: boolean; loop?: boolean;
  /** 홈(레일)을 그리지 않는다 · 공이 돌지 않는다 (실에 매단 추) */
  noTrack?: boolean }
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
  /** 움직이는 선분 · 꺾은선 (점 개수 n 고정) */
  /** 곡선 위쪽을 yTop 까지 채운 띠 (진자의 뺨) */
  band(pts: P.V2[], yTop: number, color: string, alpha?: number): unknown;
  poly(n: number, color: string, o?: { r?: number; alpha?: number; z?: number }): { set(pts: P.V2[]): void; show(v: boolean): void };
  /** 움직이는 이름표 */
  tag(text: string, cls?: string): { set(x: number, y: number, text?: string): void; show(v: boolean): void };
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
  /** 판 크기를 곡선 대신 이 범위로 정한다 (손잡이를 끌어도 판과 시점이 흔들리지 않게) */
  bounds?: { x0: number; x1: number; y0: number; y1: number };
  handles?: Handles;
  /** 이 장면에 어울리는 처음 시점 */
  cam?: string;
}

export interface SceneDef {
  id: string; icon: string; tab: string; title: string; sub: string; chain: string[];
  params: Params; controls: Ctl[]; explain: string;
  build(p: Params, g: number): Built;
  /** 공이 구르지 않는 기하 장면: 비탈 기울기 · 공의 운동 · 스트로보 · 소리 조작을 숨긴다 */
  geo?: boolean;
  /** 세로 경주로: 곡선마다 홈을 판 블록을 세워 나란히 붙인다 (중력 g 그대로, 비탈 기울기 없음) */
  vertical?: boolean;
  /** 이 매개변수일 때는 구르지 않고 미끄러지는 것으로 (실에 매단 추) */
  slide?: (p: Params) => boolean;
  /** 이 매개변수일 때는 판을 수직으로 세운다 (중력 g 그대로) */
  upright?: (p: Params) => boolean;
  /** 버튼 동작. rebuild(keepCam) 로 장면을 다시 만든다 */
  actions?: Record<string, (p: Params, g: number, rebuild: (keepCam?: boolean) => void) => void>;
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
      extras(k) { k.line([{ x: -X, y: -H }, { x: X, y: -H }], "#e0314f", { r: 0.008 }); },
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
  id: "race", icon: "🏁", tab: "② 사이클로이드 경주", vertical: true,
  title: "사이클로이드와 다른 곡선들의 경주",
  sub: "곡선마다 홈을 판 경주로 블록을 세워 나란히 붙였다. 같은 높이의 A 에서 같은 B 로 가는 여러 곡선 홈. 출발 막대가 들리면 공들이 동시에 출발한다. 처음에는 공들이 1번 장면처럼 한 원 위에 놓이지만(출발 방향의 직선을 따르므로), 곡선이 휘면서 원이 깨진다. 끝까지 가장 먼저 결승 고리에 닿는 것은 언제나 사이클로이드다. 사이클로이드를 조금 휜 ‘변형 사이클로이드’는 어느 쪽으로 휘든 늦어진다.",
  chain: ["출발 막대 들림", "처음: 접선 = 직선 → 원 위", "곡률 때문에 원이 깨짐", "휘면 늦어짐 T(ε)", "사이클로이드 1위"],
  params: { k: 1.2, eps: 0.3, cyc: true, line: true, arc: true, steep: true, gentle: true, bent: true, dirs: true },
  controls: [
    { kind: "slider", key: "k", label: "수평 거리 / 수직 낙차 (W / H)", min: 0.4, max: 5, step: 0.01, fmt: v => v.toFixed(2) + (v > PI / 2 + 1e-9 ? "  > π/2" : v < PI / 2 - 1e-9 ? "  < π/2" : ""), num: [0.3, 8], note: "π/2 ≈ 1.571 보다 크면 사이클로이드가 B 보다 낮게 내려갔다가 올라온다. 오른쪽 칸에 숫자를 직접 넣어도 된다 (0.3 ~ 8)" },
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
<p class="note">경주로는 수직으로 서 있으므로 중력 g 가 그대로 작용한다(구르면 × 5/7). 구름/미끄러짐은 모든 곡선에 같은 비율로 들어가 순위는 바뀌지 않는다. 노란 원은 앞면에 그린 옆모습 — 옆에서 보면 공들이 처음에 그 원 위에 놓인다. (공 반지름이 곡선 휘어짐보다 아주 작다고 본다)</p>`,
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
          const q = P.at(l.path, 0.002), L = 0.45, e = { x: q.tx * L, y: q.ty * L };
          kit.line([{ x: 0, y: 0 }, e], "#ffffff", { r: 0.0042, alpha: 0.85, z: 0.07 });
          const hx = -q.tx * 0.06, hy = -q.ty * 0.06, px = -q.ty * 0.032, py = q.tx * 0.032;
          kit.line([{ x: e.x + hx + px, y: e.y + hy + py }, e, { x: e.x + hx - px, y: e.y + hy - py }], "#ffffff", { r: 0.0042, alpha: 0.85, z: 0.07 });
        }
        const gate = kit.gate(-0.2, 0.2, -0.065, "#e8eef4");
        const fin = kit.marker(W, -H, 0.1, "#ffffff");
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
    { kind: "slider", key: "k", label: "수평 거리 / 수직 낙차 (W / H)", min: 0.4, max: 5, step: 0.01, fmt: v => v.toFixed(2) + (v > PI / 2 + 1e-9 ? "  > π/2" : v < PI / 2 - 1e-9 ? "  < π/2" : ""), num: [0.3, 8], note: "π/2 ≈ 1.571 이 경계: 이때 B 가 바로 사이클로이드의 최저점. 오른쪽 칸에 숫자를 직접 넣어도 된다 (0.3 ~ 8)" },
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
        kit.line([{ x: -0.4, y: 0 }, { x: W + 0.4, y: 0 }], "#1d5f8c", { r: 0.011 });       // 천장(구름원이 굴러가는 선)
        kit.line([{ x: -0.2, y: -H }, { x: W + 0.6, y: -H }], "#d94a5a", { r: 0.004, alpha: 0.85 });                              // B 높이
        if (p.cont) { const rest: P.V2[] = []; for (let i = 0; i <= 200; i++) { const ph = c.phiE + (2 * PI - c.phiE) * (i / 200); rest.push({ x: c.r * (ph - Math.sin(ph)), y: -c.r * (1 - Math.cos(ph)) }); } if (c.phiE < 2 * PI - 0.01) kit.line(rest, "#ffc21a", { r: 0.0045, alpha: 0.3 }); }
        if (c.phiE > PI) kit.dot(PI * c.r, -2 * c.r, "#ff5a6a", 0.05);
        if (!p.wheel) return;
        const wh = kit.wheel(c.r, "#1479c9"), tip = kit.dot(0, 0, "#ff3b6b", 0.045);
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
  sub: "비탈면 위에 판 사이클로이드 그릇의 서로 다른 높이(왼쪽 · 오른쪽)에서 공을 동시에 놓으면, 높이와 상관없이 모두 같은 순간에 바닥의 한 점에서 만난다 (하위헌스, 1673). ‘하위헌스 진자’를 켜면 사이클로이드 뺨 사이에 길이 4r 인 실로 매단 추들이 같은 일을 한다 — 진폭이 달라도 주기가 같다. (공 · 추끼리는 부딪치지 않고 서로 지나간다)",
  slide: p => !!p.pend,
  upright: p => !!p.pend,
  chain: ["다른 높이에서 출발", "가파를수록 더 가속", "바닥에 동시 도착", "주기도 진폭과 무관"],
  params: { r: 1, pend: false },
  controls: [{ kind: "slider", key: "r", label: "구름원 반지름 r (그릇 크기)", min: 0.6, max: 1.4, step: 0.05, fmt: v => `${v.toFixed(2)} m`, note: "바닥 도착 시간 π √(r/g′) 은 r 로만 정해진다" },
    { kind: "check", key: "pend", label: "하위헌스 진자 (사이클로이드 뺨 + 실 길이 4r)", color: "#e0262f" }],
  explain: `
<h3>왜 동시에 도착할까?</h3>
<p>바닥에서 잰 호의 길이를 u 라 하면 사이클로이드에서 높이는 <span class="key">h = u² / (8r)</span>. 접선 방향 운동방정식이</p>
<span class="eq">u″ = −g′ dh/du = −(g′ / 4r) · u<small>진폭과 상관없이 정확한 단진동</small></span>
<p>이 되어, 어디서 놓든 주기 <span class="key">4π √(r / g′)</span>, 바닥까지 <span class="key">π √(r / g′)</span> 가 걸린다. 그래서 하위헌스는 사이클로이드 진자로 정확한 시계를 만들려 했다.</p>
<h3>하위헌스 진자</h3>
<p>실 끝의 추가 사이클로이드를 따라가게 하려면 실이 휘어야 한다. 하위헌스는 매다는 점 양옆에 <b>사이클로이드 모양의 뺨</b>(노란 부분)을 대었다. 추가 흔들리면 실이 한쪽 뺨을 감았다 풀리는데, 길이 4r 인 실이 뺨 x = r(φ + sin φ), y = r(1 − cos φ) 에서 풀려 나가며 그리는 곡선(신개선)이 바로</p>
<span class="eq">x = r(φ − sin φ),  y = −r(1 − cos φ)<small>뺨과 같은 크기의 사이클로이드 — 사이클로이드의 신개선은 다시 사이클로이드</small></span>
<p>그래서 추는 사이클로이드 그릇 위의 공과 똑같이 움직이고, 진폭이 얼마든 <span class="key">주기 4π √(r / g′)</span> 이 같다. 실은 매다는 점에서 뺨을 따라 감긴 부분과 곧게 뻗은 부분으로 나뉘고, 곧은 부분은 추가 가는 길에 늘 수직(법선)이다.</p>
<p class="note">원 모양 그릇(보통 진자)에서는 높이 놓을수록 주기가 조금 길어진다. 진자 모드에서는 판을 수직으로 세우고 추가 구르지 않으므로 g′ = g 이다.</p>`,
  build(p, g) {
    const r = p.r as number, path = P.cycloidR(r, 2 * PI, 4000);
    const phis = [0.35, 2 * PI - 0.75, 1.25, 2 * PI - 1.8, 2.45];          // 왼쪽 · 오른쪽에서 번갈아 놓는다
    const cols = ["#ff4d6d", "#ff9f40", "#ffc21a", "#22c08a", "#3f8cff"];
    const pend = !!p.pend;
    const pp = pend ? [0.5, 1.45, 2 * PI - 0.95] : phis, pc = pend ? ["#2f5bff", "#e0262f", "#16a36b"] : cols;
    const lanes: LaneDef[] = pp.map((ph, i) => ({ key: "b" + i, name: pend ? `${i + 1}번 추` : `${i + 1}번 공`, color: pc[i], path, s0: 4 * r * (1 - Math.cos(ph / 2)), tag: true, loop: true, noTrack: pend }));
    const Tq = PI * Math.sqrt(r / g);
    // 뺨(축폐선) E(ψ) = (r(ψ + sin ψ), r(1 − cos ψ)) — 매다는 점은 ψ = π 인 (πr, 2r)
    const E = (ps: number): P.V2 => ({ x: r * (ps + Math.sin(ps)), y: r * (1 - Math.cos(ps)) });
    const C = (ph: number): P.V2 => ({ x: r * (ph - Math.sin(ph)), y: -r * (1 - Math.cos(ph)) });
    const yTop = 2 * r + 0.28;
    return {
      lanes, tEnd: 4 * Tq,
      ...(pend ? { bounds: { x0: -0.35, x1: 2 * PI * r + 0.35, y0: -2 * r - 0.4, y1: yTop + 0.1 }, cam: "normal" } : {}),
      extras(kit) {
        kit.line([{ x: PI * r, y: -2 * r - 0.25 }, { x: PI * r, y: pend ? -0.05 : 0.2 }], "#d94a5a", { r: 0.004, alpha: 0.7 });
        if (!pend) return;
        const cheek = Array.from({ length: 201 }, (_, i) => E((i / 200) * 2 * PI));
        kit.band(cheek, yTop, "#f7d76a", 1);
        kit.line(cheek, "#3a3a3a", { r: 0.005, z: 0.012 });
        kit.line([{ x: -0.3, y: yTop }, { x: 2 * PI * r + 0.3, y: yTop }], "#3a3a3a", { r: 0.008, z: 0.012 });
        kit.line(Array.from({ length: 201 }, (_, i) => C((i / 200) * 2 * PI)), "#55636f", { r: 0.0045, z: 0.006 });
        kit.dot(PI * r, 2 * r, "#222222", 0.04);
        const N = 48, strings = lanes.map(l => kit.poly(N, l.color, { r: 0.0055, z: 0.032 }));
        return (t, rr) => {
          rr.forEach((x, i) => {
            const s = P.sAt(x.run, t), ph = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - s / (4 * r))));
            // 감긴 부분: ψ = π → φ 의 뺨, 곧은 부분: E(φ) → 추
            let pe = ph; if (Math.abs(pe - PI) < 2e-3) pe = PI + (pe < PI ? -2e-3 : 2e-3);
            const k = 30, pts: P.V2[] = [];
            for (let j = 0; j < k; j++) pts.push(E(PI + ((pe - PI) * j) / (k - 1)));
            const e = pts[pts.length - 1], b = C(ph);
            for (let j = 1; j <= N - k; j++) pts.push({ x: e.x + ((b.x - e.x) * j) / (N - k), y: e.y + ((b.y - e.y) * j) / (N - k) });
            strings[i].set(pts);
          });
        };
      },
      readouts(t, rr) {
        const n = Math.floor(t / (2 * Tq) + 0.5), next = (2 * n + 1) * Tq;
        const atBottom = Math.abs(((t - Tq) % (2 * Tq) + 2 * Tq) % (2 * Tq)) < 0.015 || Math.abs((((t - Tq) % (2 * Tq)) + 2 * Tq) % (2 * Tq) - 2 * Tq) < 0.015;
        const xs = rr.map(x => P.at(x.lane.path, P.sAt(x.run, t)).x - PI * r);
        const spread = Math.max(...xs) - Math.min(...xs);
        return [["시각 t", `${f3(t)} s`], ["바닥 도착 π√(r/g′)", `${f3(Tq)} s`, "good"], ["주기 4π√(r/g′)", `${f3(4 * Tq)} s`], ["다음 바닥 도착", `${f3(next)} s`],
          [pend ? "추들의 수평 위치 차이" : "공들의 수평 위치 차이", atBottom ? "0 — 모두 바닥!" : `${(spread * 100).toFixed(1)} cm`, atBottom ? "good" : undefined]];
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
      marks: pend ? [{ text: "바닥", x: PI * r, y: -2 * r - 0.22, cls: "mark" }, { text: "매다는 점", x: PI * r, y: 2 * r + 0.14, cls: "mark" }, { text: "사이클로이드 뺨", x: 0.55 * r, y: 1.6 * r, cls: "mark" }]
        : [{ text: "바닥", x: PI * r, y: -2 * r - 0.22, cls: "mark" }],
      note: "가로: 시간, 세로: 바닥으로부터 수평 위치. 진폭은 달라도 모든 선이 같은 순간에 0(바닥)을 지난다",
    };
  },
};

/* ───────── ⑤ 직접 그려 보기: 손잡이로 곡선을 만들고, 컴퓨터가 다듬게 한다 ───────── */
const NH = 5, DH = 2;
const DR = { k: -1, pts: [] as P.V2[], hist: [] as number[], trail: [] as P.V2[][], iter: 0, busy: false };
const drawDefault = (W: number, H: number) => Array.from({ length: NH }, (_, i) => { const u = (i + 1) / (NH + 1); return { x: W * u, y: -H * u - 0.08 * H * Math.sin(PI * u) }; });
const drawCurve = (W: number, H: number, pts: P.V2[], per = 50) => P.spline([{ x: 0, y: 0 }, ...pts, { x: W, y: -H }], per);
function energyBars(c: CanvasRenderingContext2D, w: number, top: number, h: number, t: number, r: RunInfo[], g: number) {
  let yMin = 0;
  for (const x of r) for (const q of x.lane.path.pts) yMin = Math.min(yMin, q.y);
  const L = 44, R = w - 12, bh = Math.min(18, (h - 24) / Math.max(1, r.length) - 5);
  c.font = "11.5px system-ui, sans-serif"; c.textBaseline = "middle";
  c.textAlign = "left"; let lx = L;
  const leg = (txt: string, col?: string) => { if (col) { c.fillStyle = col; c.fillRect(lx, top + 2, 10, 10); lx += 14; } c.fillStyle = "rgba(220,240,255,.85)"; c.fillText(txt, lx, top + 7); lx += c.measureText(txt).width + 10; };
  leg("1 kg 당 에너지:"); leg("위치", "#5aa9ff"); leg("운동", "#ff9a3d"); leg("— 합은 늘 같다");
  r.forEach((x, i) => {
    const y = top + 20 + i * (bh + 5), q = P.at(x.lane.path, P.sAt(x.run, t)), tot = -yMin, ek = Math.max(0, -q.y), ep = Math.max(0, tot - ek);
    const W = R - L;
    c.fillStyle = "#5aa9ff"; c.fillRect(L, y, (ep / tot) * W, bh);
    c.fillStyle = "#ff9a3d"; c.fillRect(L + (ep / tot) * W, y, (ek / tot) * W, bh);
    c.fillStyle = x.lane.color; c.fillRect(L - 12, y, 7, bh);
    c.fillStyle = "#06202f"; c.textAlign = "right"; c.fillText(`${(g * ek).toFixed(1)} J`, R - 4, y + bh / 2);
  });
}
const draw: SceneDef = {
  id: "draw", icon: "✏️", tab: "⑤ 직접 그려 보기",
  title: "내가 만든 곡선 vs 사이클로이드 — 그리고 컴퓨터가 다듬으면",
  sub: "분홍 손잡이 다섯 개를 판 위에서 끌어 A 에서 B 로 가는 나만의 홈을 만든다. 놓는 순간 사이클로이드 · 직선과 경주한다. ‘자동으로 다듬기’를 누르면 컴퓨터가 손잡이를 조금씩 옮겨 시간이 줄어드는 쪽으로 곡선을 고치는데, 어디서 시작하든 사이클로이드에 다가간다.",
  chain: ["손잡이로 곡선 만들기", "경주", "시간이 줄도록 조금씩 고침", "사이클로이드에 다가감"],
  params: { k: 1.2, cyc: true, line: true, trail: true },
  controls: [
    { kind: "slider", key: "k", label: "수평 거리 / 수직 낙차 (W / H)", min: 0.4, max: 5, step: 0.01, fmt: v => v.toFixed(2) + (v > PI / 2 + 1e-9 ? "  > π/2" : v < PI / 2 - 1e-9 ? "  < π/2" : ""), num: [0.3, 8], note: "π/2 ≈ 1.571 보다 크면 사이클로이드는 B 보다 낮게 내려갔다 올라온다 — 내 곡선도 그렇게 만들어 보자. 오른쪽 칸에 숫자를 직접 넣어도 된다 (0.3 ~ 8). 바꾸면 손잡이가 처음 위치로 돌아간다" },
    { kind: "check", key: "cyc", label: "사이클로이드", color: "#ffc21a" },
    { kind: "check", key: "line", label: "직선", color: "#3f8cff" },
    { kind: "check", key: "trail", label: "다듬는 동안의 곡선 자국" },
    { kind: "button", key: "opt", label: "✨ 자동으로 다듬기", note: "손잡이를 시간이 가장 빨리 줄어드는 방향으로 조금씩 옮긴다 (경사 하강법)" },
    { kind: "button", key: "reset", label: "↺ 처음 곡선으로" },
  ],
  explain: `
<h3>해 보기</h3>
<ul><li>손잡이를 위로 끌어 A 보다 높게 만들면 공은 그 언덕을 넘지 못한다 — 속력은 A 에서 내려온 높이로만 정해지기 때문</li>
<li>처음을 가파르게 만들면 빨리 빨라지지만, 너무 깊으면 길이 길어진다. 가장 좋은 균형이 사이클로이드다</li>
<li>‘자동으로 다듬기’를 여러 번 눌러 보고, 손잡이를 엉뚱하게 옮긴 뒤에도 눌러 보자</li></ul>
<h3>컴퓨터는 어떻게 다듬을까?</h3>
<p>곡선을 잘게 나눈 꺾은선에서는 구간마다 가속도가 일정하므로 걸리는 시간을 바로 셀 수 있다:</p>
<span class="eq">T = Σ 2Δs / (v₁ + v₂),  v = √(2 g′ y)</span>
<p>손잡이 하나를 아주 조금 옮겨 T 가 얼마나 변하는지(기울기)를 열 개의 좌표 모두에 대해 재고, T 가 줄어드는 쪽으로 한 걸음 옮긴다 — <b>경사 하강법</b>. 더 줄일 수 없을 때 멈춘 곡선이 사이클로이드와 거의 겹친다. ② 의 T(ε) 그릇 바닥을 컴퓨터가 스스로 찾아가는 셈이다.</p>
<h3>에너지</h3>
<p>판을 따라 내려온 만큼 위치 에너지가 운동 에너지로 바뀐다. 아래 그래프에서 두 막대의 합은 어느 곡선이든 늘 같다. 그래서 같은 높이에서는 어느 곡선 위의 공이든 속력이 같고, 차이는 오직 <b>어디서 일찍 내려가느냐</b>에서 생긴다.</p>
<p class="note">GitHub 의 다른 최단 시간 곡선 실험들(두 점을 찍어 곡선 그리기, 유전 알고리즘으로 곡선 찾기, 에너지 표시)에서 아이디어를 얻었다.</p>`,
  build(p, g) {
    const k = p.k as number, H = DH, W = k * H;
    if (DR.k !== k || DR.pts.length !== NH) { DR.k = k; DR.pts = drawDefault(W, H); DR.hist = []; DR.trail = []; DR.iter = 0; }
    const mine = P.makePath(drawCurve(W, H, DR.pts));
    const lanes: LaneDef[] = [{ key: "mine", name: "내 곡선", color: "#ff4d9a", path: mine, tag: true }];
    if (p.cyc) lanes.push({ key: "cyc", name: "사이클로이드", color: "#ffc21a", path: P.cycloid(W, H).path, tag: true });
    if (p.line) lanes.push({ key: "line", name: "직선", color: "#3f8cff", path: P.line({ x: W, y: -H }), tag: true });
    const cyc = P.cycloid(W, H), Tth = cyc.phiE * Math.sqrt(cyc.r / g);
    const deep = cyc.phiE > PI ? 2 * cyc.r : H;                 // 사이클로이드의 가장 낮은 곳
    const x0 = -0.3, x1 = W + 0.3, y0 = Math.min(-H * 1.45, -deep - 0.45), y1 = 0.35;
    const high = mine.pts.some(q => q.y > 1e-6);
    return {
      lanes, tEnd: 0, bounds: { x0, x1, y0, y1 },
      handles: {
        pts: DR.pts, color: "#ff4d9a",
        preview: pts => drawCurve(W, H, pts, 24),
        commit: pts => { DR.pts = pts.map(q => ({ ...q })); DR.hist = []; DR.trail = []; DR.iter = 0; },
        clamp: q => ({ x: Math.min(x1 - 0.05, Math.max(x0 + 0.05, q.x)), y: Math.min(y1 - 0.05, Math.max(y0 + 0.05, q.y)) }),
      },
      extras(kit) {
        if (p.trail) DR.trail.forEach((pts, i) => kit.line(drawCurve(W, H, pts, 24), "#ff9ccc", { r: 0.0035, alpha: 0.25 + 0.4 * (i + 1) / DR.trail.length, z: 0.004 }));
        const gate = kit.gate(-0.16, 0.16, -0.07, "#e8eef4");
        const fin = kit.marker(W, -H, 0.1, "#ffffff");
        return (t, r) => {
          gate.lift(Math.min(1, t / 0.06));
          let best = 0, col = "#ffffff";
          for (const x of r) if (x.run.arrive !== null && t >= x.run.arrive) { const f = Math.exp(-(t - x.run.arrive) / 0.25); if (f > best) { best = f; col = x.lane.color; } }
          fin.set(0.3 + 0.7 * best, best > 0.02 ? col : "#ffffff");
        };
      },
      readouts(t, r) {
        const me = r.find(x => x.lane.key === "mine");
        const Tm = me?.run.arrive ?? null;
        const rows: [string, string, string?][] = [["시각 t", `${f3(t)} s`], ["사이클로이드 이론 T", `${f3(Tth)} s`, "good"],
          ["내 곡선", Tm === null ? (high ? "A 보다 높은 곳을 넘지 못함" : "도착 못 함") : t >= Tm ? `${f3(Tm)} s` : "달리는 중…", Tm === null ? "warn" : undefined],
          ["사이클로이드보다", Tm === null ? "—" : `${((Tm / Tth - 1) * 100).toFixed(2)} % 느림`, Tm !== null && Tm / Tth - 1 < 0.005 ? "good" : undefined],
          ["다듬은 횟수", DR.iter ? `${DR.iter} 번` : "아직 없음"]];
        return rows;
      },
      graph(c, w, h, t, r) {
        const hb = Math.round(h * 0.34), hm = Math.round(h * 0.3);
        c.clearRect(0, 0, w, h);
        timeBars(c, w, hb, t, r, true);
        // 가운데: 다듬을 때 T 의 변화
        c.save(); c.translate(0, hb);
        const L = 44, R = w - 12, T = 16, Bm = hm - 16;
        c.font = "11.5px system-ui, sans-serif"; c.textBaseline = "middle";
        if (DR.hist.length > 1) {
          const n = DR.hist.length - 1, vals = DR.hist.filter(Number.isFinite), tMax = Math.max(...vals, Tth * 1.01), tMin = Math.min(Tth, ...vals);
          const X = (i: number) => L + (i / n) * (R - L), Y = (v: number) => Bm - ((v - tMin) / Math.max(1e-6, tMax - tMin)) * (Bm - T);
          c.strokeStyle = "rgba(255,194,26,.8)"; c.setLineDash([5, 4]); c.beginPath(); c.moveTo(L, Y(Tth)); c.lineTo(R, Y(Tth)); c.stroke(); c.setLineDash([]);
          c.strokeStyle = "#ff4d9a"; c.lineWidth = 2.2; c.beginPath();
          DR.hist.forEach((v, i) => { if (!Number.isFinite(v)) return; i ? c.lineTo(X(i), Y(v)) : c.moveTo(X(i), Y(v)); }); c.stroke(); c.lineWidth = 1;
          c.fillStyle = "#ff9ccc"; c.textAlign = "left"; c.fillText("다듬을수록 줄어드는 시간 T", L, T - 6);
          c.fillStyle = "#ffe17a"; c.textAlign = "right"; c.fillText("사이클로이드", R, Y(Tth) - 9);
          c.fillStyle = "rgba(220,240,255,.7)"; c.textAlign = "center"; c.fillText("0", L, Bm + 9); c.fillText(`${DR.iter} 번`, R - 14, Bm + 9);
        } else { c.fillStyle = "rgba(220,240,255,.6)"; c.textAlign = "left"; c.fillText("‘✨ 자동으로 다듬기’를 누르면 줄어드는 시간 T 가 그려진다", L, hm / 2); }
        c.restore();
        energyBars(c, w, hb + hm, h - hb - hm, t, r, g);
      },
      marks: [{ text: "A 출발", x: 0, y: 0.15, cls: "mark" }, { text: "B 결승", x: W + 0.05, y: -H - 0.2, cls: "mark" },
        ...(cyc.phiE > PI + 1e-3 ? [{ text: `사이클로이드 최저점 (B 보다 ${((deep - H) * 100).toFixed(0)} cm 낮음)`, x: PI * cyc.r, y: -deep - 0.18, cls: "warn" }] : [])],
      graphH: 380,
      note: "위: 도착 순위 · 가운데: 자동으로 다듬을 때 내 곡선의 시간(점선 = 사이클로이드) · 아래: 공마다 위치 에너지와 운동 에너지",
    };
  },
  actions: {
    reset(_p, _g, rebuild) { if (DR.busy) return; DR.k = -1; rebuild(true); },
    opt(_p, g, rebuild) {
      if (DR.busy) return;
      const W = DR.k * DH, H = DH;
      const f = (x: number[]) => P.timeOf(drawCurve(W, H, Array.from({ length: NH }, (_, i) => ({ x: x[2 * i], y: x[2 * i + 1] })), 24), g);
      let x = DR.pts.flatMap(q => [q.x, Math.min(q.y, -0.03)]);
      if (!Number.isFinite(f(x))) x = drawDefault(W, H).flatMap(q => [q.x, q.y]);
      const hist = [f(x)], snaps: { it: number; x: number[] }[] = [];
      const keep = new Set([1, 2, 3, 4, 6, 8, 11, 15, 20, 27, 36, 48, 64, 85, 110, 140, 180]);
      let step = 0.05;
      for (let it = 1; it <= 180; it++) {
        const f0 = hist[hist.length - 1], gr = x.map((_, j) => { const e = 1e-4, a = x.slice(), b = x.slice(); a[j] += e; b[j] -= e; const fa = f(a), fb = f(b); return Number.isFinite(fa) && Number.isFinite(fb) ? (fa - fb) / (2 * e) : 0; });
        const gn = Math.hypot(...gr) || 1;
        let s = step * 2, xn = x, fn = f0;
        for (let k = 0; k < 30; k++) { const c = x.map((v, j) => v - (s * gr[j]) / gn), fc = f(c); if (fc < f0) { xn = c; fn = fc; break; } s /= 2; }
        step = s; x = xn; hist.push(fn);
        if (keep.has(it)) snaps.push({ it, x: x.slice() });
        if (step < 1e-7) { if (!snaps.length || snaps[snaps.length - 1].it !== it) snaps.push({ it, x: x.slice() }); break; }
      }
      DR.busy = true; DR.trail = [DR.pts.map(q => ({ ...q }))];
      let k = 0;
      const tick = () => {
        const sn = snaps[k];
        DR.pts = Array.from({ length: NH }, (_, i) => ({ x: sn.x[2 * i], y: sn.x[2 * i + 1] }));
        DR.hist = hist.slice(0, sn.it + 1); DR.iter = sn.it;
        rebuild(true);
        k++;
        if (k < snaps.length) { DR.trail.push(DR.pts.map(q => ({ ...q }))); if (DR.trail.length > 7) DR.trail.shift(); setTimeout(tick, 260); }
        else DR.busy = false;
      };
      tick();
    },
  },
};

/* ───────── ⑥ 접선은 구름원의 맨 위, 법선은 맨 아래를 지난다 ───────── */
const tangent: SceneDef = {
  id: "tangent", icon: "⟂", tab: "⑥ 접선과 구름원", geo: true,
  title: "사이클로이드의 접선은 구름원의 맨 위, 법선은 맨 아래를 지난다",
  sub: "바닥 위를 미끄러짐 없이 구르는 원의 한 점 P 가 사이클로이드를 그린다. 어느 순간이든 P 에서의 접선(주황)은 구름원의 맨 위 점 T 를, 접선에 수직인 법선(하늘색)은 원이 바닥에 닿은 맨 아래 점 C 를 지난다.",
  chain: ["구르는 원", "순간 회전 중심 = 바닥 접점 C", "속도 ⟂ CP → 법선은 C 를 지남", "TC 는 지름 → ∠TPC = 90°", "접선은 T 를 지남"],
  params: { r: 0.7, tan: true, nor: true, dia: true, trace: true },
  controls: [
    { kind: "slider", key: "r", label: "구름원 반지름 r", min: 0.4, max: 1, step: 0.05, fmt: v => `${v.toFixed(2)} m` },
    { kind: "check", key: "tan", label: "접선 (→ 맨 위 T)", color: "#ff8a3d" },
    { kind: "check", key: "nor", label: "법선 (→ 맨 아래 C)", color: "#3fd0ff" },
    { kind: "check", key: "dia", label: "지름 TC 와 직각 표시", color: "#0b2a44" },
    { kind: "check", key: "trace", label: "그려진 사이클로이드", color: "#ff4d9a" },
  ],
  explain: `
<h3>법선이 맨 아래 점 C 를 지나는 까닭</h3>
<p>원이 미끄러지지 않고 구르면, 바닥에 닿은 점 C 는 그 순간 멈춰 있다. 그래서 원 전체는 그 순간 <b>C 를 중심으로 도는 것</b>과 같다(순간 회전 중심). 원 위의 점 P 의 속도는 반지름 CP 에 수직이고, 속도 방향이 곧 접선 방향이므로</p>
<span class="eq">접선 ⟂ CP  ⇒  P 의 법선은 C 를 지난다</span>
<h3>접선이 맨 위 점 T 를 지나는 까닭</h3>
<p>T 와 C 는 구름원의 지름의 양 끝이다. 지름에 대한 원주각은 90° 이므로 <span class="key">∠TPC = 90°</span>, 즉 PT ⟂ PC. 접선도 PC 에 수직이므로 접선은 PT 와 같은 직선 — 접선은 T 를 지난다.</p>
<h3>식으로 확인</h3>
<span class="eq">P = (r(φ − sin φ), r(1 − cos φ)),  T = (rφ, 2r),  C = (rφ, 0)<small>φ = 원이 구른 각</small></span>
<p>접선 방향 dP/dφ = r(1 − cos φ, sin φ), T − P = r(sin φ, 1 + cos φ) 이고</p>
<span class="eq">(1 − cos φ)(1 + cos φ) − sin φ · sin φ = 1 − cos²φ − sin²φ = 0<small>두 벡터가 평행 → 접선은 T 를 지난다</small></span>
<p class="note">최단 시간 곡선(①~⑤)은 이 그림을 위아래로 뒤집은 것이다. 그때는 천장에 닿은 점(위)이 법선 쪽, 반대쪽 끝(아래)이 접선 쪽이 된다.</p>`,
  build(p) {
    const r = p.r as number, L = 2 * PI * r, om = (2 * PI) / 3.2;
    const cyc = (ph: number): P.V2 => ({ x: r * (ph - Math.sin(ph)), y: r * (1 - Math.cos(ph)) });
    const full = Array.from({ length: 241 }, (_, i) => cyc((i / 240) * 2 * PI));
    const ext = (a: P.V2, b: P.V2, k0: number, k1: number): P.V2[] => [{ x: a.x + (b.x - a.x) * k0, y: a.y + (b.y - a.y) * k0 }, { x: a.x + (b.x - a.x) * k1, y: a.y + (b.y - a.y) * k1 }];
    return {
      lanes: [], tEnd: (2 * PI) / om, cam: "normal",
      bounds: { x0: -r - 0.2, x1: L + r + 0.2, y0: -0.4, y1: 2 * r + 0.4 },
      extras(kit) {
        kit.line([{ x: -0.3, y: 0 }, { x: L + 0.3, y: 0 }], "#1d5f8c", { r: 0.011 });                      // 바닥
        kit.line(full, "#ff4d9a", { r: 0.0035, alpha: 0.28, z: 0.004 });                                     // 한 바퀴 전체 (흐리게)
        const trace = kit.poly(160, "#ff4d9a", { r: 0.0065, z: 0.008 });
        const wh = kit.wheel(r, "#1479c9");
        const tanL = kit.poly(2, "#ff8a3d", { r: 0.006, z: 0.03 }), norL = kit.poly(2, "#3fd0ff", { r: 0.006, z: 0.03 });
        const dia = kit.poly(2, "#0b2a44", { r: 0.0045, z: 0.028 }), sq = kit.poly(3, "#0b2a44", { r: 0.004, z: 0.032 });
        const pD = kit.dot(0, 0, "#ff3b6b", 0.06), tD = kit.dot(0, 2 * r, "#ff8a3d", 0.05), cD = kit.dot(0, 0, "#3fd0ff", 0.05);
        const pT = kit.tag("P", "mark"), tT = kit.tag("T 맨 위", "mark"), cT = kit.tag("C 맨 아래 (바닥 접점)", "mark");
        return t => {
          const ph = Math.min(om * t, 2 * PI);
          const P0 = cyc(ph), T0 = { x: r * ph, y: 2 * r }, C0 = { x: r * ph, y: 0 };
          wh.set(r * ph, r, -ph);
          pD.set(P0.x, P0.y); tD.set(T0.x, T0.y); cD.set(C0.x, C0.y);
          pT.set(P0.x - 0.1, P0.y + 0.1); tT.set(T0.x, T0.y + 0.16); cT.set(C0.x, C0.y - 0.17);
          trace.set(p.trace && ph > 0.01 ? Array.from({ length: 160 }, (_, i) => cyc((i / 159) * ph)) : []);
          const deg = Math.hypot(P0.x - C0.x, P0.y - C0.y) < 0.02;             // P 가 바닥에 닿아 T, C 와 한 줄이 되는 순간
          tanL.set(p.tan && !deg ? ext(P0, T0, -0.45, 1.25) : []);
          norL.set(p.nor && !deg ? ext(P0, C0, -0.6, 1.2) : []);
          dia.set(p.dia ? [T0, C0] : []);
          if (p.dia && !deg) {
            const s = Math.min(0.09, 0.35 * Math.hypot(P0.x - C0.x, P0.y - C0.y));
            const u = (a: P.V2) => { const L2 = Math.hypot(a.x - P0.x, a.y - P0.y) || 1; return { x: (a.x - P0.x) / L2, y: (a.y - P0.y) / L2 }; };
            const a = u(T0), b = u(C0);
            sq.set([{ x: P0.x + a.x * s, y: P0.y + a.y * s }, { x: P0.x + (a.x + b.x) * s, y: P0.y + (a.y + b.y) * s }, { x: P0.x + b.x * s, y: P0.y + b.y * s }]);
          } else sq.set([]);
        };
      },
      readouts(t) {
        const ph = Math.min(om * t, 2 * PI), P0 = cyc(ph);
        const d = { x: 1 - Math.cos(ph), y: Math.sin(ph) }, v = { x: Math.sin(ph), y: 1 + Math.cos(ph) };      // 접선 방향, T − P
        const ang = (a: P.V2, b: P.V2) => { const c = Math.abs(a.x * b.y - a.y * b.x) / ((Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)) || 1); return (Math.asin(Math.min(1, c)) * 180) / PI; };
        const w = { x: Math.sin(ph), y: -(1 - Math.cos(ph)) };                                                    // C − P (÷ r)
        const deg = ph < 0.02 || ph > 2 * PI - 0.02;
        const dot = (a: P.V2, b: P.V2) => (a.x * b.x + a.y * b.y) / ((Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)) || 1);
        return [["구른 각 φ", `${((ph * 180) / PI).toFixed(1)}°`], ["P", `(${f3(P0.x)}, ${f3(P0.y)}) m`],
          ["접선과 직선 PT 가 이루는 각", deg ? "— (P 가 바닥)" : `${ang(d, v).toFixed(3)}°  → 같은 직선`, deg ? undefined : "good"],
          ["∠TPC (지름의 원주각)", deg ? "—" : `${((Math.acos(Math.max(-1, Math.min(1, dot(v, w)))) * 180) / PI).toFixed(2)}°`, deg ? undefined : "good"],
          ["접선의 기울기 각", deg ? "—" : `${((Math.atan2(d.y, d.x) * 180) / PI).toFixed(1)}°`]];
      },
      graph(c, w, h, t) {
        // 오른쪽: 구름원만 크게 떼어 본 그림 (지름 TC, ∠TPC = 90°)
        c.clearRect(0, 0, w, h);
        const ph = Math.min(om * t, 2 * PI), R = Math.min(w * 0.3, h * 0.36), cx = w / 2, cy = h / 2 + 4;
        const at = (a: number) => ({ x: cx + R * Math.sin(a), y: cy + R * Math.cos(a) });            // a = 0: 맨 아래
        const Pp = at(-ph), Tp = { x: cx, y: cy - R }, Cp = { x: cx, y: cy + R };
        c.lineWidth = 2; c.strokeStyle = "#3a8fd6"; c.beginPath(); c.arc(cx, cy, R, 0, 2 * PI); c.stroke();
        c.strokeStyle = "#1d5f8c"; c.beginPath(); c.moveTo(cx - R * 1.6, Cp.y); c.lineTo(cx + R * 1.6, Cp.y); c.stroke();
        c.setLineDash([5, 4]); c.strokeStyle = "rgba(255,255,255,.8)"; c.beginPath(); c.moveTo(Tp.x, Tp.y); c.lineTo(Cp.x, Cp.y); c.stroke(); c.setLineDash([]);
        const line = (a: { x: number; y: number }, b: { x: number; y: number }, col: string, k0: number, k1: number) => { c.strokeStyle = col; c.lineWidth = 2.4; c.beginPath(); c.moveTo(a.x + (b.x - a.x) * k0, a.y + (b.y - a.y) * k0); c.lineTo(a.x + (b.x - a.x) * k1, a.y + (b.y - a.y) * k1); c.stroke(); };
        const deg = ph < 0.02 || ph > 2 * PI - 0.02;
        if (!deg) {
          line(Pp, Tp, "#ff8a3d", -0.35, 1.2); line(Pp, Cp, "#3fd0ff", -0.5, 1.15);
          const u = (q: { x: number; y: number }) => { const L2 = Math.hypot(q.x - Pp.x, q.y - Pp.y) || 1; return { x: (q.x - Pp.x) / L2, y: (q.y - Pp.y) / L2 }; };
          const a = u(Tp), b = u(Cp), s = 11;
          c.strokeStyle = "#fff"; c.lineWidth = 1.5; c.beginPath(); c.moveTo(Pp.x + a.x * s, Pp.y + a.y * s); c.lineTo(Pp.x + (a.x + b.x) * s, Pp.y + (a.y + b.y) * s); c.lineTo(Pp.x + b.x * s, Pp.y + b.y * s); c.stroke();
        }
        const dot = (q: { x: number; y: number }, col: string) => { c.fillStyle = col; c.beginPath(); c.arc(q.x, q.y, 5, 0, 2 * PI); c.fill(); };
        dot(Tp, "#ff8a3d"); dot(Cp, "#3fd0ff"); dot(Pp, "#ff3b6b");
        c.font = "13px system-ui, sans-serif"; c.textBaseline = "middle"; c.fillStyle = "#fff"; c.textAlign = "center";
        c.fillText("T", Tp.x, Tp.y - 14); c.fillText("C", Cp.x, Cp.y + 14); c.fillText("P", Pp.x + (Pp.x - cx) * 0.18, Pp.y + (Pp.y - cy) * 0.18);
        c.textAlign = "left"; c.font = "12px system-ui, sans-serif";
        c.fillStyle = "#ffb27a"; c.fillText("주황: 접선 = 직선 PT", 10, 14);
        c.fillStyle = "#8ee6ff"; c.fillText("하늘: 법선 = 직선 PC", 10, 32);
        c.fillStyle = "rgba(220,240,255,.8)"; c.fillText("TC 는 지름 → ∠TPC = 90°", 10, h - 14);
      },
      marks: [],
      graphH: 260,
      note: "구름원만 떼어 본 그림: 원 위의 어느 점 P 에서든 지름 TC 를 보는 각은 직각이다",
    };
  },
};

export const SCENES: SceneDef[] = [galileo, race, dip, tauto, draw, tangent];
