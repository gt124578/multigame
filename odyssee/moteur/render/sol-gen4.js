// Sol dans l'esprit de la 4e génération, dessiné de zéro par le programme (portage de tools/pixelforge/gen4.py, branche
// odyssee-debut) : un aplat calme, le caractère dans le bord des chemins (rampe de tons de l'herbe au sable), le détail
// posé par-dessus (traits d'herbe, galets en anneau, feuilles, mauvaises herbes, trèfle). Aucun pixel ne vient d'un jeu.
// Sans DOM : rend un tableau RGBA. Une case = 32 pixels.

export const C = 32;
const MARGE = 2;   // cases peintes autour du bloc, pour que les bords arrondis se raccordent d'un bloc au voisin
const hexa = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const P = Object.fromEntries(Object.entries({
  h: '#73d8a8', 'h-': '#69cca0', 'h=': '#5cbc96', 'h+': '#86e2b2',
  s: '#eed694', 's-': '#e4c68e', 's=': '#c9b890', sr: '#e6b494', 's+': '#f6e4ae',
  b1: '#66c2a0', b2: '#74b79a', b3: '#93b596', b4: '#b6bc94', b5: '#d6c794',
  t: '#4aa888', 't-': '#3f9a7c', 't+': '#58b692',     // le sol sous les hautes herbes
  fj: '#ffd070', f1: '#4fae8a', f2: '#5cc096', f3: '#9ae8b8', fj2: '#d9c05c', fa: '#c88a4e',
}).map(([k, v]) => [k, hexa(v)]));

/** bruit déterministe 0..1 (le même que tools/pixelforge/pixel.py) */
export function H(x, y, g = 0) {
  let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(g, 2147483647)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) & 0xffff) / 65535;
}

/** flou gaussien séparable d'une image en flottants */
function flou(src, W, Hh, sigma) {
  const r = Math.ceil(sigma * 2.6), k = new Float32Array(2 * r + 1); let s = 0;
  for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp(-i * i / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(W * Hh), out = new Float32Array(W * Hh);
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) { let v = 0; for (let i = -r; i <= r; i++) v += k[i + r] * src[y * W + Math.min(W - 1, Math.max(0, x + i))]; tmp[y * W + x] = v; }
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) { let v = 0; for (let i = -r; i <= r; i++) v += k[i + r] * tmp[Math.min(Hh - 1, Math.max(0, y + i)) * W + x]; out[y * W + x] = v; }
  return out;
}

/** distance au bord (en pixels, voisinage à 8, plafonnée), mesurée dans la région (dedans) ou autour d'elle */
function distance(m, W, Hh, dedans, portee) {
  const d = new Int16Array(W * Hh), INF = portee + 1;
  for (let i = 0; i < d.length; i++) d[i] = (m[i] === 1) === dedans ? INF : 0;
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!d[i]) continue;
    let v = d[i]; if (x) v = Math.min(v, d[i - 1] + 1); if (y) { v = Math.min(v, d[i - W] + 1); if (x) v = Math.min(v, d[i - W - 1] + 1); if (x < W - 1) v = Math.min(v, d[i - W + 1] + 1); } d[i] = v; }
  for (let y = Hh - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const i = y * W + x; if (!d[i]) continue;
    let v = d[i]; if (x < W - 1) v = Math.min(v, d[i + 1] + 1); if (y < Hh - 1) { v = Math.min(v, d[i + W] + 1); if (x) v = Math.min(v, d[i + W - 1] + 1); if (x < W - 1) v = Math.min(v, d[i + W + 1] + 1); } d[i] = Math.min(v, INF); }
  return d;
}

/**
 * Peint le sol d'un bloc. `sorte(x, y)` : pour une case du monde, la part de chemin (0 à 1 : 1 = sable, 0,5 = case de
 * raccord) et `haute` (hautes herbes). `x0, y0` : coin du bloc, `n` : son côté en cases, `retrait` : pixels ôtés au bord du chemin. Rend { data, cote } (RGBA).
 */
export function peindreSol(sorte, x0, y0, n, retrait = 0) {
  const N = n + 2 * MARGE, W = N * C, Hh = W, X0 = x0 - MARGE, Y0 = y0 - MARGE;
  const part = new Float32Array(N * N), hc = new Uint8Array(N * N);
  for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) { const s = sorte(X0 + cx, Y0 + cy) || {}; part[cy * N + cx] = s.chemin || 0; hc[cy * N + cx] = s.haute ? 1 : 0; }
  const src = new Float32Array(W * Hh), hautes = new Uint8Array(W * Hh);
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) { const c = (y >> 5) * N + (x >> 5); src[y * W + x] = part[c]; hautes[y * W + x] = hc[c]; }
  // la carte compte ses cases de raccord (mi-herbe, mi-sable) comme du chemin : on retire donc `retrait` pixels au bord
  if (retrait > 0) { const m = new Uint8Array(W * Hh); for (let i = 0; i < m.length; i++) m[i] = src[i] > 0.5 ? 1 : 0;
    const d = distance(m, W, Hh, true, retrait + 1); for (let i = 0; i < m.length; i++) src[i] = d[i] > retrait ? 1 : 0; }
  // région du chemin : masque flouté puis seuillé (coins arrondis), seuil qui ondule lentement
  const f = flou(src, W, Hh, 6.2), sable = new Uint8Array(W * Hh);
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
    const gx = X0 * C + x, gy = Y0 * C + y;
    const vague = Math.sin(gx / 13 + 1.3 * Math.sin(gy / 17 + 1)) * Math.cos(gy / 11 + 2.1 + 0.7 * Math.sin(gx / 19));
    sable[y * W + x] = f[y * W + x] > 0.5 + vague * 0.048 && !hautes[y * W + x] ? 1 : 0;
  }
  const a = new Uint8ClampedArray(W * Hh * 4);
  const px = (x, y, c) => { if (x < 0 || y < 0 || x >= W || y >= Hh) return; const i = (y * W + x) * 4, k = P[c]; a[i] = k[0]; a[i + 1] = k[1]; a[i + 2] = k[2]; a[i + 3] = 255; };
  const est = (x, y, c) => { const i = (y * W + x) * 4, k = P[c]; return a[i] === k[0] && a[i + 1] === k[1] && a[i + 2] === k[2]; };
  for (let i = 0; i < W * Hh; i++) { const k = hautes[i] ? P.t : P.h; a[i * 4] = k[0]; a[i * 4 + 1] = k[1]; a[i * 4 + 2] = k[2]; a[i * 4 + 3] = 255; }

  // herbe : de rares traits couchés (trois par case, jamais alignés) ; sous les hautes herbes, un sol plus sombre
  for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) {
    const gx = X0 + cx, gy = Y0 + cy;
    for (let k = 0; k < 3; k++) {
      const x = cx * C + ((H(gx, gy, 10 + k) * (C - 6)) | 0) + 1, y = cy * C + ((H(gx, gy, 20 + k) * (C - 3)) | 0) + 1, l = 3 + ((H(gx, gy, 30 + k) * 3) | 0);
      for (let i = 0; i < l; i++) { const xx = Math.min(W - 1, x + i); if (sable[y * W + xx]) continue; px(xx, y, hautes[y * W + xx] ? 't-' : 'h-'); }
      if (H(gx, gy, 40 + k) < 0.35 && y > 0 && !sable[y * W + x]) px(x + 1, y - 1, hautes[y * W + x] ? 't+' : 'h+');
    }
  }
  const dt = distance(hautes, W, Hh, true, 3), dht = distance(hautes, W, Hh, false, 2);
  for (let i = 0; i < W * Hh; i++) { const x = i % W, y = (i / W) | 0; if (hautes[i] && dt[i] <= 2) px(x, y, 't-'); else if (!hautes[i] && !sable[i] && dht[i] === 1) px(x, y, 'h='); }

  // sable : aplat, grains carrés, et le bord qui fait tout
  const ds = distance(sable, W, Hh, true, 6), dh = distance(sable, W, Hh, false, 3);
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!sable[i]) continue;
    const g = H((X0 * C + x) >> 1, (Y0 * C + y) >> 1, 50);
    px(x, y, ds[i] > 5 && g < 0.045 ? 's-' : ds[i] > 5 && g > 0.992 ? 'sr' : ds[i] > 6 && g > 0.5 && g < 0.512 ? 's+' : 's'); }
  // le bord : l'herbe fonce sur trois pixels, puis quatre tons de plus en plus chauds côté sable ; la rampe s'élargit
  // d'un pixel sous un bord nord ou ouest (l'ombre de l'herbe, qui surplombe)
  const RAMPE = [null, 'b3', 'b4', 'b5', 's='];
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) { const i = y * W + x;
    if (!sable[i]) { if (!hautes[i]) { if (dh[i] === 3) px(x, y, 'h-'); else if (dh[i] === 2) px(x, y, 'b1'); else if (dh[i] === 1) px(x, y, 'b2'); } continue; }
    const haut = (y >= 3 && !sable[i - 3 * W]) || (x >= 3 && !sable[i - 3]) ? 1 : 0, k = ds[i] - haut;
    if (k <= 0) px(x, y, 'b3'); else if (k <= 4) px(x, y, RAMPE[k]); else if (k === 5 && ((X0 * C + x + Y0 * C + y) & 1) === 0) px(x, y, 's-'); }
  // galets en anneau : deux ou trois par case de sable, loin du bord
  for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) {
    const gx = X0 + cx, gy = Y0 + cy; if (part[cy * N + cx] < 1) continue;
    for (let k = 0; k < 2 + (H(gx, gy, 60) < 0.3 ? 1 : 0); k++) {
      const x = cx * C + 5 + ((H(gx, gy, 61 + k) * (C - 12)) | 0), y = cy * C + 5 + ((H(gx, gy, 71 + k) * (C - 11)) | 0);
      if (ds[y * W + x] < 7 || ds[Math.min(Hh - 1, y + 3) * W + Math.min(W - 1, x + 4)] < 7) continue;
      const grand = H(gx, gy, 81 + k) < 0.5;
      const anneau = grand ? [[1, 0], [2, 0], [3, 0], [0, 1], [4, 1], [0, 2], [4, 2], [1, 3], [2, 3], [3, 3]] : [[1, 0], [2, 0], [0, 1], [3, 1], [1, 2], [2, 2]];
      for (const [dx, dy] of anneau) px(x + dx, y + dy, dy || dx > 2 ? 's=' : 's-');
      for (const [dx, dy] of grand ? [[1, 1], [2, 1]] : [[1, 1]]) px(x + dx, y + dy, 's+');
    }
  }

  // la pelouse vit : feuilles tombées, mauvaises herbes, trèfle — davantage près des hautes herbes ; rien sur le sable
  const libre = (x, y, w, h) => { if (x < 0 || y < 0 || x + w >= W || y + h >= Hh) return false; let n = 0;
    for (let j = y; j <= y + h; j++) for (let i = x; i <= x + w; i++) { if (sable[j * W + i] || hautes[j * W + i]) return false; if (est(i, j, 'h')) n++; }
    return n > 0.8 * (w + 1) * (h + 1); };
  const feuille = (x, y, k) => {
    const [fc, nc] = [['f1', 'f3'], ['f2', 'f3'], ['f1', 'f2'], ['fj2', 'fj'], ['f2', 'f3'], ['fa', 'fj2']][k % 6];
    const pts = k % 2 ? [[1, 0], [2, 0], [3, 0], [0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [1, 2], [2, 2], [3, 2]] : [[0, 1], [1, 0], [1, 1], [1, 2], [2, 0], [2, 1], [2, 2], [2, 3], [3, 1], [3, 2], [3, 3], [4, 2]];
    for (const [dx, dy] of pts) px(x + dx, y + dy, fc);
    for (const [dx, dy] of k % 2 ? [[1, 1], [2, 1], [3, 1]] : [[1, 1], [2, 2], [3, 2]]) px(x + dx, y + dy, nc);
    px(x + 2, y + (k % 2 ? 3 : 4), 'h-');
  };
  const mauvaise = (x, y, k) => {
    for (const [dx, dy] of [[0, 2], [1, 1], [1, 2], [2, 2], [2, 3], [3, 3], [6, 2], [5, 1], [5, 2], [4, 2], [4, 3], [3, 0], [3, 1], [3, 2], [2, 4], [4, 4], [1, 4], [5, 4], [0, 5], [6, 5]]) px(x + dx, y + dy, 'f1');
    for (const [dx, dy] of [[1, 1], [5, 1], [3, 0], [0, 2], [6, 2]]) px(x + dx, y + dy, 'f2');
    px(x + 3, y + 5, 'h=');
    if (k % 2) { px(x + 3, y + 2, 'fj'); px(x + 3, y + 3, 'fj2'); }
  };
  const trefle = (x, y) => { for (const [ox, oy] of [[0, 0], [5, 2], [1, 5]]) { for (const [dx, dy] of [[0, 1], [1, 0], [2, 1], [1, 2]]) px(x + ox + dx, y + oy + dy, 'f1'); px(x + ox + 1, y + oy + 1, 'f3'); } };
  for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) {
    if (part[cy * N + cx] >= 1 || hc[cy * N + cx]) continue;
    const gx = X0 + cx, gy = Y0 + cy;
    let lisiere = false; for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) if (hc[Math.min(N - 1, Math.max(0, cy + b)) * N + Math.min(N - 1, Math.max(0, cx + d))]) lisiere = true;
    for (let k = 0; k < 3; k++) {
      const r = H(gx, gy, 300 + k), x = cx * C + 2 + ((H(gx, gy, 310 + k) * (C - 12)) | 0), y = cy * C + 3 + ((H(gx, gy, 320 + k) * (C - 10)) | 0), g = (H(gx, gy, 330 + k) * 97) | 0;
      if (r < (lisiere ? 0.3 : 0.13)) { if (libre(x, y, 5, 5)) feuille(x, y, g); }
      else if (r < 0.3) { if (libre(x, y, 7, 6)) mauvaise(x, y, g); }
      else if (r < 0.36) { if (libre(x, y, 8, 8)) trefle(x, y); }
    }
  }

  // on ne garde que le bloc (la marge n'a servi qu'aux raccords)
  const cote = n * C, data = new Uint8Array(cote * cote * 4), o = MARGE * C;
  for (let y = 0; y < cote; y++) data.set(a.subarray(((y + o) * W + o) * 4, ((y + o) * W + o + cote) * 4), y * cote * 4);
  return { data, cote };
}
