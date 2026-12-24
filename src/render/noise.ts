/** Seeded 3D value noise — sampled on the sphere surface so planet textures have no seams. */

const INV_U32 = 1 / 4294967295;

function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const hx0 = Math.imul(xi, 374761393) ^ seed;
  const hx1 = Math.imul(xi + 1, 374761393) ^ seed;
  const hy0 = Math.imul(yi, 668265263);
  const hy1 = Math.imul(yi + 1, 668265263);
  const hz0 = Math.imul(zi, 1440662683);
  const hz1 = Math.imul(zi + 1, 1440662683);

  let h = hx0 ^ hy0 ^ hz0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const c000 = ((h ^ (h >>> 16)) >>> 0) * INV_U32;
  h = hx1 ^ hy0 ^ hz0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const c100 = ((h ^ (h >>> 16)) >>> 0) * INV_U32;
  h = hx0 ^ hy1 ^ hz0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const c010 = ((h ^ (h >>> 16)) >>> 0) * INV_U32;
  h = hx1 ^ hy1 ^ hz0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const c110 = ((h ^ (h >>> 16)) >>> 0) * INV_U32;
  h = hx0 ^ hy0 ^ hz1;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const c001 = ((h ^ (h >>> 16)) >>> 0) * INV_U32;
  h = hx1 ^ hy0 ^ hz1;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const c101 = ((h ^ (h >>> 16)) >>> 0) * INV_U32;
  h = hx0 ^ hy1 ^ hz1;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const c011 = ((h ^ (h >>> 16)) >>> 0) * INV_U32;
  h = hx1 ^ hy1 ^ hz1;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const c111 = ((h ^ (h >>> 16)) >>> 0) * INV_U32;

  const x00 = c000 + (c100 - c000) * u;
  const x10 = c010 + (c110 - c010) * u;
  const x01 = c001 + (c101 - c001) * u;
  const x11 = c011 + (c111 - c011) * u;
  const y0 = x00 + (x10 - x00) * v;
  const y1 = x01 + (x11 - x01) * v;
  return y0 + (y1 - y0) * w;
}

/** Fractal noise in [0, 1]. */
export function fbm(x: number, y: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x, y, z, seed + i * 1013);
    norm += amp;
    amp *= 0.5;
    x *= 2.03;
    y *= 2.03;
    z *= 2.03;
  }
  return sum / norm;
}
