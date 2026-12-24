import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Pool, SiteTerrain } from './SiteTerrain';
import type { SiteWtp } from './SiteWtp';

/**
 * Afil Gate intake: the civil (RCC) structures from drawings KWSP2-AFIL-INT-C-01..C-06 / S-01 / S-03.
 * All data comes from intake.json `civil` (tools/wtp/make_intake.py): local metres, levels in m (GL +7.00).
 * Mechanical parts (screens, sluice gates, pumps, pipes) come in a later step.
 */
export interface IntakeBox {
  id: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
  /** Outside length along model X / width along model Z (m). */
  L: number;
  W: number;
  wall: number;
  /** Floor pieces along X: [u0, u1, top at u0, top at u1]. */
  floor: [number, number, number, number][];
  bottom: number;
  /** Base slab projection outside the walls (m). */
  proj: number;
  wallTop: number;
  /** End walls at -X / +X. */
  ends: [boolean, boolean];
  roof: { top: number; t: number; over: number; gratings: [number, number][] } | null;
  openings: { face: 'x-' | 'x+' | 'z-' | 'z+'; a0: number; a1: number; y0: number; y1: number }[];
  railing: boolean;
  labels: [string, number][];
}

export interface IntakeCivil {
  gl: number;
  water: number;
  boxes: IntakeBox[];
  tank: { x: number; z: number; yaw: number; deepPhi: number; name: string };
  piles: { pts: [number, number][]; top: number; bottom: number; size: number };
  sheetPile: { a: [number, number]; b: [number, number]; top: number; bottom: number; t: number };
}

const RCC = 0xb4b0a6;
const RCC_DARK = 0x8e8a80;
const GRATING = 0x4a4f55;
/** deck slabs over channels: the same concrete, its own mesh so that U (x-ray) can show through it */
export const DECK = 0xb4b0a7;
const STEEL = 0xb9bec4;
const SHEET = 0x55595e;

// pre-settling tank section (C-04 / C-05), radius (m) and level (m), measured from the drawings
const R_IN = 6.6;
const R_OUT = 7.0;
const TANK_SHALLOW: [number, number][] = [
  [1.0, -4.44], [2.26, -4.44], [2.76, -3.93], [R_IN, -3.52], [R_IN, 6.75], [R_IN, 7.0], [7.5, 7.0], [7.5, 6.75], [R_OUT, 6.75],
  [R_OUT, -3.52], [8.0, -3.52], [8.0, -4.02], [R_IN, -4.02], [2.98, -4.42], [2.41, -4.98], [1.0, -4.98],
];
const TANK_DEEP: [number, number][] = [
  [1.0, -5.67], [2.19, -5.67], [2.19, -4.48], [2.7, -3.97], [R_IN, -3.52], [R_IN, 7.0], [7.5, 7.0], [7.5, 6.75], [R_OUT, 6.75],
  [R_OUT, -3.52], [8.0, -3.52], [8.0, -4.02], [R_IN, -4.02], [2.94, -4.42], [2.7, -4.66], [2.7, -6.16], [1.0, -6.16],
];
/** Central inlet column (inside 1.5 m, 250 walls, closed top) on the sump (500 walls, floor RL -8.66). */
const TANK_COLUMN: [number, number][] = [
  [0, 7.0], [1.0, 7.0], [1.0, -4.5], [1.25, -4.98], [1.25, -9.16], [0, -9.16], [0, -8.66], [0.75, -8.66], [0.75, 6.75], [0, 6.75],
];
/** Outlet launder ring: 250 baffle 800 inside the wall, RL -1.70 .. +2.00, on a 300 ledge from the wall. */
const TANK_LAUNDER: [number, number][] = [[5.55, -2.0], [R_IN, -2.0], [R_IN, -1.7], [5.8, -1.7], [5.8, 2.0], [5.55, 2.0]];

export function shapeIntakeGround(t: SiteTerrain, civil: IntakeCivil): Pool[] {
  const pools: Pool[] = [];
  const tk = civil.tank;
  t.dig({ x: tk.x, z: tk.z, r: R_OUT }, -6.5);
  pools.push({ x: tk.x, z: tk.z, yaw: 0, w: 0, d: 0, r: R_IN, level: civil.water, floor: -4.2 });
  for (const b of civil.boxes) {
    const inner = { x: b.x, z: b.z, yaw: b.yaw, w: b.L - (b.ends[0] ? b.wall : 0) - (b.ends[1] ? b.wall : 0), d: b.W - 2 * b.wall };
    // only under the ground inside the site (outside, the channel stands on its piles in the river bank)
    if (b.id === 'channel') continue;
    t.dig(inner, Math.min(...b.floor.map((f) => Math.min(f[2], f[3]))) - 0.6);
    pools.push({ ...inner, level: civil.water, floor: b.floor[0][2] });
  }
  // the channel: a closed concrete box from the river to the tank, so the bank ground is cut away inside it over its whole
  // length (the river water fills it to the floor -2.00; no grass inside the walls)
  const ch = civil.boxes.find((b) => b.id === 'channel');
  if (ch) {
    t.dig({ x: ch.x, z: ch.z, yaw: ch.yaw, w: ch.L - 0.05, d: ch.W - 2 * ch.wall }, -2.6);
    pools.push({ x: ch.x, z: ch.z, yaw: ch.yaw, w: ch.L - 2 * ch.wall, d: ch.W - 2 * ch.wall, level: civil.water, floor: -2.0 });
  }
  for (const p of pools) t.pools.push(p);
  return pools;
}

/** Collects boxes per colour (merged into one mesh each) and their colliders. */
export class Batch {
  private geos = new Map<number, THREE.BufferGeometry[]>();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();

  constructor(private physics: PhysicsWorld, private body: ReturnType<PhysicsWorld['world']['createRigidBody']>) {}

  /** Box in a frame (world matrix `f`): centre cx, cz, from y0 up h, size w (X) x d (Z), optionally tilted about Z by `tilt`. */
  box(f: THREE.Matrix4, cx: number, y0: number, cz: number, w: number, h: number, d: number, color: number, solid = true, tilt = 0): void {
    if (w <= 0.001 || h <= 0.001 || d <= 0.001) return;
    const g = new THREE.BoxGeometry(w, h, d);
    const local = new THREE.Matrix4().compose(new THREE.Vector3(cx, y0 + h / 2, cz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), tilt), new THREE.Vector3(1, 1, 1));
    this.m.multiplyMatrices(f, local);
    g.applyMatrix4(this.m);
    if (!this.geos.has(color)) this.geos.set(color, []);
    this.geos.get(color)!.push(g);
    if (solid) {
      this.m.decompose(this.v, this.q, this.sc);
      const R = this.physics.RAPIER;
      this.physics.world.createCollider(
        R.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(this.v.x, this.v.y, this.v.z).setRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w }),
        this.body,
      );
    }
  }

  /** Collider only (nothing drawn), e.g. the line of a railing. */
  collider(f: THREE.Matrix4, cx: number, y0: number, cz: number, w: number, h: number, d: number): void {
    this.m.multiplyMatrices(f, new THREE.Matrix4().makeTranslation(cx, y0 + h / 2, cz));
    this.m.decompose(this.v, this.q, this.sc);
    const R = this.physics.RAPIER;
    this.physics.world.createCollider(
      R.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(this.v.x, this.v.y, this.v.z).setRotation({ x: this.q.x, y: this.q.y, z: this.q.z, w: this.q.w }),
      this.body,
    );
  }

  mesh(geo: THREE.BufferGeometry, color: number): void {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.deleteAttribute('uv');
    // keep the normals: round parts (pipes, pumps, valves, tanks) are shaded smooth; a shape without normals gets flat ones
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!this.geos.has(color)) this.geos.set(color, []);
    this.geos.get(color)!.push(g);
  }

  finish(root: THREE.Object3D): void {
    for (const [color, list] of this.geos) {
      const flat = list.map((g) => {
        const n = g.index ? g.toNonIndexed() : g;
        if (!n.attributes.normal) n.computeVertexNormals();
        for (const a of Object.keys(n.attributes)) if (a !== 'position' && a !== 'normal') n.deleteAttribute(a);
        return n;
      });
      const g = mergeGeometries(flat, false);
      if (!g) continue;
      // per-vertex normals from the parts themselves: flat faces stay flat (box normals), curved faces are smooth
      const mat = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide });
      if (color === DECK) mat.userData.ground = true; // U: see into the channels and the reservoir
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
    }
  }
}

export class SiteIntake {
  readonly root = new THREE.Group();
  private body;
  private batch: Batch;

  constructor(
    private civil: IntakeCivil,
    private physics: PhysicsWorld,
    private site: SiteWtp,
    pools: Pool[],
  ) {
    this.root.name = 'intake-civil';
    const R = physics.RAPIER;
    this.body = physics.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.batch = new Batch(physics, this.body);
    // the reservoir roof is the pump room floor (PL +7.45, M-04 sections 5-5 / 6-6), with the grating over the four pumps
    const res = civil.boxes.find((b) => b.id === 'reservoir');
    if (res?.roof && res.roof.top < 7.45) {
      res.wallTop = 7.15;
      res.roof.top = 7.45;
      if (!res.roof.gratings.length) res.roof.gratings = [[-3.4, -1.6]];
    }
    for (const b of civil.boxes) this.buildBox(b);
    this.buildTank();
    this.buildPiles();
    this.buildSheetPile();
    this.batch.finish(this.root);
    for (const p of pools) site.buildPoolWater(p);
  }

  private frame(x: number, z: number, yaw: number, y = 0): THREE.Matrix4 {
    return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
  }

  /** A wall piece along `a` (a0..a1) from y0 to y1, minus its openings. `put(a0, a1, y0, y1)` draws one solid piece. */
  private wallPieces(a0: number, a1: number, y0: number, y1: number, holes: { a0: number; a1: number; y0: number; y1: number }[], put: (a0: number, a1: number, y0: number, y1: number) => void): void {
    const hs = holes.filter((h) => h.a1 > a0 && h.a0 < a1).sort((p, q) => p.a0 - q.a0);
    let a = a0;
    for (const h of hs) {
      const h0 = Math.max(a0, h.a0);
      const h1 = Math.min(a1, h.a1);
      if (h0 > a) put(a, h0, y0, y1);
      if (h.y0 > y0) put(h0, h1, y0, Math.min(h.y0, y1));
      if (h.y1 < y1) put(h0, h1, Math.max(h.y1, y0), y1);
      a = Math.max(a, h1);
    }
    if (a < a1) put(a, a1, y0, y1);
  }

  /** Buried RCC box: base slab, floor (with steps / slopes), walls with openings, roof slab with gratings, railing. */
  private buildBox(b: IntakeBox): void {
    const B = this.batch;
    const f = this.frame(b.x, b.z, b.yaw);
    const L = b.L;
    const W = b.W;
    const t = b.wall;
    const floorLow = Math.min(...b.floor.map((p) => Math.min(p[2], p[3])));
    // base slab under everything (to the lowest floor), with its projection
    B.box(f, 0, b.bottom, 0, L + 2 * b.proj, floorLow - b.bottom, W + 2 * b.proj, RCC_DARK);
    // floor pieces above the base (flat or sloped)
    const ui0 = -L / 2 + (b.ends[0] ? t : 0);
    const ui1 = L / 2 - (b.ends[1] ? t : 0);
    for (const [u0, u1, y0, y1] of b.floor) {
      const a = Math.max(u0, ui0);
      const c = Math.min(u1, ui1);
      if (y0 === y1) B.box(f, (a + c) / 2, floorLow, 0, c - a, y0 - floorLow, W - 2 * t, RCC_DARK);
      else {
        // sloped: a fill under the lower end + a tilted 0.3 m slab
        const len = Math.hypot(c - a, y1 - y0);
        const tilt = Math.atan2(y1 - y0, c - a);
        B.box(f, (a + c) / 2, (y0 + y1) / 2 - 0.15 - 0.15 * Math.cos(tilt), 0, len, 0.3, W - 2 * t, RCC_DARK, true, tilt);
      }
    }
    const holes = (face: string) => b.openings.filter((o) => o.face === face);
    const y0 = floorLow;
    const y1 = b.wallTop;
    // long walls (z- / z+) over the full length
    for (const [face, z] of [['z-', -W / 2 + t / 2], ['z+', W / 2 - t / 2]] as const) {
      this.wallPieces(-L / 2, L / 2, y0, y1, holes(face), (a0, a1, p0, p1) => B.box(f, (a0 + a1) / 2, p0, z, a1 - a0, p1 - p0, t, RCC));
    }
    // end walls between them
    for (const [i, face, x] of [[0, 'x-', -L / 2 + t / 2], [1, 'x+', L / 2 - t / 2]] as const) {
      if (!b.ends[i]) continue;
      this.wallPieces(-W / 2 + t, W / 2 - t, y0, y1, holes(face), (a0, a1, p0, p1) => B.box(f, x, p0, (a0 + a1) / 2, t, p1 - p0, a1 - a0, RCC));
    }
    // roof slab with grating openings (gratings: thin dark steel panels, walkable)
    if (b.roof) {
      const r = b.roof;
      const RW = W + 2 * r.over;
      const gr = r.gratings.map(([a0, a1]) => ({ a0, a1, y0: -1e3, y1: 1e3 }));
      // the deck slab is see-through with U (x-ray), to look into the channel
      this.wallPieces(-L / 2, L / 2, r.top - r.t, r.top, gr, (a0, a1, p0, p1) => B.box(f, (a0 + a1) / 2, p0, 0, a1 - a0, p1 - p0, RW, DECK));
      // gratings: an open steel grid (bearing bars 30 x 5 at 60 mm, cross bars at 300) over the screens, walkable
      for (const g of r.gratings) {
        const a0 = Math.max(-L / 2, g[0]);
        const a1 = Math.min(L / 2, g[1]);
        B.collider(f, (a0 + a1) / 2, r.top - 0.05, 0, a1 - a0, 0.05, RW - 0.02);
        for (const a of [a0 + 0.04, a1 - 0.04]) B.box(f, a, r.top - 0.05, 0, 0.08, 0.05, RW - 0.02, GRATING, false); // frame
        for (let a = a0 + 0.1; a < a1 - 0.06; a += 0.06) B.box(f, a, r.top - 0.035, 0, 0.006, 0.03, RW - 0.04, GRATING, false);
        for (let z = -RW / 2 + 0.3; z < RW / 2 - 0.1; z += 0.3) B.box(f, (a0 + a1) / 2, r.top - 0.02, z, a1 - a0 - 0.1, 0.02, 0.006, GRATING, false);
      }
      if (b.railing) {
        for (const z of [-RW / 2 + 0.05, RW / 2 - 0.05]) {
          B.box(f, 0, r.top + 0.95, z, L, 0.05, 0.05, STEEL, false);
          B.box(f, 0, r.top + 0.5, z, L, 0.04, 0.04, STEEL, false);
          B.box(f, 0, r.top, z, L, 1.0, 0.04, STEEL, true); // invisible-thin collider line + visual
          for (let a = -L / 2; a <= L / 2 + 0.01; a += 1.5) B.box(f, a, r.top, z, 0.05, 1.0, 0.05, STEEL, false);
        }
      }
    }
    // paved collar round the parts that are under the site ground (covers the cut in the ground)
    if (b.id !== 'channel' && y1 >= this.civil.gl - 0.6) {
      const gl = this.civil.gl;
      const cw = 1.2;
      B.box(f, 0, gl - 0.15, -W / 2 - cw / 2, L + 2 * cw, 0.18, cw, 0xa7a398);
      B.box(f, 0, gl - 0.15, W / 2 + cw / 2, L + 2 * cw, 0.18, cw, 0xa7a398);
      if (b.ends[0]) B.box(f, -L / 2 - cw / 2, gl - 0.15, 0, cw, 0.18, W, 0xa7a398);
      if (b.ends[1]) B.box(f, L / 2 + cw / 2, gl - 0.15, 0, cw, 0.18, W, 0xa7a398);
    }
    if (b.id === 'channel') {
      // collars along the part inside the site
      const gl = this.civil.gl;
      B.box(f, -L / 2 + 1.75, gl - 0.15, 0, 3.5, 0.18, W + 2.4, 0xa7a398);
    }
    if (!b.name.startsWith('_')) this.site.label(b.name, b.x, (b.roof?.top ?? b.wallTop) + 3.2, b.z);
    const c = Math.cos(b.yaw);
    const s = Math.sin(b.yaw);
    for (const [text, u] of b.labels) if (u !== 0) this.site.label(text, b.x + u * c, (b.roof?.top ?? b.wallTop) + 2.2, b.z - u * s);
  }

  /** Pre-settling tank: lathe of the measured section, the deeper hopper half towards the sludge pit; railing and apron round the top. */
  private buildTank(): void {
    const tk = this.civil.tank;
    const f = this.frame(tk.x, tk.z, tk.yaw);
    const lathe = (prof: [number, number][], phi0: number, len: number, seg: number) => {
      const pts = [...prof, prof[0]].map(([r, y]) => new THREE.Vector2(r, y));
      const g = new THREE.LatheGeometry(pts, seg, phi0, len);
      g.applyMatrix4(f);
      return g;
    };
    const parts = [
      lathe(TANK_SHALLOW, tk.deepPhi + Math.PI / 2, Math.PI, 40),
      lathe(TANK_DEEP, tk.deepPhi - Math.PI / 2, Math.PI, 40),
      lathe(TANK_COLUMN, 0, Math.PI * 2, 24),
      lathe(TANK_LAUNDER, 0, Math.PI * 2, 64),
    ];
    const R = this.physics.RAPIER;
    for (const g of parts) {
      const p = g.attributes.position;
      const verts = new Float32Array(p.array as ArrayLike<number>);
      const idx = g.index ? new Uint32Array(g.index.array) : Uint32Array.from({ length: p.count }, (_, i) => i);
      this.physics.world.createCollider(R.ColliderDesc.trimesh(verts, idx), this.body);
      this.batch.mesh(g, RCC);
    }
    // apron ring at ground level (covers the cut in the ground) and the SS railing on the coping
    const gl = this.civil.gl;
    const ring = (r0: number, r1: number) => {
      const g = new THREE.RingGeometry(r0, r1, 64, 1);
      g.rotateX(-Math.PI / 2);
      g.translate(0, gl + 0.02, 0);
      g.applyMatrix4(f);
      return g;
    };
    // visible apron stays inside the boundary wall; the walkable ring reaches a little further to bridge the dug ground
    this.batch.mesh(ring(7.5, 7.95), 0xa7a398);
    {
      const c = ring(7.5, 8.7);
      const p = c.attributes.position;
      const idx = c.index ? new Uint32Array(c.index.array) : Uint32Array.from({ length: p.count }, (_, i) => i);
      this.physics.world.createCollider(R.ColliderDesc.trimesh(new Float32Array(p.array as ArrayLike<number>), idx), this.body);
    }
    for (const [y, rad] of [[gl + 1.0, 0.03], [gl + 0.55, 0.025]] as const) {
      const ring = new THREE.TorusGeometry(7.3, rad, 4, 96);
      ring.rotateX(Math.PI / 2);
      ring.translate(0, y, 0);
      ring.applyMatrix4(f);
      this.batch.mesh(ring, STEEL);
    }
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      this.batch.box(f, Math.sin(a) * 7.3, gl, Math.cos(a) * 7.3, 0.05, 1.0, 0.05, STEEL, false);
    }
    // a thin ring collider as the railing (so you do not walk over the edge by accident)
    for (let i = 0; i < 48; i++) {
      const a = ((i + 0.5) / 48) * Math.PI * 2;
      const seg = (2 * Math.PI * 7.3) / 48;
      const m = new THREE.Matrix4().multiplyMatrices(f, new THREE.Matrix4().makeRotationY(a));
      this.batch.box(m, 0, gl, 7.3, seg, 1.0, 0.05, STEEL, true);
    }
    this.site.label(tk.name, tk.x, gl + 6, tk.z);
  }

  /** 400 x 400 precast piles under the channel in the river bank. */
  private buildPiles(): void {
    const p = this.civil.piles;
    const yaw = this.civil.tank.yaw;
    for (const [x, z] of p.pts) this.batch.box(this.frame(x, z, yaw), 0, p.bottom, 0, p.size, p.top - p.bottom, p.size, RCC_DARK);
  }

  /** 16 m steel sheet piling along the river-side boundary. */
  private buildSheetPile(): void {
    const s = this.civil.sheetPile;
    const dx = s.b[0] - s.a[0];
    const dz = s.b[1] - s.a[1];
    const len = Math.hypot(dx, dz);
    const f = this.frame((s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2, Math.atan2(-dz, dx));
    this.batch.box(f, 0, s.bottom, 0, len, s.top - s.bottom, s.t, SHEET);
  }
}
