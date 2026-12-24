import { siteFetch } from './siteFetch';
import type { TerrainSample } from '../terrain/Lakes';

/** terrain.json, written by tools/build_terrain.py. Local frame: x = image right (east), z = image down (south), metres, origin = image centre. */
export interface SiteMeta {
  nx: number;
  nz: number;
  step: number;
  x0: number;
  z0: number;
  sizeX: number;
  sizeZ: number;
  /** River water surface (m above EGM2008 / COP DEM datum). */
  water: number;
  maxDepth: number;
  georef: { scale: number; rotRad: number; P1: [number, number]; G1: [number, number]; imgW: number; imgH: number; epsg: number };
  /** height.bin layout: 'int16cm' = Int16 centimetres, otherwise Float32 metres. */
  heightFormat?: string;
  /** Playable area: the non-white part of the river image (local x, z polygon). */
  play?: [number, number][];
}

/** Flat land height (m) far outside the image, and how far out (m) the DEM edge fades into it. */
export const SURROUND = 5.5;
export const APRON = 260;
/** Surface current of the Bhairab here (m/s, local x / z): south-east, towards Khulna. */
export const RIVER_FLOW = { x: 0.77 * 0.8, z: 0.63 * 0.8 };

/** A rectangle of still water (model frame: +X = (cos yaw, -sin yaw), +Z = (sin yaw, cos yaw)). */
/** A footprint: a circle (r) or a rectangle w x d turned by yaw. */
export interface Hole { x: number; z: number; yaw?: number; w?: number; d?: number; r?: number }

export interface Pool { x: number; z: number; yaw: number; w: number; d: number; level: number; floor?: number; /** Round pool (radius, m): w / d are ignored. */ r?: number }

export interface SiteData {
  meta: SiteMeta;
  heights: Float32Array;
  river: Uint8Array;
}

export async function loadSiteData(base: string): Promise<SiteData> {
  const [meta, h, r] = await Promise.all([
    siteFetch('terrain.json').then((x) => x.json() as Promise<SiteMeta>),
    siteFetch('height.bin').then((x) => x.arrayBuffer()),
    siteFetch('river.bin').then((x) => x.arrayBuffer()),
  ]);
  let heights: Float32Array;
  if (meta.heightFormat === 'int16cm') {
    const cm = new Int16Array(h);
    heights = new Float32Array(cm.length);
    for (let i = 0; i < cm.length; i++) heights[i] = cm[i] / 100;
  } else heights = new Float32Array(h);
  // a missing / wrong data file (e.g. an HTML page served instead) would give a ground of NaN: say so instead
  if (heights.length !== meta.nx * meta.nz || r.byteLength < meta.nx * meta.nz)
    throw new Error(`site data incomplete (height.bin ${heights.length}, river.bin ${r.byteLength}, expected ${meta.nx * meta.nz}): get the data files again`);
  return { meta, heights, river: new Uint8Array(r) };
}

/**
 * The real ground of the site: COP90 DEM (bicubic, clipped to the satellite image) with the Bhairab channel carved in.
 * Gives the game's player / vehicle / camera code the same API as the procedural TerrainGenerator (heightAt, sample, makeSample, roads.surfaceAt).
 */
export class SiteTerrain {
  readonly meta: SiteMeta;
  readonly heights: Float32Array;
  /** Heights for the ground collider: the same as `heights` except under dug holes. */
  collHeights: Float32Array;
  /** Footprints of buried structures (dig()): the ground there is cut away and lowered. */
  readonly holes: Hole[] = [];
  readonly river: Uint8Array;
  readonly water: number;
  /** Minimal road API used by Vehicle (tyre grip per surface): all natural ground for now. */
  readonly roads = { surfaceAt: (_x: number, _z: number): number => 0 };
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;

  constructor(d: SiteData) {
    this.meta = d.meta;
    this.heights = d.heights;
    this.collHeights = d.heights;
    this.river = d.river;
    this.water = d.meta.water;
    this.x0 = d.meta.x0;
    this.x1 = d.meta.x0 + (d.meta.nx - 1) * d.meta.step;
    this.z0 = d.meta.z0;
    this.z1 = d.meta.z0 + (d.meta.nz - 1) * d.meta.step;
  }

  /**
   * Ground height for physics and placing things: inside a dug hole (a buried tank, channel, pit) the dug level, elsewhere the
   * ground surface. The drawn ground uses surfaceAt() and is cut away over the holes by the terrain shader.
   */
  /** Ground beyond this rectangle (FarTerrain, the rest of the DEM). */
  outer?: (x: number, z: number) => number;
  private beyond(x: number, z: number): boolean { return x < this.x0 || x > this.x1 || z < this.z0 || z > this.z1; }

  heightAt(x: number, z: number): number {
    if (this.outer && this.beyond(x, z)) return this.outer(x, z);
    if (this.holes.length && this.inHole(x, z)) return this.interp(this.collHeights, x, z);
    return this.interp(this.heights, x, z);
  }

  /** The drawn ground surface (no holes). */
  surfaceAt(x: number, z: number): number {
    if (this.outer && this.beyond(x, z)) return this.outer(x, z);
    return this.interp(this.heights, x, z);
  }

  /**
   * The drawn ground for the terrain mesh: inside a hole (cut away by the shader) the height just outside its edge, so the
   * 2 m triangles that cross the edge stay level up to the cut instead of sloping down into the pit (saw teeth of dirt along
   * the IPR sheet pile, tank walls standing out of the ground).
   */
  visualAt(x: number, z: number): number {
    for (const f of this.holes) {
      const dx = x - f.x;
      const dz = z - f.z;
      // the band 2.5 m round the hole is levelled too: there the 2 m grid still mixes in the cut-down heights
      if (f.r !== undefined) {
        const d = Math.hypot(dx, dz);
        if (d > f.r + 2.5) continue;
        const k = (f.r + 3) / Math.max(d, 1e-3);
        return this.interp(this.heights, f.x + dx * k, f.z + dz * k);
      }
      const c = Math.cos(f.yaw ?? 0);
      const s = Math.sin(f.yaw ?? 0);
      let u = dx * c - dz * s;
      let v = dx * s + dz * c;
      const hu = (f.w ?? 0) / 2;
      const hv = (f.d ?? 0) / 2;
      if (Math.abs(u) > hu + 2.5 || Math.abs(v) > hv + 2.5) continue;
      // out through the nearest side, past the band
      if (hu - Math.abs(u) < hv - Math.abs(v)) u = Math.sign(u || 1) * Math.max(Math.abs(u), hu + 3);
      else v = Math.sign(v || 1) * Math.max(Math.abs(v), hv + 3);
      return this.interp(this.heights, f.x + u * c + v * s, f.z - u * s + v * c);
    }
    return this.interp(this.heights, x, z);
  }

  inHole(x: number, z: number): boolean {
    for (const f of this.holes) {
      const dx = x - f.x;
      const dz = z - f.z;
      if (f.r !== undefined) {
        if (dx * dx + dz * dz <= f.r * f.r) return true;
      } else {
        const c = Math.cos(f.yaw ?? 0);
        const s = Math.sin(f.yaw ?? 0);
        if (Math.abs(dx * c - dz * s) <= (f.w ?? 0) / 2 && Math.abs(dx * s + dz * c) <= (f.d ?? 0) / 2) return true;
      }
    }
    return false;
  }

  private interp(H: Float32Array, x: number, z: number): number {
    const m = this.meta;
    let fx = (x - m.x0) / m.step;
    let fz = (z - m.z0) / m.step;
    fx = Math.max(0, Math.min(m.nx - 1.0001, fx));
    fz = Math.max(0, Math.min(m.nz - 1.0001, fz));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const i = iz * m.nx + ix;
    const a = H[i] + (H[i + 1] - H[i]) * tx;
    const b = H[i + m.nx] + (H[i + m.nx + 1] - H[i + m.nx]) * tx;
    return a + (b - a) * tz;
  }

  /** Height of the land round the site (outside the image): the edge of the DEM fades into flat land at SURROUND over APRON metres. */
  farHeight(x: number, z: number): number {
    const cx = Math.max(this.x0, Math.min(this.x1, x));
    const cz = Math.max(this.z0, Math.min(this.z1, z));
    const d = Math.hypot(x - cx, z - cz);
    const h0 = this.heightAt(cx, cz);
    if (d <= 0) return h0;
    let t = Math.min(1, d / APRON);
    t = t * t * (3 - 2 * t);
    return h0 + (SURROUND - h0) * t;
  }

  /** River mask (0..1, bilinear). */
  riverAt(x: number, z: number): number {
    if (this.outer && this.beyond(x, z)) return 0;
    const m = this.meta;
    const fx = Math.max(0, Math.min(m.nx - 1.0001, (x - m.x0) / m.step));
    const fz = Math.max(0, Math.min(m.nz - 1.0001, (z - m.z0) / m.step));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const R = this.river;
    const i = iz * m.nx + ix;
    const tx = fx - ix;
    const tz = fz - iz;
    const a = R[i] + (R[i + 1] - R[i]) * tx;
    const b = R[i + m.nx] + (R[i + m.nx + 1] - R[i + m.nx]) * tx;
    return (a + (b - a) * tz) / 255;
  }

  makeSample(): TerrainSample {
    return { h: 0, water: NaN, fx: 0, fz: 0 };
  }

  /** Still water bodies above the river level (the IPR, the open tanks): a rotated rectangle and its water level. */
  readonly pools: Pool[] = [];
  /** Dug, covered structures below the river level (the clear water reservoir and its pump room): never river water. */
  readonly dry: { x: number; z: number; yaw: number; w: number; d: number }[] = [];

  isDry(x: number, z: number): boolean {
    for (const p of this.dry) {
      const dx = x - p.x;
      const dz = z - p.z;
      const c = Math.cos(p.yaw);
      const s = Math.sin(p.yaw);
      if (Math.abs(dx * c - dz * s) <= p.w / 2 && Math.abs(dx * s + dz * c) <= p.d / 2) return true;
    }
    return false;
  }

  poolAt(x: number, z: number): Pool | null {
    for (const p of this.pools) {
      const dx = x - p.x;
      const dz = z - p.z;
      if (p.r !== undefined) {
        if (dx * dx + dz * dz <= p.r * p.r) return p;
        continue;
      }
      const u = dx * Math.cos(p.yaw) - dz * Math.sin(p.yaw);
      const v = dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw);
      if (Math.abs(u) <= p.w / 2 && Math.abs(v) <= p.d / 2) return p;
    }
    return null;
  }

  sample(x: number, z: number, out: TerrainSample): void {
    out.h = this.heightAt(x, z);
    const pool = this.pools.length ? this.poolAt(x, z) : null;
    if (pool && out.h < pool.level) {
      out.water = pool.level;
      out.fx = 0;
      out.fz = 0;
      return;
    }
    const wet = out.h < this.water && !(this.dry.length && this.isDry(x, z));
    out.water = wet ? this.water : NaN;
    out.fx = wet ? RIVER_FLOW.x : 0;
    out.fz = wet ? RIVER_FLOW.z : 0;
  }

  sampleGround(x: number, z: number, out: TerrainSample): void {
    this.sample(x, z, out);
  }

  sampleNatural(x: number, z: number, out: TerrainSample): void {
    this.sample(x, z, out);
  }

  /**
   * Reshape the ground for a site: flat pad (level `pad`) inside `poly`, fading back to the DEM over `blend` m outside it,
   * and optional basins (rectangles dug `depth` m below `top` with side slopes 1:`slope`). The grid is changed in place, so the mesh and the collider follow.
   */
  shapeSite(poly: [number, number][], pad: number, blend: number, basins: { x: number; z: number; yaw: number; w: number; d: number; top: number; depth: number; slope: number; profile?: [number, number][] }[]): void {
    const m = this.meta;
    const H = this.heights;
    for (let iz = 0; iz < m.nz; iz++) {
      const z = m.z0 + iz * m.step;
      for (let ix = 0; ix < m.nx; ix++) {
        const x = m.x0 + ix * m.step;
        const d = polyDistance(poly, x, z);
        if (d > blend) continue;
        const i = iz * m.nx + ix;
        if (d <= 0) H[i] = pad;
        else {
          let t = d / blend;
          t = t * t * (3 - 2 * t);
          H[i] = pad + (H[i] - pad) * t;
        }
        for (const b of basins) {
          const dx = x - b.x;
          const dz = z - b.z;
          const u = Math.abs(dx * Math.cos(b.yaw) - dz * Math.sin(b.yaw));
          const v = Math.abs(dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw));
          const inset = Math.min(b.w / 2 - u, b.d / 2 - v);
          if (inset < 0) continue;
          H[i] = Math.min(H[i], b.profile ? profileAt(b.profile, inset) : b.top - Math.min(b.depth, inset / b.slope));
        }
      }
    }
  }

  /**
   * Raise (or cut) the ground along roads to the road level: the strip plus 1 m shoulders at `levelAt(x, z)`,
   * side slopes 1:2 down (embankment) or up (cut) to the natural ground.
   */
  shapeRoads(roads: { pts: [number, number][]; width: number; flats?: [number, number, number][] }[], levelAt: (x: number, z: number) => number): void {
    const m = this.meta;
    const H = this.heights;
    const SLOPE = 2;
    for (const r of roads) {
      const hw0 = r.width / 2 + 1;
      const flats = r.flats ?? [];
      const wide = Math.max(hw0, ...flats.map((f) => f[2]));
      let cum = 0;
      for (let k = 1; k < r.pts.length; k++) {
        const [ax, az] = r.pts[k - 1];
        const [bx, bz] = r.pts[k];
        const segLen = Math.hypot(bx - ax, bz - az);
        const s0 = cum;
        cum += segLen;
        const R = wide + 12;
        const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - R - m.x0) / m.step));
        const i1 = Math.min(m.nx - 1, Math.ceil((Math.max(ax, bx) + R - m.x0) / m.step));
        const j0 = Math.max(0, Math.floor((Math.min(az, bz) - R - m.z0) / m.step));
        const j1 = Math.min(m.nz - 1, Math.ceil((Math.max(az, bz) + R - m.z0) / m.step));
        const vx = bx - ax;
        const vz = bz - az;
        const L2 = vx * vx + vz * vz || 1;
        for (let j = j0; j <= j1; j++) {
          const z = m.z0 + j * m.step;
          for (let i = i0; i <= i1; i++) {
            const x = m.x0 + i * m.step;
            const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2));
            const px = ax + t * vx;
            const pz = az + t * vz;
            const d = Math.hypot(x - px, z - pz);
            if (d > R) continue;
            // the roadside strip in front of shops is levelled to the road too
            const sAlong = s0 + t * segLen;
            let hw = hw0;
            for (const f of flats) if (sAlong >= f[0] - 3 && sAlong <= f[1] + 3) hw = Math.max(hw, f[2]);
            const idx = j * m.nx + i;
            if (this.river[idx] > 127) continue; // the river bed stays
            const lv = levelAt(px, pz);
            const reach = Math.max(0, d - hw) / SLOPE; // how far the side slope can be from the road level here
            H[idx] = d <= hw ? lv : Math.max(lv - reach, Math.min(lv + reach, H[idx]));
          }
        }
      }
    }
  }

  /**
   * Lower the ground to `level` inside a footprint (a rotated rectangle, or a circle when `r` is given), anywhere in the grid.
   * Used under buried structures (tanks, channels, pits) so the ground does not fill them.
   */
  dig(f: Hole, level: number, coll?: Hole): void {
    this.holes.push(f);
    this.digs.push(level);
    this.collFoot.push(coll ?? f);
    this.rebuildCollision();
  }

  private digs: number[] = [];
  /**
   * Footprint lowered in the ground COLLIDER for each hole: the hole itself, or a larger one for a small buried box (a valve
   * chamber) so that no 2 m triangle of the collider crosses its inside (the drawn ground is still cut only over the box).
   */
  private collFoot: Hole[] = [];

  /**
   * collHeights = the ground with every hole dug in. Re-made from `heights` each time, so the ground shaping done after a dig (the
   * intake / WTP pads, roads) is in the collider too (it was not: the intake yard collider stayed 2 .. 7 m under the pad).
   */
  rebuildCollision(): void {
    const m = this.meta;
    if (!this.holes.length) return;
    this.collHeights = new Float32Array(this.heights);
    const H = this.collHeights;
    this.collFoot.forEach((f, k) => {
      const level = this.digs[k];
      const R = f.r ?? Math.hypot(f.w ?? 0, f.d ?? 0) / 2;
      const c = Math.cos(f.yaw ?? 0);
      const s = Math.sin(f.yaw ?? 0);
      const i0 = Math.max(0, Math.floor((f.x - R - m.x0) / m.step));
      const i1 = Math.min(m.nx - 1, Math.ceil((f.x + R - m.x0) / m.step));
      const j0 = Math.max(0, Math.floor((f.z - R - m.z0) / m.step));
      const j1 = Math.min(m.nz - 1, Math.ceil((f.z + R - m.z0) / m.step));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const dx = m.x0 + i * m.step - f.x;
          const dz = m.z0 + j * m.step - f.z;
          let inside: boolean;
          if (f.r !== undefined) inside = dx * dx + dz * dz <= f.r * f.r;
          else inside = Math.abs(dx * c - dz * s) <= (f.w ?? 0) / 2 && Math.abs(dx * s + dz * c) <= (f.d ?? 0) / 2;
          if (inside) H[j * m.nx + i] = Math.min(H[j * m.nx + i], level);
        }
      }
    });
  }


  inside(x: number, z: number, margin = 0): boolean {
    return x >= this.x0 + margin && x <= this.x1 - margin && z >= this.z0 + margin && z <= this.z1 - margin;
  }

  // ---- real-world coordinates (UTM zone 45N, WGS84) <-> local game metres ----
  /** Local (x, z) -> UTM easting / northing. */
  localToUtm(x: number, z: number): { E: number; N: number } {
    const g = this.meta.georef;
    const px = x / g.scale + g.imgW / 2;
    const py = z / g.scale + g.imgH / 2;
    const ux = px - g.P1[0];
    const uy = -(py - g.P1[1]);
    const c = Math.cos(g.rotRad);
    const s = Math.sin(g.rotRad);
    return { E: g.G1[0] + g.scale * (c * ux - s * uy), N: g.G1[1] + g.scale * (s * ux + c * uy) };
  }

  /** UTM easting / northing -> local (x, z). Use this to place the WTP structures from the drawing coordinates. */
  utmToLocal(E: number, N: number): { x: number; z: number } {
    const g = this.meta.georef;
    const dx = (E - g.G1[0]) / g.scale;
    const dy = (N - g.G1[1]) / g.scale;
    const c = Math.cos(-g.rotRad);
    const s = Math.sin(-g.rotRad);
    const ux = c * dx - s * dy;
    const uy = s * dx + c * dy;
    const px = g.P1[0] + ux;
    const py = g.P1[1] - uy;
    return { x: (px - g.imgW / 2) * g.scale, z: (py - g.imgH / 2) * g.scale };
  }
}

/** Piecewise-linear section: [inset from the edge (m), level (m)] pairs, held flat past the last one. */
function profileAt(prof: [number, number][], inset: number): number {
  if (inset <= prof[0][0]) return prof[0][1];
  for (let i = 1; i < prof.length; i++) {
    const [a, la] = prof[i - 1];
    const [b, lb] = prof[i];
    if (inset <= b) return la + ((lb - la) * (inset - a)) / (b - a || 1);
  }
  return prof[prof.length - 1][1];
}

/** Signed distance (m) from a point to a polygon: negative inside. */
export function polyDistance(poly: [number, number][], x: number, z: number): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j];
    const [bx, bz] = poly[i];
    if ((bz > z) !== (az > z) && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) inside = !inside;
    const vx = bx - ax;
    const vz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
    best = Math.min(best, Math.hypot(x - ax - t * vx, z - az - t * vz));
  }
  return inside ? -best : best;
}
