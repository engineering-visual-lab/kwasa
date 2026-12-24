import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { setSitePlayable, setSiteRect } from '../world/WorldGrid';
import { netFetch } from './netFetch';
import { APRON, SURROUND, type SiteTerrain } from './SiteTerrain';
import { siteTerrainMaterial } from './SiteTerrainMaterial';

/** The land round the detailed site, out to the edge of the DEM: 90 m meshes in tiles, ground colliders only near the player. */
interface Dem { nx: number; nz: number; step: number; x0: number; z0: number; play: [number, number][]; h: string }
const TILE = 64; // mesh tile, DEM cells
const PT = 480; // physics tile, m
const PN = 16; // physics cells per tile

export class FarTerrain {
  private group = new THREE.Group();
  private bodies = new Map<string, ReturnType<PhysicsWorld['world']['createRigidBody']>>();
  private h: Int16Array;

  static async load(scene: THREE.Scene, physics: PhysicsWorld, terrain: SiteTerrain, origin: THREE.Vector3): Promise<FarTerrain> {
    return new FarTerrain(await netFetch<Dem>('dem.bin'), scene, physics, terrain, origin);
  }

  private constructor(private d: Dem, scene: THREE.Scene, private physics: PhysicsWorld, private t: SiteTerrain, private origin: THREE.Vector3) {
    const raw = Uint8Array.from(atob(d.h), (c) => c.charCodeAt(0));
    this.h = new Int16Array(raw.buffer);
    t.outer = (x, z) => this.height(x, z);
    const xs = d.play.map((p) => p[0]), zs = d.play.map((p) => p[1]);
    setSiteRect([Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]);
    setSitePlayable(d.play);
    const mat = siteTerrainMaterial(1.0); // the very same ground as the Afil Gate site (grass, soil, sand, rock + detail textures)
    for (let j = 0; j < d.nz - 1; j += TILE) {
      for (let i = 0; i < d.nx - 1; i += TILE) {
        const lod = new THREE.LOD();
        const cx = d.x0 + (i + TILE / 2) * d.step, cz = d.z0 + (j + TILE / 2) * d.step;
        lod.position.set(cx, 0, cz);
        for (const [skip, dist] of [[1, 0], [4, 7000]]) lod.addLevel(new THREE.Mesh(this.tile(i, j, skip, cx, cz), mat), dist);
        this.group.add(lod);
      }
    }
    this.group.name = 'far-terrain';
    scene.add(this.group);
  }

  private outside(x: number, z: number): number {
    return Math.hypot(Math.max(this.t.x0 - x, 0, x - this.t.x1), Math.max(this.t.z0 - z, 0, z - this.t.z1));
  }

  private dem(x: number, z: number): number {
    const d = this.d;
    const fx = THREE.MathUtils.clamp((x - d.x0) / d.step, 0, d.nx - 1.001), fz = THREE.MathUtils.clamp((z - d.z0) / d.step, 0, d.nz - 1.001);
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, i = iz * d.nx + ix, H = this.h;
    const a = H[i] + (H[i + 1] - H[i]) * tx, b = H[i + d.nx] + (H[i + d.nx + 1] - H[i + d.nx]) * tx;
    return (a + (b - a) * tz) / 10;
  }

  /** Ground height outside the detailed rectangle: its own apron first, then a 600 m blend into the DEM. */
  height(x: number, z: number): number {
    const d = this.outside(x, z);
    if (d <= APRON) return this.t.farHeight(x, z);
    return THREE.MathUtils.lerp(SURROUND, Math.max(this.dem(x, z), 1.6), THREE.MathUtils.smoothstep((d - APRON) / 600, 0, 1));
  }

  private tile(i0: number, j0: number, skip: number, cx: number, cz: number): THREE.BufferGeometry {
    const d = this.d, t = this.t;
    const ni = Math.ceil(Math.min(TILE, d.nx - 1 - i0) / skip), nj = Math.ceil(Math.min(TILE, d.nz - 1 - j0) / skip);
    const pos: number[] = [], index: number[] = [], inner: boolean[] = [];
    for (let j = 0; j <= nj; j++) {
      for (let i = 0; i <= ni; i++) {
        let x = d.x0 + Math.min(d.nx - 1, i0 + i * skip) * d.step, z = d.z0 + Math.min(d.nz - 1, j0 + j * skip) * d.step;
        const isIn = x > t.x0 && x < t.x1 && z > t.z0 && z < t.z1;
        inner.push(isIn);
        if (isIn) { // snap onto the nearest edge of the detailed rectangle: a clean seam
          const e = Math.min(x - t.x0, t.x1 - x, z - t.z0, t.z1 - z);
          if (e === x - t.x0) x = t.x0; else if (e === t.x1 - x) x = t.x1; else if (e === z - t.z0) z = t.z0; else z = t.z1;
        }
        const y = this.outside(x, z) < APRON + 60 ? t.farHeight(x, z) - 0.8 : this.height(x, z);
        pos.push(x - cx, y, z - cz);
      }
    }
    for (let j = 0; j < nj; j++) {
      for (let i = 0; i < ni; i++) {
        const a = j * (ni + 1) + i, b = a + 1, e = a + ni + 1, f = e + 1;
        if (inner[a] && inner[b] && inner[e] && inner[f]) continue;
        index.push(a, e, b, b, e, f);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aRoad', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2)); // no painted road on the ground (roads are strips, see LandLayer)
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  }

  /** Follow the floating origin and keep ground under each of these world points. */
  update(points: { x: number; z: number }[]): void {
    this.group.position.set(-this.origin.x, 0, -this.origin.z);
    const want = new Set<string>();
    for (const p of points) {
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) want.add(`${Math.floor(p.x / PT) + a},${Math.floor(p.z / PT) + b}`);
    }
    const { RAPIER: R, world } = this.physics;
    for (const [key, body] of this.bodies) if (!want.has(key)) { world.removeRigidBody(body); this.bodies.delete(key); }
    const t = this.t;
    for (const key of want) {
      if (this.bodies.has(key)) continue;
      const [i, j] = key.split(',').map(Number);
      const x0 = i * PT, z0 = j * PT;
      if (x0 >= t.x0 && x0 + PT <= t.x1 && z0 >= t.z0 && z0 + PT <= t.z1) continue; // the site has its own ground there
      const col = new Float32Array((PN + 1) * (PN + 1));
      for (let ix = 0; ix <= PN; ix++) {
        for (let iz = 0; iz <= PN; iz++) {
          const x = x0 + (ix * PT) / PN, z = z0 + (iz * PT) / PN;
          col[iz + ix * (PN + 1)] = this.outside(x, z) > 0 ? this.height(x, z) : t.heightAt(x, z) - 0.3;
        }
      }
      const body = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(x0 + PT / 2 - this.origin.x, 0, z0 + PT / 2 - this.origin.z));
      world.createCollider(R.ColliderDesc.heightfield(PN, PN, col, { x: PT, y: 1, z: PT }), body);
      this.bodies.set(key, body);
    }
  }
}
