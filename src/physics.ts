/* 곡선 위를 구르는 공의 운동
 *  좌표: 출발점 A = (0, 0), x 오른쪽, y 위 (단위 m)
 *  곡선은 잘게 나눈 꺾은선(호의 길이 s 로 매개)으로 다루고,
 *  접선 방향 운동방정식  s'' = −g_eff · dy/ds  를 RK4 로 적분한다.
 *  구름(미끄러짐 없이 구르는 속이 찬 공): 회전 운동에 에너지 일부가 가므로 g_eff = 5/7 · g
 *  미끄러짐(마찰 없음): g_eff = g
 *  어느 쪽이든 모든 곡선에 같은 비율이 곱해지므로 "어느 곡선이 가장 빠른가"는 바뀌지 않는다. */

export const G = 9.81;
export type V2 = { x: number; y: number };

export interface Path { pts: V2[]; cum: number[]; len: number }

export function makePath(pts: V2[]): Path {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return { pts, cum, len: cum[cum.length - 1] };
}

/** 호의 길이 s 에서의 점과 단위 접선 */
export function at(p: Path, s: number) {
  const { pts, cum } = p;
  if (s <= 0) s = 0;
  if (s >= p.len) s = p.len;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const a = pts[lo], b = pts[hi], L = cum[hi] - cum[lo] || 1e-9, f = (s - cum[lo]) / L;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, tx: (b.x - a.x) / L, ty: (b.y - a.y) / L };
}

/** 미리 계산한 운동: dt 간격으로 s 를 저장. arrive = 끝점 도착 시각(없으면 null) */
export interface Run { dt: number; s: Float64Array; n: number; arrive: number | null; path: Path }

export function simulate(path: Path, gEff: number, o: { s0?: number; tMax: number; stopAtEnd?: boolean }): Run {
  const h = 1 / 4000, rec = 1 / 1000, every = Math.round(rec / h);
  const nMax = Math.ceil(o.tMax / rec) + 2;
  const out = new Float64Array(nMax);
  const acc = (s: number) => -gEff * at(path, s).ty;
  let s = o.s0 ?? 0, v = 0, t = 0, k = 0, arrive: number | null = null;
  out[k++] = s;
  for (let i = 1; k < nMax; i++) {
    const k1v = acc(s), k1s = v;
    const k2v = acc(s + 0.5 * h * k1s), k2s = v + 0.5 * h * k1v;
    const k3v = acc(s + 0.5 * h * k2s), k3s = v + 0.5 * h * k2v;
    const k4v = acc(s + h * k3s), k4s = v + h * k3v;
    const sN = s + (h / 6) * (k1s + 2 * k2s + 2 * k3s + k4s);
    const vN = v + (h / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
    if (o.stopAtEnd !== false && arrive === null && sN >= path.len) {
      arrive = t + h * (path.len - s) / Math.max(1e-9, sN - s);
      s = path.len; v = 0;
    } else if (arrive === null) { s = Math.max(0, sN); v = vN; }
    t += h;
    if (i % every === 0) out[k++] = s;
    if (arrive !== null && t > arrive + 0.05 && o.stopAtEnd !== false) { while (k < nMax) out[k++] = path.len; break; }
  }
  return { dt: rec, s: out, n: nMax, arrive, path };
}

export function sAt(r: Run, t: number) {
  const f = t / r.dt;
  if (f <= 0) return r.s[0];
  const i = Math.floor(f);
  if (i >= r.n - 1) return r.s[r.n - 1];
  return r.s[i] + (r.s[i + 1] - r.s[i]) * (f - i);
}

/* ───────── 곡선들 ───────── */

const sample = (n: number, f: (u: number) => V2) => Array.from({ length: n + 1 }, (_, i) => f(i / n));

export function line(B: V2, n = 200) { return makePath(sample(n, u => ({ x: B.x * u, y: B.y * u }))); }

/** 수평 거리 / 수직 낙차 비 k 를 만족하는 사이클로이드의 끝 매개변수 φ:  (φ − sin φ)/(1 − cos φ) = k */
export const cycRatio = (p: number) => (p - Math.sin(p)) / (1 - Math.cos(p));
export function solvePhi(k: number) {
  let lo = 1e-6, hi = 2 * Math.PI - 1e-6;
  for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (cycRatio(m) < k) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/** A 에서 B(W, −H) 로 가는 사이클로이드 x = r(φ − sin φ), y = −r(1 − cos φ).  T = φ_B · √(r / g) */
export function cycloid(W: number, H: number, n = 3000, phiMax?: number) {
  const phiE = solvePhi(W / H), r = H / (1 - Math.cos(phiE));
  const pe = phiMax ?? phiE;
  const path = makePath(sample(n, u => { const p = pe * u; return { x: r * (p - Math.sin(p)), y: -r * (1 - Math.cos(p)) }; }));
  return { path, r, phiE };
}

/** 변형 사이클로이드: 양 끝(A, B)은 그대로 두고 가운데를 법선 방향으로 ε · sin²(πu) 만큼 밀어 낸 곡선
 *  ε > 0 이면 얕게(직선 쪽으로), ε < 0 이면 깊게. ε = 0 이 사이클로이드 → T(ε) 는 ε = 0 에서 가장 작다 */
export function bentCycloid(W: number, H: number, eps: number, n = 3000) {
  const phiE = solvePhi(W / H), r = H / (1 - Math.cos(phiE));
  return makePath(sample(n, u => {
    const p = phiE * u, x = r * (p - Math.sin(p)), y = -r * (1 - Math.cos(p));
    const tx = 1 - Math.cos(p), ty = -Math.sin(p), L = Math.hypot(tx, ty) || 1;
    const k = eps * Math.sin(Math.PI * u) ** 2;              // 양 끝에서 2차로 0 → 출발 방향이 매끄럽게 바뀐다
    return { x: x - (ty / L) * k, y: y + (tx / L) * k };
  }));
}

/** 반지름 r 인 사이클로이드 φ ∈ [0, φ1] */
export function cycloidR(r: number, phi1: number, n = 3000) {
  return makePath(sample(n, u => { const p = phi1 * u; return { x: r * (p - Math.sin(p)), y: -r * (1 - Math.cos(p)) }; }));
}

/** A 에서 수평선 아래로 angle(라디안) 방향으로 출발해 B 를 지나는 원호 */
export function arc(B: V2, angle: number, n = 2000) {
  const d = { x: Math.cos(angle), y: -Math.sin(angle) };
  const nn = { x: Math.sin(angle), y: Math.cos(angle) };            // d 에 수직, 곡선 안쪽
  const R = (B.x * B.x + B.y * B.y) / (2 * (nn.x * B.x + nn.y * B.y));
  const C = { x: nn.x * R, y: nn.y * R };
  const a0 = Math.atan2(-C.y, -C.x);
  const sgn = Math.sign(-Math.sin(a0) * d.x + Math.cos(a0) * d.y) || 1;
  let a1 = Math.atan2(B.y - C.y, B.x - C.x);
  while (sgn > 0 ? a1 <= a0 : a1 >= a0) a1 += sgn * 2 * Math.PI;
  return makePath(sample(n, u => { const a = a0 + (a1 - a0) * u; return { x: C.x + R * Math.cos(a), y: C.y + R * Math.sin(a) }; }));
}

/** 3차 베지에 곡선 */
export function bezier(P1: V2, P2: V2, B: V2, n = 3000) {
  return makePath(sample(n, u => {
    const v = 1 - u, a = 3 * v * v * u, b = 3 * v * u * u, c = u * u * u;
    return { x: a * P1.x + b * P2.x + c * B.x, y: a * P1.y + b * P2.y + c * B.y };
  }));
}

/** 조절점들을 지나는 매끄러운 곡선 (구심 캣멀-롬 스플라인). per = 구간마다 나누는 수 */
export function spline(ctrl: V2[], per = 60): V2[] {
  const P = [{ x: 2 * ctrl[0].x - ctrl[1].x, y: 2 * ctrl[0].y - ctrl[1].y }, ...ctrl,
    { x: 2 * ctrl[ctrl.length - 1].x - ctrl[ctrl.length - 2].x, y: 2 * ctrl[ctrl.length - 1].y - ctrl[ctrl.length - 2].y }];
  const out: V2[] = [];
  const tj = (a: V2, b: V2) => Math.max(1e-6, Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)));
  for (let i = 1; i < P.length - 2; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    const t0 = 0, t1 = t0 + tj(p0, p1), t2 = t1 + tj(p1, p2), t3 = t2 + tj(p2, p3);
    for (let k = i === 1 ? 0 : 1; k <= per; k++) {
      const t = t1 + ((t2 - t1) * k) / per;
      const L = (a: V2, b: V2, ta: number, tb: number) => ({ x: ((tb - t) * a.x + (t - ta) * b.x) / (tb - ta), y: ((tb - t) * a.y + (t - ta) * b.y) / (tb - ta) });
      const A1 = L(p0, p1, t0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3);
      const B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3);
      out.push(L(B1, B2, t1, t2));
    }
  }
  return out;
}

/** 꺾은선을 따라 정지 상태에서 미끄러져 내려가는 시간 (구간마다 등가속도이므로 t = 2L / (v₁ + v₂) 가 정확).
 *  출발점보다 높은 곳이 있으면 넘지 못하므로 Infinity */
export function timeOf(pts: V2[], g: number) {
  let T = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (b.y > 1e-9) return Infinity;
    const v1 = Math.sqrt(2 * g * Math.max(0, -a.y)), v2 = Math.sqrt(2 * g * Math.max(0, -b.y));
    if (v1 + v2 < 1e-12) return Infinity;
    T += (2 * Math.hypot(b.x - a.x, b.y - a.y)) / (v1 + v2);
  }
  return T;
}

/** 꺾은선 둘을 잇는다 (뒤 곡선을 앞 곡선 끝으로 옮김) */
export function join(a: Path, tail: V2[]) {
  const e = a.pts[a.pts.length - 1];
  return makePath([...a.pts, ...tail.slice(1).map(p => ({ x: p.x + e.x, y: p.y + e.y }))]);
}
