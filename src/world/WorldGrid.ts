import { Config } from '../core/Config';

/**
 * World <-> chunk grid maths.
 * World space: x,z in [-size/2, +size/2] metres, (0,0) is the map centre, y is up.
 * North = -z, South = +z, East = +x.
 * Chunk (0,0) is the north-west corner; chunk (cx,cz) covers
 *   x in [cx*S - half, (cx+1)*S - half], z likewise.
 * 10000 / 500 = exactly 20 chunks per side. Extra `chunkMargin` rings (negative / >= 20 indices)
 * are rendered outside the playable area.
 */
const S = Config.world.chunkSize;
const HALF = Config.world.size / 2;
const M = Config.world.chunkMargin;

export const CHUNKS_PER_SIDE = Math.round(Config.world.size / S);
export const WORLD_HALF = HALF;

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function worldToChunkCoord(x: number, z: number): { cx: number; cz: number } {
  return { cx: Math.floor((x + HALF) / S), cz: Math.floor((z + HALF) / S) };
}

/** World position of the chunk's minimum corner. */
export function chunkOriginX(cx: number): number {
  return cx * S - HALF;
}
export function chunkOriginZ(cz: number): number {
  return cz * S - HALF;
}

/** Chunks inside the playable area plus the margin rings. */
export function isChunkInRange(cx: number, cz: number): boolean {
  // SEA ALL (S5-1): one big rectangle (+ the margin rings) = the old square, the south sea and the new sea round them
  const SA = Config.world.seaAll;
  if (SA.enabled && Config.world.southSea.enabled) {
    return cx >= Math.floor((SA.x0 + HALF) / S) - M && cx < Math.ceil((SA.x1 + HALF) / S) + M
      && cz >= Math.floor((SA.z0 + HALF) / S) - M && cz < Math.ceil((SA.z1 + HALF) / S) + M;
  }
  if (cx >= -M && cz >= -M && cx < CHUNKS_PER_SIDE + M && cz < CHUNKS_PER_SIDE + M) return true;
  // SOUTH SEA: the 20 km x 10 km sea below the old square (+ the margin rings)
  const SS = Config.world.southSea;
  if (!SS.enabled) return false;
  const x0 = Math.floor((SS.x0 + HALF) / S) - M, x1 = Math.ceil((SS.x1 + HALF) / S) + M;
  const z0 = Math.floor((SS.z0 + HALF) / S), z1 = Math.ceil((SS.z1 + HALF) / S) + M;
  return cx >= x0 && cx < x1 && cz >= z0 && cz < z1;
}

/**
 * The PLAYABLE area: the old 10 km square, plus (southSea) the 20 km x 10 km sea below it. Two rectangles.
 * `margin` shrinks both (m).
 */
/** AFILGATE SITE: when set, the playable area is this one rectangle [x0, x1, z0, z1] (local metres of the site). */
let SITE_RECT: [number, number, number, number] | null = null;
export function setSiteRect(r: [number, number, number, number] | null): void { SITE_RECT = r; }
/** AFILGATE SITE: when set, the playable area is this polygon (local metres of the site), inside SITE_RECT. */
let SITE_POLY: [number, number][] | null = null;
export function setSitePlayable(poly: [number, number][] | null): void { SITE_POLY = poly && poly.length >= 3 ? poly : null; }

/** Nearest point on the site polygon's edge and whether (x, z) is inside it. */
function sitePolyNearest(poly: [number, number][], x: number, z: number, out: { x: number; z: number }): { d: number; inside: boolean } {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j];
    const [bx, bz] = poly[i];
    if ((bz > z) !== (az > z) && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) inside = !inside;
    const vx = bx - ax;
    const vz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
    const px = ax + t * vx;
    const pz = az + t * vz;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) { best = d; out.x = px; out.z = pz; }
  }
  return { d: best, inside };
}
const polyTmp = { x: 0, z: 0 };

function playRects(margin: number): [number, number, number, number][] {
  if (SITE_RECT) return [[SITE_RECT[0] + margin, SITE_RECT[1] - margin, SITE_RECT[2] + margin, SITE_RECT[3] - margin]];
  const SA = Config.world.seaAll;
  if (SA.enabled && Config.world.southSea.enabled) return [[SA.x0 + margin, SA.x1 - margin, SA.z0 + margin, SA.z1 - margin]];
  const r: [number, number, number, number][] = [[-HALF + margin, HALF - margin, -HALF + margin, HALF - margin]];
  const SS = Config.world.southSea;
  if (SS.enabled) r.push([SS.x0 + margin, SS.x1 - margin, SS.z0 - 2 * margin, SS.z1 - margin]);
  return r;
}

/** True if (x, z) is inside the playable area (shrunk by `margin` m). */
export function insidePlayable(x: number, z: number, margin = 0): boolean {
  if (SITE_POLY) {
    const r = sitePolyNearest(SITE_POLY, x, z, polyTmp);
    return r.inside && r.d >= margin;
  }
  for (const [x0, x1, z0, z1] of playRects(margin)) if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return true;
  return false;
}

/** How far (m, per axis) a point is outside the playable area shrunk by `margin`: (0, 0) inside; otherwise the vector from the nearest inside point to the point. */
export function playableOvershoot(x: number, z: number, margin = 0, out: { x: number; z: number } = { x: 0, z: 0 }): { x: number; z: number } {
  let best = Infinity;
  out.x = 0;
  out.z = 0;
  if (SITE_POLY) {
    // the vector from the nearest point `margin` m inside the polygon edge to the point
    const r = sitePolyNearest(SITE_POLY, x, z, polyTmp);
    if (r.inside && r.d >= margin) return out;
    const ex = x - polyTmp.x;
    const ez = z - polyTmp.z;
    const L = Math.hypot(ex, ez) || 1;
    const sgn = r.inside ? -1 : 1; // unit vector pointing out of the polygon
    const over = r.inside ? margin - r.d : margin + r.d;
    out.x = ((sgn * ex) / L) * over;
    out.z = ((sgn * ez) / L) * over;
    return out;
  }
  for (const [x0, x1, z0, z1] of playRects(margin)) {
    const ox = x < x0 ? x - x0 : x > x1 ? x - x1 : 0;
    const oz = z < z0 ? z - z0 : z > z1 ? z - z1 : 0;
    const d = ox * ox + oz * oz;
    if (d < best) { best = d; out.x = ox; out.z = oz; }
  }
  return out;
}

/** Bounding box of the playable area. */
const seaAllOn = (): boolean => Config.world.seaAll.enabled && Config.world.southSea.enabled;
export const PLAY_BOX = {
  get x0(): number { return seaAllOn() ? Config.world.seaAll.x0 : Config.world.southSea.enabled ? Math.min(-HALF, Config.world.southSea.x0) : -HALF; },
  get x1(): number { return seaAllOn() ? Config.world.seaAll.x1 : Config.world.southSea.enabled ? Math.max(HALF, Config.world.southSea.x1) : HALF; },
  get z0(): number { return seaAllOn() ? Config.world.seaAll.z0 : -HALF; },
  get z1(): number { return seaAllOn() ? Config.world.seaAll.z1 : Config.world.southSea.enabled ? Math.max(HALF, Config.world.southSea.z1) : HALF; },
};

/** Horizontal distance from a point to the nearest edge of a chunk (0 if inside). */
export function distanceToChunk(px: number, pz: number, cx: number, cz: number): number {
  const minX = chunkOriginX(cx);
  const minZ = chunkOriginZ(cz);
  const dx = Math.max(minX - px, 0, px - (minX + S));
  const dz = Math.max(minZ - pz, 0, pz - (minZ + S));
  return Math.hypot(dx, dz);
}
