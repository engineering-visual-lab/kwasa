import * as THREE from 'three';
import { netFetch } from './netFetch';
import type { SiteTerrain } from './SiteTerrain';
import { roadTexture } from './SiteRoads';

/** Roads and water bodies of the landbase, laid on the ground outside the detailed site (which has its own). */
interface Land { roads: [number, number, number[]][]; water: number[][][] }
interface Buf { pos: number[]; uv: number[]; index: number[] }
const TILE = 1000;
const NEAR = 3500; // m, how far they are drawn in 3D

export class LandLayer {
  private roads = new THREE.Group();
  private water = new THREE.Group();
  /** The 2D map draws the roads flat and light; in 3D they get the site's road look (asphalt, edge lines, centre dashes). */
  private flatMat = new THREE.MeshBasicMaterial({ color: 0x77787a, side: THREE.DoubleSide });
  private mats3d: Record<string, THREE.Material> = {};
  private flat = false;
  private meshes: { mesh: THREE.Mesh; kind: string }[] = [];

  static async load(scene: THREE.Scene, terrain: SiteTerrain, origin: THREE.Vector3): Promise<LandLayer> {
    return new LandLayer(await netFetch<Land>('land.bin'), scene, terrain, origin);
  }

  private constructor(land: Land, scene: THREE.Scene, t: SiteTerrain, private origin: THREE.Vector3) {
    const inSite = (x: number, z: number) => x > t.x0 && x < t.x1 && z > t.z0 && z < t.z1;
    const tiles = new Map<string, Buf>();
    const buf = (kind: string, x: number, z: number): Buf => {
      const key = `${kind},${Math.floor(x / TILE)},${Math.floor(z / TILE)}`;
      let b = tiles.get(key);
      if (!b) tiles.set(key, (b = { pos: [], uv: [], index: [] }));
      return b;
    };
    for (const [w, rail, p] of land.roads) {
      let along = 0;
      for (let i = 2; i < p.length; i += 2) {
        const ax = p[i - 2], az = p[i - 1], dx = p[i] - ax, dz = p[i + 1] - az;
        const len = Math.hypot(dx, dz);
        const before = along;
        along += len;
        if (len < 0.5 || inSite(ax + dx / 2, az + dz / 2)) continue;
        // wide roads: paved with centre dashes; narrower: paved lane with edge lines; lanes: brick / earth
        const b = buf(rail ? 'rail' : w >= 7 ? 'n7' : w >= 4 ? 'link' : 'bazar', ax, az);
        const n = Math.ceil(len / 40); // short pieces follow the ground
        const nx = (-dz / len) * (w / 2), nz = (dx / len) * (w / 2);
        const first = b.pos.length / 3;
        for (let k = 0; k <= n; k++) {
          const x = ax + (dx * k) / n, z = az + (dz * k) / n, y = t.heightAt(x, z) + 0.4;
          b.pos.push(x + nx, y, z + nz, x - nx, y, z - nz);
          const v = (before + (len * k) / n) / 12; // one texture repeat = 12 m
          b.uv.push(0, v, 1, v);
          if (k < n) { const v = first + k * 2; b.index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3); }
        }
      }
    }
    for (const rings of land.water) {
      const pts = rings.map((r) => Array.from({ length: r.length / 2 }, (_, i) => new THREE.Vector2(r[i * 2], r[i * 2 + 1])));
      if (pts[0].length < 3 || inSite(pts[0][0].x, pts[0][0].y)) continue;
      const faces = THREE.ShapeUtils.triangulateShape(pts[0], pts.slice(1));
      const heights = pts[0].map((v) => t.heightAt(v.x, v.y)).sort((a, b) => a - b);
      const y = heights[heights.length >> 1] + 0.3; // water lies flat
      const b = buf('water', pts[0][0].x, pts[0][0].y);
      const first = b.pos.length / 3;
      for (const v of pts.flat()) b.pos.push(v.x, y, v.y);
      for (const [i, j, k] of faces) b.index.push(first + i, first + j, first + k);
    }
    const mat = (color: number) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
    const road = (kind: string, order: number) => new THREE.MeshLambertMaterial({ map: roadTexture(kind), polygonOffset: true, polygonOffsetFactor: -2 - order, polygonOffsetUnits: -2 - order, side: THREE.DoubleSide });
    this.mats3d = { n7: road('n7', 2), link: road('link', 1), bazar: road('bazar', 0), rail: mat(0x3d332c) };
    for (const m of Object.values(this.mats3d)) m.userData.ground = true; // U: see-through ground shows the buried pipes
    const mats: Record<string, THREE.Material> = { ...this.mats3d, water: mat(0x3f7fa8) };
    for (const [key, b] of tiles) {
      const kind = key.split(',')[0];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      if (kind !== 'water' && kind !== 'rail') g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setIndex(b.index);
      if (kind !== 'water') g.computeVertexNormals();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mats[kind]);
      if (kind !== 'water') this.meshes.push({ mesh, kind });
      (kind === 'water' ? this.water : this.roads).add(mesh);
    }
    this.roads.name = 'land-roads';
    this.water.name = 'land-water';
    scene.add(this.roads, this.water);
  }

  /** `at`: the world point looked from, or null to draw everything (the 2D map). */
  update(at: { x: number; z: number } | null): void {
    if (!at !== this.flat) { // the 2D map: flat light streets; 3D: the textured road look
      this.flat = !at;
      this.flatMat.color.setHex(0xf2efe6);
      for (const { mesh, kind } of this.meshes) if (kind !== 'rail') mesh.material = this.flat ? this.flatMat : this.mats3d[kind];
    }
    for (const group of [this.roads, this.water]) {
      group.position.set(-this.origin.x, 0, -this.origin.z);
      for (const m of group.children as THREE.Mesh[]) {
        const s = m.geometry.boundingSphere!;
        m.visible = !at || Math.hypot(s.center.x - at.x, s.center.z - at.z) < NEAR + s.radius;
      }
    }
  }
}
