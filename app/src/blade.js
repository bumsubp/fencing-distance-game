// Constant-length blade arc between guard G and tip T (world frame, y-up, cm).

/** Arc angle theta (radians) with 2*sin(theta/2)/theta = chord/len; 0 if effectively straight. */
export function bendTheta(chord, len) {
  const r = Math.min(chord / len, 1);
  if (r > 0.9995) return 0;
  let lo = 1e-4, hi = Math.PI * 1.6;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if ((2 * Math.sin(m / 2)) / m > r) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

/** n+1 points along a circular arc of length `len` from G to T, bowing toward +y. */
export function bladePoints(G, T, len, n = 12) {
  const c = Math.hypot(T[0] - G[0], T[1] - G[1]);
  const th = bendTheta(c, len);
  const pts = [];
  if (th === 0) {
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      pts.push([G[0] + (T[0] - G[0]) * u, G[1] + (T[1] - G[1]) * u]);
    }
    return pts;
  }
  const R = len / th;
  const h = R * (1 - Math.cos(th / 2));
  const mx = (G[0] + T[0]) / 2, my = (G[1] + T[1]) / 2;
  const ux = (T[0] - G[0]) / c, uy = (T[1] - G[1]) / c;
  let nx = -uy, ny = ux;
  if (ny < 0) { nx = -nx; ny = -ny; }
  const cx = mx - nx * (R - h), cy = my - ny * (R - h);
  const a0 = Math.atan2(G[1] - cy, G[0] - cx);
  const a1 = Math.atan2(T[1] - cy, T[0] - cx);
  let da = a1 - a0;
  while (da > Math.PI) da -= 2 * Math.PI;
  while (da < -Math.PI) da += 2 * Math.PI;
  for (let i = 0; i <= n; i++) {
    const a = a0 + (da * i) / n;
    pts.push([cx + Math.cos(a) * R, cy + Math.sin(a) * R]);
  }
  return pts;
}
