// ===== ペンタコード core (生成・読み取り) =====
// GF(256) / Reed-Solomon
const GF_EXP = new Uint8Array(512), GF_LOG = new Uint8Array(256);
(function () { let x = 1; for (let i = 0; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]; })();
function gfMul(a, b) { return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]; }
function gfDiv(a, b) { if (a === 0) return 0; return GF_EXP[(GF_LOG[a] + 255 - GF_LOG[b]) % 255]; }
function gfPow(x, p) { return GF_EXP[(((GF_LOG[x] * p) % 255) + 255) % 255]; }
function gfInv(x) { return GF_EXP[255 - GF_LOG[x]]; }
function polyScale(p, x) { return p.map(c => gfMul(c, x)); }
function polyAdd(p, q) { const r = new Array(Math.max(p.length, q.length)).fill(0); for (let i = 0; i < p.length; i++) r[i + r.length - p.length] = p[i]; for (let i = 0; i < q.length; i++) r[i + r.length - q.length] ^= q[i]; return r; }
function polyMul(p, q) { const r = new Array(p.length + q.length - 1).fill(0); for (let j = 0; j < q.length; j++) for (let i = 0; i < p.length; i++) r[i + j] ^= gfMul(p[i], q[j]); return r; }
function polyEval(p, x) { let y = p[0]; for (let i = 1; i < p.length; i++) y = gfMul(y, x) ^ p[i]; return y; }
function polyDiv(dd, dv) { const o = dd.slice(); for (let i = 0; i < dd.length - (dv.length - 1); i++) { const c = o[i]; if (c !== 0) for (let j = 1; j < dv.length; j++) if (dv[j] !== 0) o[i + j] ^= gfMul(dv[j], c); } const s = o.length - (dv.length - 1); return [o.slice(0, s), o.slice(s)]; }
const GEN_CACHE = {};
function rsGen(n) { if (GEN_CACHE[n]) return GEN_CACHE[n]; let g = [1]; for (let i = 0; i < n; i++) g = polyMul(g, [1, gfPow(2, i)]); return (GEN_CACHE[n] = g); }
function rsEncode(msg, n) { const gen = rsGen(n); const o = msg.concat(new Array(n).fill(0)); for (let i = 0; i < msg.length; i++) { const c = o[i]; if (c !== 0) for (let j = 1; j < gen.length; j++) o[i + j] ^= gfMul(gen[j], c); } for (let i = 0; i < msg.length; i++) o[i] = msg[i]; return o; }
function rsSynd(msg, n) { const s = [0]; for (let i = 0; i < n; i++) s.push(polyEval(msg, gfPow(2, i))); return s; }
function rsLocator(synd, n) {
  let el = [1], ol = [1]; const sh = synd.length - n;
  for (let i = 0; i < n; i++) {
    const K = i + sh; let d = synd[K];
    for (let j = 1; j < el.length; j++) d ^= gfMul(el[el.length - 1 - j], synd[K - j]);
    ol = ol.concat([0]);
    if (d !== 0) { if (ol.length > el.length) { const nl = polyScale(ol, d); ol = polyScale(el, gfInv(d)); el = nl; } el = polyAdd(el, polyScale(ol, d)); }
  }
  while (el.length && el[0] === 0) el.shift();
  if ((el.length - 1) * 2 > n) return null;
  return el;
}
function rsDecode(msg, n) {
  const synd = rsSynd(msg, n);
  if (synd.every(v => v === 0)) return { data: msg.slice(0, msg.length - n), fixed: 0 };
  const el = rsLocator(synd, n); if (!el) return null;
  const rev = el.slice().reverse(), errs = el.length - 1, pos = [];
  for (let i = 0; i < msg.length; i++) if (polyEval(rev, gfPow(2, i)) === 0) pos.push(msg.length - 1 - i);
  if (pos.length !== errs || errs === 0) return null;
  const cp = pos.map(p => msg.length - 1 - p);
  let loc = [1]; for (const i of cp) loc = polyMul(loc, polyAdd([1], [gfPow(2, i), 0]));
  const [, rem] = polyDiv(polyMul(synd.slice().reverse(), loc), [1].concat(new Array(loc.length).fill(0)));
  const evRev = rem; // = errEval reversed twice → original order for evaluation
  const X = cp.map(c => gfPow(2, c));
  const E = new Array(msg.length).fill(0);
  for (let i = 0; i < X.length; i++) {
    const Xi = X[i], Xinv = gfInv(Xi); let elp = 1;
    for (let j = 0; j < X.length; j++) if (j !== i) elp = gfMul(elp, 1 ^ gfMul(Xinv, X[j]));
    if (elp === 0) return null;
    const y = gfMul(Xi, polyEval(evRev, Xinv));
    E[pos[i]] = gfDiv(y, elp);
  }
  const fixed = polyAdd(msg, E);
  if (!rsSynd(fixed, n).every(v => v === 0)) return null;
  return { data: fixed.slice(0, fixed.length - n), fixed: errs };
}

// ===== シンボル定義 =====
const SIZES = [15, 19, 23, 27, 31, 35, 39, 43];
// 誤り訂正レベル: 誤り訂正語の割合（QRのL/M/Q/Hの訂正率 約7/15/25/30% に合わせる）
const LEVELS = { L: 0.15, M: 0.30, Q: 0.50, H: 0.60 };
const LEVEL_PCT = { L: 7, M: 15, Q: 25, H: 30 };
const LAYOUT_CACHE = {};
function layout(N, lv) {
  const key = N + lv; if (LAYOUT_CACHE[key]) return LAYOUT_CACHE[key];
  const c = Math.round(N * 0.25), lim = N - c - Math.SQRT2 - 0.25, cells = [];
  for (let y = 1; y <= N - 2; y++) for (let x = 1; x <= N - 2; x++) if ((x + 1) - y <= lim) cells.push(y * N + x);
  const total = Math.min(255, Math.floor(cells.length / 8));
  let ec = Math.max(2, Math.round(total * LEVELS[lv] / 2) * 2);
  return (LAYOUT_CACHE[key] = { N, c, lv, cells, total, ec, data: total - ec });
}
// レベルごとに別のマスク（レベルの取り違えで誤った文字を出さないため）
const MASKS = {
  L: (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  M: (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
  Q: (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
  H: (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
};
function maskBit(x, y, lv) { return MASKS[lv](x, y) ? 1 : 0; }
function utf8(s) { return Array.from(new TextEncoder().encode(s)); }

function encodeSymbol(text, lv) {
  const b = utf8(text);
  let L = null;
  for (const N of SIZES) { const t = layout(N, lv); if (t.data >= b.length + 1) { L = t; break; } }
  if (!L) return null;
  const pay = [b.length].concat(b);
  for (let k = 0; pay.length < L.data; k++) pay.push(k % 2 ? 0x11 : 0xEC);
  const cw = rsEncode(pay, L.ec);
  const grid = new Uint8Array(L.N * L.N);
  L.cells.forEach((p, k) => {
    const bit = k < L.total * 8 ? (cw[k >> 3] >> (7 - (k & 7))) & 1 : 0;
    grid[p] = bit ^ maskBit(p % L.N, Math.floor(p / L.N), lv);
  });
  return { L, grid, bytes: b.length };
}
// モジュール座標 (px,py) が黒か。-1: シンボル外
function symbolDark(sym, px, py) {
  const { N, c } = sym.L;
  if (px < 0 || py < 0 || px > N || py > N || px - py > N - c) return -1;
  if (px < 1 || py < 1 || px > N - 1 || py > N - 1 || px - py > N - c - Math.SQRT2) return 1;
  return sym.grid[Math.floor(py) * N + Math.floor(px)];
}
// グレースケール画像に描画（q: 余白モジュール, m: 1モジュールのピクセル数）
function renderGray(sym, m, q) {
  const N = sym.L.N, S = Math.round((N + 2 * q) * m), out = new Uint8ClampedArray(S * S);
  const ss = [0.25, 0.75];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = 0;
    for (const a of ss) for (const b of ss) v += symbolDark(sym, (x + a) / m - q, (y + b) / m - q) === 1 ? 1 : 0;
    out[y * S + x] = 255 - Math.round(v * 255 / 4);
  }
  return { S, data: out };
}

// ===== 読み取り =====
function binarize(g, W, H) {
  const ii = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let r = 0; for (let x = 0; x < W; x++) { r += g[y * W + x]; ii[(y + 1) * (W + 1) + x + 1] = ii[y * (W + 1) + x + 1] + r; } }
  const R = Math.max(8, Math.round(Math.min(W, H) / 14)), bin = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - R), y1 = Math.min(H, y + R + 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - R), x1 = Math.min(W, x + R + 1);
      const s = ii[y1 * (W + 1) + x1] - ii[y0 * (W + 1) + x1] - ii[y1 * (W + 1) + x0] + ii[y0 * (W + 1) + x0];
      const mean = s / ((x1 - x0) * (y1 - y0));
      bin[y * W + x] = g[y * W + x] < mean - 10 ? 1 : 0;
    }
  }
  return bin;
}
function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
function hull(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop(); return lo.concat(up);
}
function area(p) { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }
function reduceTo(poly, k) {
  const p = poly.slice();
  while (p.length > k) {
    let bi = 0, ba = Infinity;
    for (let i = 0; i < p.length; i++) { const a = Math.abs(cross(p[(i - 1 + p.length) % p.length], p[i], p[(i + 1) % p.length])); if (a < ba) { ba = a; bi = i; } }
    p.splice(bi, 1);
  }
  return p;
}
function intersect(p1, p2, p3, p4) {
  const d = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((p1[0] - p3[0]) * (p3[1] - p4[1]) - (p1[1] - p3[1]) * (p3[0] - p4[0])) / d;
  return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
}
// 単位正方形 → 四角形 の射影変換 (0,0)->p0 (1,0)->p1 (1,1)->p2 (0,1)->p3
function sq2quad(p0, p1, p2, p3) {
  const dx1 = p1[0] - p2[0], dx2 = p3[0] - p2[0], dy1 = p1[1] - p2[1], dy2 = p3[1] - p2[1];
  const sx = p0[0] - p1[0] + p2[0] - p3[0], sy = p0[1] - p1[1] + p2[1] - p3[1];
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  const a = p1[0] - p0[0] + g * p1[0], b = p3[0] - p0[0] + h * p3[0], c = p0[0];
  const d = p1[1] - p0[1] + g * p1[1], e = p3[1] - p0[1] + h * p3[1], f = p0[1];
  return (u, v) => { const w = g * u + h * v + 1; return [(a * u + b * v + c) / w, (d * u + e * v + f) / w]; };
}
function findPentagons(bin, W, H) {
  const lab = new Int32Array(W * H), stack = new Int32Array(W * H), out = [];
  let id = 0;
  for (let s = 0; s < W * H; s++) {
    if (!bin[s] || lab[s]) continue;
    id++; let sp = 0, n = 0, x0 = W, x1 = 0, y0 = H, y1 = 0;
    stack[sp++] = s; lab[s] = id;
    while (sp) {
      const p = stack[--sp], x = p % W, y = (p - x) / W; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= H) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= W) continue; const q = yy * W + xx; if (bin[q] && !lab[q]) { lab[q] = id; stack[sp++] = q; } } }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (n < 250 || bw < 24 || bh < 24 || n / (bw * bh) > 0.97) continue;
    const pts = [];
    for (let y = y0; y <= y1; y++) {
      let a = -1, b = -1;
      for (let x = x0; x <= x1; x++) if (lab[y * W + x] === id) { if (a < 0) a = x; b = x; }
      if (a >= 0) { pts.push([a, y]); pts.push([b, y]); }
    }
    for (let x = x0; x <= x1; x++) {
      let a = -1, b = -1;
      for (let y = y0; y <= y1; y++) if (lab[y * W + x] === id) { if (a < 0) a = y; b = y; }
      if (a >= 0) { pts.push([x, a]); pts.push([x, b]); }
    }
    const bpts = pts.slice();
    const h = hull(pts); if (h.length < 5) continue;
    const ha = Math.abs(area(h)); if (ha < 400) continue;
    let p5 = reduceTo(h, 5);
    if (Math.abs(area(p5)) / ha < 0.95) continue;
    if (area(p5) < 0) p5.reverse(); // y下向き座標で時計回りにそろえる
    p5 = refine(p5, bpts) || p5;
    // 外周へ0.5px広げる
    const cx = p5.reduce((s, p) => s + p[0], 0) / 5, cy = p5.reduce((s, p) => s + p[1], 0) / 5;
    p5 = p5.map(p => { const dx = p[0] - cx, dy = p[1] - cy, l = Math.hypot(dx, dy) || 1; return [p[0] + dx / l * 0.7, p[1] + dy / l * 0.7]; });
    const len = p5.map((p, i) => Math.hypot(p5[(i + 1) % 5][0] - p[0], p5[(i + 1) % 5][1] - p[1]));
    const sorted = len.slice().sort((a, b) => a - b);
    if (sorted[0] / sorted[1] > 0.8) continue;
    out.push({ poly: p5, ratio: n });
  }
  return out;
}
// 各辺の境界点に直線を当てはめ、隣り合う直線の交点を頂点にする
function refine(p5, pts) {
  const lines = [];
  for (let i = 0; i < 5; i++) {
    const a = p5[i], b = p5[(i + 1) % 5], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    const nx = -dy / L, ny = dx / L, sel = [];
    for (const p of pts) {
      const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (L * L), d = Math.abs((p[0] - a[0]) * nx + (p[1] - a[1]) * ny);
      if (t > 0.12 && t < 0.88 && d < 2.5) sel.push(p);
    }
    if (sel.length < 4) return null;
    let mx = 0, my = 0; for (const p of sel) { mx += p[0]; my += p[1]; } mx /= sel.length; my /= sel.length;
    let sxx = 0, sxy = 0, syy = 0; for (const p of sel) { const u = p[0] - mx, v = p[1] - my; sxx += u * u; sxy += u * v; syy += v * v; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    lines.push([[mx, my], [mx + Math.cos(th), my + Math.sin(th)]]);
  }
  const out = [];
  for (let i = 0; i < 5; i++) { const l0 = lines[(i + 4) % 5], l1 = lines[i]; const q = intersect(l0[0], l0[1], l1[0], l1[1]); if (!q || Math.hypot(q[0] - p5[i][0], q[1] - p5[i][1]) > 8) return null; out.push(q); }
  return out;
}
function readAt(bin, W, H, map, N, L) {
  const grid = new Uint8Array(N * N), o = 0.22;
  for (const p of L.cells) {
    const x = p % N, y = (p - x) / N; let v = 0;
    for (const [dx, dy] of [[0, 0], [-o, 0], [o, 0], [0, -o], [0, o]]) {
      const [ix, iy] = map((x + 0.5 + dx) / N, (y + 0.5 + dy) / N);
      const X = Math.round(ix), Y = Math.round(iy);
      if (X >= 0 && Y >= 0 && X < W && Y < H) v += bin[Y * W + X];
    }
    grid[p] = v >= 3 ? 1 : 0;
  }
  return grid;
}
function decodeGrid(grid, L) {
  const N = L.N, cw = new Array(L.total).fill(0);
  L.cells.forEach((p, k) => { if (k < L.total * 8) { const bit = grid[p] ^ maskBit(p % N, Math.floor(p / N), L.lv); cw[k >> 3] |= bit << (7 - (k & 7)); } });
  const r = rsDecode(cw, L.ec); if (!r) return null;
  const len = r.data[0]; if (len > r.data.length - 1) return null;
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(r.data.slice(1, 1 + len))), fixed: r.fixed }; } catch (e) { return null; }
}
function decodeImage(gray, W, H) {
  const bin = binarize(gray, W, H);
  const cands = findPentagons(bin, W, H);
  for (const cd of cands) {
    for (const mirror of [false, true]) {
      const v = mirror ? cd.poly.slice().reverse() : cd.poly;
      const len = v.map((p, i) => Math.hypot(v[(i + 1) % 5][0] - p[0], v[(i + 1) % 5][1] - p[1]));
      const i = len.indexOf(Math.min(...len));
      const A = v[i], B = v[(i + 1) % 5], BR = v[(i + 2) % 5], BL = v[(i + 3) % 5], TL = v[(i + 4) % 5];
      const TR = intersect(TL, A, BR, B); if (!TR) continue;
      const map = sq2quad(TL, TR, BR, BL);
      for (const N of SIZES) for (const lv of ['H', 'Q', 'M', 'L']) {
        const L = layout(N, lv);
        const grid = readAt(bin, W, H, map, N, L);
        const r = decodeGrid(grid, L);
        if (r) return { text: r.text, fixed: r.fixed, N, lv, poly: cd.poly, mirror, corners: [TL, TR, BR, BL] };
      }
    }
  }
  return { text: null, cands: cands.map(c => c.poly) };
}
if (typeof module !== 'undefined') module.exports = { rsEncode, rsDecode, encodeSymbol, renderGray, decodeImage, symbolDark, layout, SIZES, LEVELS, sq2quad };
