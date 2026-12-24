import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { Batch } from './SiteIntake';
import type { SiteWtp, WtpStructure } from './SiteWtp';
import type { SiteLights } from './SiteLights';
import { ScadaScreens } from './ScadaScreens';

/**
 * Admin building of the Afil Gate WTP, from KWSP2-AFIL-ADM-A-01 .. A-20 (public/site/admin.json, tools/admin/make_admin.py):
 * ground floor (laboratory, microbiologist / chemist room, prayer room, dress rooms, toilets, office, stair, collapsible gate),
 * 1st floor (SCADA room, meeting room, offices, toilets), 2nd floor (conference room, office, toilets), roof with parapet and
 * the stair room. Walls with their real openings: aluminium windows (sliding or fixed) with the MS grill patterns, wooden /
 * uPVC doors that open for the player, sliding glass doors, the collapsible gate; RCC columns, slabs, the dog-leg stair, the
 * north facade fins, the sun-shade fins of the office window, exposed facing brick and the name board on the stair tower.
 * The SCADA room is fitted out (ScadaScreens draws the HMI on the monitors and the video wall).
 */

type Rect = [number, number, number, number];
interface Opening {
  kind: 'window' | 'door' | 'slide' | 'gate' | 'opening';
  type?: string;
  axis: 'x' | 'y';
  a0: number;
  a1: number;
  c: number;
  sill: number;
  head: number;
  grill?: number[];
  fixed?: boolean;
  glass?: boolean;
  swing?: number;
  hinge?: 'a0' | 'a1';
  double?: boolean;
  name?: string;
}
interface Floor {
  walls: Rect[];
  openings: Opening[];
  rooms: [string, number, number][];
}
export interface AdminData {
  levels: { ground: number; first: number; second: number; roof: number };
  slab: number;
  floors: { ground: Floor; first: Floor; second: Floor };
  slabs: Rect[];
  stairwell: Rect;
  columns: [number, number][];
  column: number;
  stair: { x0: number; x1: number; lower: [number, number]; upper: [number, number]; landing: [number, number]; risers: number };
  stairRoom: { walls: Rect[]; door: Opening; slab: Rect[]; top: number; parapet: Rect[] };
  parapet: number;
  parapets: Rect[];
  fins: [number, number][];
  shadeFins: Rect[];
  brick: { x0: number; x1: number; y: number; z0: number; z1: number; sign: string[] };
  furniture: {
    meeting: { table: Rect; chairs: [number, number, number][] };
    scada: {
      desks: [number, number, number, number, number][];
      videoWall: [number, number, number];
      racks: [number, number, number, number, string][];
      ups: [number, number, number, number, string][];
      panels: [number, number, number, number, string][];
      printer: Rect;
      ac: [number, number][];
    };
  };
  fittings: Record<'ground' | 'first' | 'second', { wc: [number, number, number][]; basin: [number, number, number][] }>;
  /** lighting layouts AE-01/03/07: boards / DB [x, y, nx, ny, name], tubes [x, y, axis, board], fans [x, y, board], wall lights [x, y, nx, ny, board or -1 outdoor] */
  electrical?: Record<
    'ground' | 'first' | 'second',
    { boards: [number, number, number, number, string][]; db: [number, number, number, number, string][]; tubes: [number, number, 'x' | 'y', number][]; fans: [number, number, number][]; wall: [number, number, number, number, number][] }
  >;
}

const PLASTER = 0xe8e2d2;
const SLAB_C = 0xcfcbc2;
const TILE = 0xd8d4cb;
const COLUMN = 0xe1dbcb;
const ALU = 0xb9bdc1;
const GRILL = 0x34383c;
const WOOD = 0x7b4a2a;
const UPVC = 0xe9e8e1;
const MS = 0x55606b;
const STEEL = 0x8c939a;
const FLOOR_H = 3.3;

interface Door {
  x: number;
  z: number;
  f: number;
  leaves: { pivot: THREE.Object3D; open: THREE.Euler | THREE.Vector3; kind: 'swing' | 'slide'; base: THREE.Vector3 }[];
  collider: ReturnType<PhysicsWorld['world']['createCollider']>;
  y: number;
}

export class SiteAdmin {
  readonly root = new THREE.Group();
  readonly scada: ScadaScreens;
  /** operator desk centres (world): O there opens the plant control panel */
  readonly scadaDesks: THREE.Vector3[] = [];
  private B: Batch;
  private f: THREE.Matrix4;
  private cx: number;
  private cy: number;
  private glass: THREE.BufferGeometry[] = [];
  private doors: Door[] = [];
  private body: ReturnType<PhysicsWorld['world']['createRigidBody']>;
  private woodMat = new THREE.MeshStandardMaterial({ color: WOOD, roughness: 0.6 });
  private upvcMat = new THREE.MeshStandardMaterial({ color: UPVC, roughness: 0.5 });
  private msMat = new THREE.MeshStandardMaterial({ color: MS, roughness: 0.5, metalness: 0.5 });
  private glassMat = new THREE.MeshStandardMaterial({ color: 0xa9cdd2, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });

  constructor(
    private d: AdminData,
    s: WtpStructure,
    private physics: PhysicsWorld,
    site: SiteWtp,
  ) {
    this.root.name = 'admin';
    const R = physics.RAPIER;
    this.body = physics.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.B = new Batch(physics, this.body);
    // plan frame: x east, y north -> local x = x - cx, local z = -(y - cy); turned so that local x runs east
    const xs = d.slabs.flatMap((r) => [r[0], r[2]]);
    const ys = d.slabs.flatMap((r) => [r[1], r[3]]);
    this.cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    this.cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    this.f = new THREE.Matrix4().compose(new THREE.Vector3(s.x, 0, s.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw - Math.PI / 2), new THREE.Vector3(1, 1, 1));

    const L = d.levels;
    const T = d.slab;
    // plinth (EGL +6.50 -> +7.00), the floor slabs with the stair well, the roof
    for (const r of d.slabs) this.rect(r, 6.5, L.ground, TILE);
    for (const lv of [L.first, L.second, L.roof])
      for (const r of d.slabs) for (const p of subtract(r, d.stairwell)) this.rect(p, lv - T, lv, SLAB_C);
    // entrance steps at the collapsible gate (north)
    this.rect([10.475, 11.0, 12.525, 11.35], 6.5, 6.85, TILE);
    this.rect([10.475, 11.35, 12.525, 11.65], 6.5, 6.68, TILE);
    // floors: walls with openings, windows, doors, columns
    const floors: [keyof AdminData['floors'], number][] = [['ground', L.ground], ['first', L.first], ['second', L.second]];
    for (const [k, lv] of floors) {
      const fl = d.floors[k];
      const top = lv + FLOOR_H - T;
      for (const w of fl.walls) this.wall(w, fl.openings, lv, top);
      for (const o of fl.openings) this.fill(o, fl.walls, lv);
      for (const [x, y] of d.columns) this.rect([x - d.column / 2, y - d.column / 2, x + d.column / 2, y + d.column / 2], lv, top, COLUMN);
      this.stairs(lv);
      // sun-shade fins and the chajja over the office window W2
      for (const r of d.shadeFins) this.rect(r, lv, top, PLASTER);
      this.rect([14.0, 1.0, 15.78, 1.3], lv + 2.4, lv + 2.5, PLASTER);
      this.fittings(d.fittings[k], lv);
    }
    // roof parapet, stair room with its MS door, slab and parapet
    for (const r of d.parapets) this.rect(r, L.roof, L.roof + d.parapet, PLASTER);
    const sr = d.stairRoom;
    for (const w of sr.walls) this.wall(w, [sr.door], L.roof, sr.top - 0.15);
    this.fill(sr.door, sr.walls, L.roof);
    for (const r of sr.slab) this.rect(r, sr.top - 0.15, sr.top, SLAB_C);
    for (const r of sr.parapet) this.rect(r, sr.top, sr.top + d.parapet, PLASTER);
    this.stairs(L.second, true);
    // north facade fins (1st floor to the roof), facing brick and the name board
    for (const [x, y] of d.fins) this.rect([x - 0.0375, y, x + 0.0375, y + 0.3], L.first, L.roof + d.parapet, PLASTER);
    this.facingBrick();
    // furniture
    this.meeting(L.first);
    this.interiors(L);
    this.scada = new ScadaScreens();
    this.scadaRoom(L.first);
    this.B.finish(this.root);
    const gm = mergeGeometries(this.glass, false);
    if (gm) {
      const m = new THREE.Mesh(gm, this.glassMat);
      m.renderOrder = 2;
      this.root.add(m);
    }
    const c = this.world(this.cx, this.cy, L.roof + 5.5);
    site.label('Admin building', c.x, c.y, c.z);
  }

  // ------------------------------------------------------------------ helpers (plan frame)
  private world(x: number, y: number, h: number): THREE.Vector3 {
    return new THREE.Vector3(x - this.cx, h, -(y - this.cy)).applyMatrix4(this.f);
  }

  /** A box over the plan rectangle r from h0 to h1. */
  private rect(r: Rect | number[], h0: number, h1: number, color: number, solid = true): void {
    const [x0, y0, x1, y1] = r;
    this.B.box(this.f, (x0 + x1) / 2 - this.cx, h0, -((y0 + y1) / 2 - this.cy), x1 - x0, h1 - h0, y1 - y0, color, solid);
  }

  /** A wall rectangle from h0 to h1, cut by the openings that lie in it (sill below, lintel above each). */
  private wall(w: Rect, openings: Opening[], h0: number, h1: number): void {
    const [x0, y0, x1, y1] = w;
    const alongX = x1 - x0 >= y1 - y0;
    const [s0, s1] = alongX ? [x0, x1] : [y0, y1];
    const [c0, c1] = alongX ? [y0, y1] : [x0, x1];
    const ops = openings
      .filter((o) => (o.axis === 'x') === alongX && o.c >= c0 - 0.06 && o.c <= c1 + 0.06 && o.a1 > s0 + 0.01 && o.a0 < s1 - 0.01)
      .sort((a, b) => a.a0 - b.a0);
    const piece = (a: number, b: number, z0: number, z1: number) => {
      if (b - a < 0.005 || z1 - z0 < 0.005) return;
      this.rect(alongX ? [a, c0, b, c1] : [c0, a, c1, b], z0, z1, PLASTER);
    };
    let cur = s0;
    for (const o of ops) {
      const a = Math.max(s0, o.a0);
      const b = Math.min(s1, o.a1);
      piece(cur, a, h0, h1);
      if (o.sill > 0) piece(a, b, h0, h0 + o.sill);
      piece(a, b, h0 + o.head, h1);
      cur = Math.max(cur, b);
    }
    piece(cur, s1, h0, h1);
  }

  /** What goes in an opening: a window, a door, a sliding glass door, the collapsible gate. */
  private fill(o: Opening, walls: Rect[], h0: number): void {
    // wall thickness at the opening, and which side is inside (towards the middle of the building)
    const host = walls.find((w) => {
      const alongX = w[2] - w[0] >= w[3] - w[1];
      if ((o.axis === 'x') !== alongX) return false;
      const [c0, c1] = alongX ? [w[1], w[3]] : [w[0], w[2]];
      const [s0, s1] = alongX ? [w[0], w[2]] : [w[1], w[3]];
      return o.c >= c0 - 0.06 && o.c <= c1 + 0.06 && o.a1 > s0 && o.a0 < s1;
    });
    const t = host ? (o.axis === 'x' ? host[3] - host[1] : host[2] - host[0]) : 0.15;
    const cc = host ? (o.axis === 'x' ? (host[1] + host[3]) / 2 : (host[0] + host[2]) / 2) : o.c;
    const mid = o.axis === 'x' ? this.cy : this.cx;
    const inside = cc < mid ? 1 : -1;
    const at = (a: number, c: number): [number, number] => (o.axis === 'x' ? [a, c] : [c, a]);
    const span = (a0: number, a1: number, c0: number, c1: number): Rect => {
      const [p0, q0] = at(a0, c0);
      const [p1, q1] = at(a1, c1);
      return [Math.min(p0, p1), Math.min(q0, q1), Math.max(p0, p1), Math.max(q0, q1)];
    };
    const z0 = h0 + o.sill;
    const z1 = h0 + o.head;
    if (o.kind === 'window') {
      const fr = 0.05;
      const d = 0.07;
      // aluminium frame in the middle of the wall
      this.rect(span(o.a0, o.a1, cc - d / 2, cc + d / 2), z0, z0 + fr, ALU, false);
      this.rect(span(o.a0, o.a1, cc - d / 2, cc + d / 2), z1 - fr, z1, ALU, false);
      this.rect(span(o.a0, o.a0 + fr, cc - d / 2, cc + d / 2), z0, z1, ALU, false);
      this.rect(span(o.a1 - fr, o.a1, cc - d / 2, cc + d / 2), z0, z1, ALU, false);
      const W = o.a1 - o.a0;
      if (o.fixed || W < 0.56) {
        // fixed glass, W12 / W13 in two parts (1250 + 1250)
        if (o.head - o.sill > 2) this.rect(span(o.a0, o.a1, cc - d / 2, cc + d / 2), (z0 + z1) / 2 - 0.025, (z0 + z1) / 2 + 0.025, ALU, false);
        this.pane(span(o.a0 + fr, o.a1 - fr, cc - 0.004, cc + 0.004), z0 + fr, z1 - fr);
      } else {
        // two sliding sashes on two tracks, meeting in the middle
        const m = (o.a0 + o.a1) / 2;
        for (const [a, b, off] of [[o.a0 + fr, m + 0.02, -0.015], [m - 0.02, o.a1 - fr, 0.015]] as [number, number, number][]) {
          this.rect(span(a, b, cc + off - 0.012, cc + off + 0.012), z0 + fr, z0 + fr + 0.04, ALU, false);
          this.rect(span(a, b, cc + off - 0.012, cc + off + 0.012), z1 - fr - 0.04, z1 - fr, ALU, false);
          this.rect(span(a, a + 0.04, cc + off - 0.012, cc + off + 0.012), z0 + fr, z1 - fr, ALU, false);
          this.rect(span(b - 0.04, b, cc + off - 0.012, cc + off + 0.012), z0 + fr, z1 - fr, ALU, false);
          this.pane(span(a + 0.04, b - 0.04, cc + off - 0.003, cc + off + 0.003), z0 + fr + 0.04, z1 - fr - 0.04);
        }
      }
      if (o.glass) return;
      // MS grill on the inside face: 25 x 5 outer frame, 20 x 5 verticals as drawn, horizontals at equal distance (about 100)
      const gc = cc + inside * (t / 2 - 0.02);
      const g0 = gc - 0.012;
      const g1 = gc + 0.012;
      this.rect(span(o.a0, o.a1, g0, g1), z0, z0 + 0.025, GRILL, false);
      this.rect(span(o.a0, o.a1, g0, g1), z1 - 0.025, z1, GRILL, false);
      this.rect(span(o.a0, o.a0 + 0.025, g0, g1), z0, z1, GRILL, false);
      this.rect(span(o.a1 - 0.025, o.a1, g0, g1), z0, z1, GRILL, false);
      for (const fr2 of o.grill ?? []) {
        const a = o.a0 + W * fr2;
        this.rect(span(a - 0.01, a + 0.01, g0, g1), z0, z1, GRILL, false);
      }
      const n = Math.max(2, Math.round((o.head - o.sill) / 0.1));
      for (let i = 1; i < n; i++) {
        const z = z0 + ((z1 - z0) * i) / n;
        this.rect(span(o.a0, o.a1, g0 + 0.004, g1 - 0.004), z - 0.01, z + 0.01, GRILL, false);
      }
      return;
    }
    if (o.kind === 'gate') {
      // collapsible gate (A-20), folded open against both jambs: MS channels and flats in two stacks; track at the top
      this.rect(span(o.a0, o.a1, cc - 0.03, cc + 0.03), z1 - 0.06, z1, MS, false);
      for (const [a, dir] of [[o.a0, 1], [o.a1, -1]] as [number, number][])
        for (let i = 0; i < 7; i++) this.rect(span(a + dir * (0.02 + i * 0.03) - 0.01, a + dir * (0.02 + i * 0.03) + 0.01, cc - 0.06, cc + 0.06), h0, z1 - 0.06, MS, false);
      return;
    }
    if (o.kind === 'slide') {
      // aluminium framed sliding glass door: two leaves, the inner one slides over the other when somebody comes
      const m = (o.a0 + o.a1) / 2;
      const mk = (a: number, b: number, off: number) => {
        const g = new THREE.Group();
        const W = b - a;
        const fr = new THREE.Mesh(new THREE.BoxGeometry(W, z1 - z0, 0.04), new THREE.MeshStandardMaterial({ color: ALU, metalness: 0.6, roughness: 0.35 }));
        fr.position.y = (z1 - z0) / 2;
        const gl = new THREE.Mesh(new THREE.BoxGeometry(W - 0.08, z1 - z0 - 0.08, 0.042), this.glassMat);
        gl.position.y = (z1 - z0) / 2;
        // frame as four bars, not a slab
        (fr.geometry as THREE.BoxGeometry).dispose();
        const bars = [
          new THREE.BoxGeometry(W, 0.05, 0.04).translate(0, 0.025, 0),
          new THREE.BoxGeometry(W, 0.05, 0.04).translate(0, z1 - z0 - 0.025, 0),
          new THREE.BoxGeometry(0.05, z1 - z0, 0.04).translate(-W / 2 + 0.025, (z1 - z0) / 2, 0),
          new THREE.BoxGeometry(0.05, z1 - z0, 0.04).translate(W / 2 - 0.025, (z1 - z0) / 2, 0),
        ];
        (fr as THREE.Mesh).geometry = mergeGeometries(bars)!;
        fr.position.y = 0;
        g.add(fr, gl);
        const p = this.world(o.axis === 'x' ? (a + b) / 2 : cc + off, o.axis === 'x' ? cc + off : (a + b) / 2, z0);
        g.position.copy(p);
        g.quaternion.setFromRotationMatrix(this.f);
        if (o.axis === 'y') g.rotateY(Math.PI / 2);
        this.root.add(g);
        return g;
      };
      const fixed = mk(o.a0, m + 0.03, -0.025);
      void fixed;
      const leaf = mk(m - 0.03, o.a1, 0.025);
      const shift = this.world(o.axis === 'x' ? o.a0 + 0.06 : cc, o.axis === 'x' ? cc : o.a0 + 0.06, z0).sub(this.world(o.axis === 'x' ? m : cc, o.axis === 'x' ? cc : m, z0));
      this.addDoor(o, cc, h0, [{ pivot: leaf, open: leaf.position.clone().add(shift), kind: 'slide', base: leaf.position.clone() }]);
      return;
    }
    if (o.kind === 'door') {
      const mat = o.type === 'D3' ? this.upvcMat : o.type === 'MS' ? this.msMat : this.woodMat;
      // wooden frame 150 x 75 on the jambs and the head (D-1 .. D-4 details)
      const fc = o.type === 'D3' ? UPVC : o.type === 'MS' ? MS : 0x5e3a20;
      this.rect(span(o.a0, o.a0 + 0.075, cc - t / 2, cc + t / 2), h0, z1, fc, false);
      this.rect(span(o.a1 - 0.075, o.a1, cc - t / 2, cc + t / 2), h0, z1, fc, false);
      this.rect(span(o.a0, o.a1, cc - t / 2, cc + t / 2), z1 - 0.075, z1, fc, false);
      const leaves: Door['leaves'] = [];
      const ends: ['a0' | 'a1', number, number][] = o.double
        ? [['a0', o.a0 + 0.075, (o.a0 + o.a1) / 2], ['a1', o.a1 - 0.075, (o.a0 + o.a1) / 2]]
        : [[o.hinge ?? 'a0', o.hinge === 'a1' ? o.a1 - 0.075 : o.a0 + 0.075, o.hinge === 'a1' ? o.a0 + 0.075 : o.a1 - 0.075]];
      for (const [, ha, ea] of ends) {
        const W = Math.abs(ea - ha);
        const pivot = new THREE.Group();
        const p = this.world(...at(ha, cc), h0);
        pivot.position.copy(p);
        pivot.quaternion.setFromRotationMatrix(this.f);
        // leaf along +local x from the hinge, then turned to point along the opening
        const leafDir = o.axis === 'x' ? new THREE.Vector2(Math.sign(ea - ha), 0) : new THREE.Vector2(0, -Math.sign(ea - ha)); // (local x, local z)
        const base = Math.atan2(-leafDir.y, leafDir.x);
        pivot.rotateY(base);
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(W, z1 - 0.075 - h0 - 0.01, 0.038), mat);
        leaf.position.set(W / 2, (z1 - 0.075 - h0) / 2, 0);
        leaf.castShadow = true;
        pivot.add(leaf);
        // handle
        const hd = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.025, 0.06), new THREE.MeshStandardMaterial({ color: 0xc9ccd0, metalness: 0.8, roughness: 0.3 }));
        hd.position.set(W - 0.08, 1.0, 0);
        pivot.add(hd);
        this.root.add(pivot);
        // swing side: +1 = towards +cross (plan +y for an x-door, plan +x for a y-door)
        const sw = o.axis === 'x' ? new THREE.Vector2(0, -(o.swing ?? 1)) : new THREE.Vector2(o.swing ?? 1, 0);
        // turning the leaf by +90 deg about y takes (lx, lz) to (lz, -lx)
        const plus = new THREE.Vector2(leafDir.y, -leafDir.x).dot(sw) > 0;
        leaves.push({ pivot, open: new THREE.Euler(0, base + (plus ? 1 : -1) * Math.PI * 0.5, 0), kind: 'swing', base: new THREE.Vector3(base, 0, 0) });
      }
      this.addDoor(o, cc, h0, leaves);
    }
  }

  private pane(r: Rect, z0: number, z1: number): void {
    const [x0, y0, x1, y1] = r;
    const g = new THREE.BoxGeometry(x1 - x0, z1 - z0, y1 - y0);
    g.translate((x0 + x1) / 2 - this.cx, (z0 + z1) / 2, -((y0 + y1) / 2 - this.cy));
    g.applyMatrix4(this.f);
    for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a);
    this.glass.push(g.toNonIndexed());
  }

  private addDoor(o: Opening, cc: number, h0: number, leaves: Door['leaves']): void {
    const R = this.physics.RAPIER;
    const ca = (o.a0 + o.a1) / 2;
    const p = this.world(o.axis === 'x' ? ca : cc, o.axis === 'x' ? cc : ca, h0 + 1.05);
    const W = o.a1 - o.a0;
    const q = new THREE.Quaternion().setFromRotationMatrix(this.f);
    if (o.axis === 'y') q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2));
    const collider = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(W / 2, 1.05, 0.04).setTranslation(p.x, p.y, p.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
      this.body,
    );
    this.doors.push({ x: p.x, z: p.z, y: h0, f: 0, leaves, collider });
  }

  // ------------------------------------------------------------------ stair (dog-leg, 2 x 10 risers of 165 per floor)
  private stairs(lv: number, toRoof = false): void {
    void toRoof;
    const s = this.d.stair;
    const rise = FLOOR_H / (2 * s.risers);
    const n = s.risers - 1;
    const tread = (s.x1 - s.x0) / n;
    const len = Math.hypot(s.x1 - s.x0, rise * n);
    const tilt = Math.atan2(rise * n, s.x1 - s.x0);
    // lower flight: rising east in the south band; landing; upper flight rising west in the north band
    for (let i = 0; i < n; i++) {
      const top = lv + (i + 1) * rise;
      this.rect([s.x0 + i * tread, s.lower[0], s.x0 + (i + 1) * tread, s.lower[1]], top - rise - 0.02, top, TILE);
      const top2 = lv + FLOOR_H / 2 + (i + 1) * rise;
      this.rect([s.x1 - (i + 1) * tread, s.upper[0], s.x1 - i * tread, s.upper[1]], top2 - rise - 0.02, top2, TILE);
    }
    // waist slabs under the flights (the same offset under the treads for both: the upper one was a riser too high and came
    // up through its treads)
    const wy = (b: [number, number]) => -((b[0] + b[1]) / 2 - this.cy);
    const mx = (s.x0 + s.x1) / 2 - this.cx;
    this.B.box(this.f, mx, lv + (rise * n) / 2 - 0.22, wy(s.lower), len, 0.15, s.lower[1] - s.lower[0], SLAB_C, false, tilt);
    this.B.box(this.f, mx, lv + FLOOR_H / 2 + (rise * n) / 2 - 0.22, wy(s.upper), len, 0.15, s.upper[1] - s.upper[0], SLAB_C, false, -tilt);
    // mid landing
    this.rect([s.landing[0], this.d.stairwell[1], s.landing[1], this.d.stairwell[3]], lv + FLOOR_H / 2 - 0.15, lv + FLOOR_H / 2, TILE);
    // MS hand rails along the well (between the flights), posts every third step
    const rail = (y: number, h0: number, x0: number, x1: number) => {
      for (let i = 0; i <= n; i += 3) {
        const x = x0 + ((x1 - x0) * i) / n;
        this.rect([x - 0.02, y - 0.02, x + 0.02, y + 0.02], h0 + (i + 1) * rise, h0 + (i + 1) * rise + 0.9, MS, false);
      }
      this.B.box(this.f, (x0 + x1) / 2 - this.cx, h0 + rise + (rise * n) / 2 + 0.88, -(y - this.cy), len, 0.04, 0.04, MS, false, x1 > x0 ? tilt : -tilt);
    };
    rail(s.lower[1] - 0.03, lv, s.x0, s.x1);
    rail(s.upper[0] + 0.03, lv + FLOOR_H / 2, s.x1, s.x0);
    this.B.collider(this.f, (s.x0 + s.x1) / 2 - this.cx, lv, -((s.lower[1] + s.upper[0]) / 2 - this.cy), s.x1 - s.x0, FLOOR_H + 1, s.upper[0] - s.lower[1]);
  }

  // ------------------------------------------------------------------ facade
  private facingBrick(): void {
    const b = this.d.brick;
    const W = b.x1 - b.x0;
    const H = b.z1 - b.z0;
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 1024;
    const g = c.getContext('2d')!;
    g.fillStyle = '#d9d2c4';
    g.fillRect(0, 0, 1024, 1024);
    // 10-hole facing brick 240 x 70 with 10 mm joints: 16 courses x 4 bricks per tile of 1.0 x 1.28 m
    const bw = 1024 / 4;
    const bh = 1024 / 16;
    for (let r = 0; r < 16; r++)
      for (let k = -1; k < 5; k++) {
        const x = k * bw + (r % 2 ? bw / 2 : 0);
        const v = Math.sin(r * 12.9898 + k * 78.233) * 43758.5453;
        const t = v - Math.floor(v);
        g.fillStyle = `rgb(${168 + t * 30},${84 + t * 18},${48 + t * 12})`;
        g.fillRect(x + 4, r * bh + 4, bw - 8, bh - 8);
      }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(W / 1.0, H / 1.28);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
    const p = this.world((b.x0 + b.x1) / 2, b.y + 0.015, (b.z0 + b.z1) / 2);
    m.position.copy(p);
    m.quaternion.setFromRotationMatrix(this.f);
    m.rotateY(Math.PI); // face north (plan +y = local -z)
    m.receiveShadow = true;
    this.root.add(m);
    // name board (A-04): "Administration Building / 20 MLD SWTP"
    const s = document.createElement('canvas');
    s.width = 1024;
    s.height = 320;
    const q = s.getContext('2d')!;
    q.fillStyle = '#1d1d1d';
    q.font = 'bold 110px system-ui, sans-serif';
    q.textAlign = 'center';
    q.fillText(b.sign[0], 512, 135);
    q.fillText(b.sign[1], 512, 270);
    const st = new THREE.CanvasTexture(s);
    st.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.1), new THREE.MeshBasicMaterial({ map: st, transparent: true }));
    sign.position.copy(this.world((b.x0 + b.x1) / 2, b.y + 0.03, b.z1 - 1.6));
    sign.quaternion.copy(m.quaternion);
    this.root.add(sign);
  }

  // ------------------------------------------------------------------ fittings and furniture
  private fittings(f: { wc: [number, number, number][]; basin: [number, number, number][] } | undefined, lv: number): void {
    if (!f) return;
    for (const [x, y] of f.wc) {
      this.rect([x - 0.19, y - 0.28, x + 0.19, y + 0.28], lv, lv + 0.4, 0xf4f4f1);
      this.rect([x - 0.2, y - 0.3, x + 0.2, y - 0.12], lv + 0.4, lv + 0.8, 0xf4f4f1, false); // cistern
    }
    for (const [x, y] of f.basin) {
      this.rect([x - 0.25, y - 0.2, x + 0.25, y + 0.2], lv + 0.72, lv + 0.86, 0xf4f4f1, false);
      this.rect([x - 0.04, y - 0.04, x + 0.04, y + 0.04], lv, lv + 0.72, 0xe8e8e4, false);
    }
  }

  private meeting(lv: number): void {
    const m = this.d.furniture.meeting;
    const [x0, y0, x1, y1] = m.table;
    this.rect([x0, y0, x1, y1], lv + 0.72, lv + 0.76, 0x6b4428);
    this.rect([x0 + 0.3, (y0 + y1) / 2 - 0.25, x1 - 0.3, (y0 + y1) / 2 + 0.25], lv, lv + 0.72, 0x5a3820);
    for (const [x, y] of m.chairs) this.chair(x, y, lv, 0x2b2f36);
  }

  // ------------------------------------------------------------------ room fit-out (plans A-01 .. A-03: the rooms they name)
  /** Office desk (1.4 x 0.7) with its chair behind and two visitor chairs in front; `face` +1 = the user sits at +y. */
  private desk(x: number, y: number, lv: number, face: number): void {
    this.rect([x - 0.7, y - 0.35, x + 0.7, y + 0.35], lv + 0.72, lv + 0.76, WOOD);
    this.rect([x - 0.65, y - 0.3, x - 0.25, y + 0.3], lv, lv + 0.72, WOOD); // drawer pedestal
    this.rect([x + 0.6, y - 0.3, x + 0.65, y + 0.3], lv, lv + 0.72, WOOD, false);
    this.rect([x - 0.25, y - 0.2, x + 0.25, y - 0.15], lv + 0.76, lv + 1.1, GRILL, false); // monitor
    this.chair(x, y + face * 0.6, lv, 0x2b2f36);
    for (const dx of [-0.35, 0.35]) this.chair(x + dx, y - face * 0.75, lv, 0x2b2f36);
  }

  /** Steel almirah (file cabinet) against a wall. */
  private almirah(r: Rect | number[], lv: number): void {
    this.rect(r, lv, lv + 1.95, STEEL);
  }

  private interiors(L: Record<string, number>): void {
    const g = L.ground;
    const BENCH = 0x2d3035; // epoxy resin bench tops
    const CAB = 0xe4e3dc; // bench cabinets
    // --- ground floor: laboratory (6.7 x 10.8): wall benches with base cabinets along the west and north walls, an island
    // bench with a reagent shelf, two sinks, the fume hood in the north-east corner, lab stools
    const bench = (r: number[]) => {
      this.rect(r, g, g + 0.85, CAB);
      this.rect([r[0] - 0.02, r[1] - 0.02, r[2] + 0.02, r[3] + 0.02], g + 0.85, g + 0.9, BENCH);
    };
    bench([0.03, 0.6, 0.78, 10.05]);
    bench([0.78, 10.05, 4.2, 10.8]);
    bench([2.6, 3.2, 3.9, 8.0]);
    this.rect([3.15, 3.3, 3.35, 7.9], g + 0.9, g + 1.75, STEEL, false); // reagent shelf on the island
    this.rect([3.0, 3.3, 3.5, 7.9], g + 1.3, g + 1.33, STEEL, false);
    this.rect([3.0, 3.3, 3.5, 7.9], g + 1.72, g + 1.75, STEEL, false);
    for (const y of [2.6, 8.6]) this.rect([0.15, y - 0.25, 0.6, y + 0.25], g + 0.86, g + 0.91, GRILL, false); // sinks
    for (const y of [2.6, 8.6]) this.rect([0.12, y - 0.02, 0.16, y + 0.02], g + 0.9, g + 1.25, STEEL, false); // taps
    this.rect([4.6, 10.0, 6.6, 10.8], g, g + 2.3, CAB); // fume hood
    this.rect([4.65, 9.98, 6.55, 10.0], g + 0.95, g + 1.8, GRILL, false); // its sash
    for (const y of [4.0, 5.5, 7.0]) this.chair(2.25, y, g, 0x2b2f36);
    this.almirah([5.9, 0.1, 6.65, 0.6], g); // chemicals cupboard
    // micro biologist / chemist room (3.5 x 3.5): bench along the east wall, a desk, a refrigerator / incubator
    this.rect([9.65, 5.0, 10.32, 8.1], g, g + 0.85, CAB);
    this.rect([9.63, 4.98, 10.32, 8.12], g + 0.85, g + 0.9, BENCH);
    this.rect([9.75, 5.1, 10.25, 5.7], g + 0.9, g + 1.4, 0xf2f2ee, false); // incubator
    this.desk(7.9, 7.0, g, -1);
    this.rect([8.9, 7.55, 9.55, 8.2], g, g + 1.7, 0xf2f2ee); // refrigerator
    // prayer room: prayer mats in two rows, a shelf
    for (const y of [9.0, 10.0]) for (const x of [7.3, 8.1, 8.9, 9.7]) this.rect([x - 0.33, y - 0.55, x + 0.33, y + 0.55], g, g + 0.012, 0x2e6b3a, false);
    this.rect([6.9, 10.4, 7.4, 10.85], g, g + 1.2, WOOD);
    // dress rooms: lockers and a bench each
    this.rect([7.95, 1.8, 8.5, 2.98], g, g + 1.8, STEEL);
    this.rect([8.65, 1.8, 9.2, 2.98], g, g + 1.8, STEEL);
    this.rect([7.0, 2.6, 7.5, 2.95], g, g + 0.45, WOOD, false);
    this.rect([9.8, 2.6, 10.3, 2.95], g, g + 0.45, WOOD, false);
    // office rooms in the A-B / 1-3 bay (ground, 1st floor officer room, 2nd floor): desk by the window, almirah, a side rack
    for (const lv of [g, L.first, L.second]) {
      this.desk(15.6, 3.2, lv, 1);
      this.almirah([16.65, 4.35, 17.3, 5.08], lv);
      this.rect([13.0, 1.55, 14.0, 1.95], lv, lv + 1.1, WOOD); // side rack
    }
    // --- 1st floor office room (7.58 .. 10.32 x 6.8 .. 10.88): a desk by the window and an almirah
    this.desk(9.3, 9.4, L.first, 1);
    this.almirah([7.7, 10.3, 8.35, 10.85], L.first);
    // --- 2nd floor conference room (10.4 x 10.8): long table with 18 chairs, the projector screen on the north wall
    const s2 = L.second;
    this.rect([2.6, 3.6, 7.4, 7.2], s2 + 0.72, s2 + 0.77, WOOD);
    this.rect([3.0, 5.15, 7.0, 5.65], s2, s2 + 0.72, 0x5a3820);
    for (let i = 0; i < 7; i++) {
      const x = 3.0 + i * 0.67;
      this.chair(x, 3.15, s2, 0x2b2f36);
      this.chair(x, 7.65, s2, 0x2b2f36);
    }
    for (const y of [4.6, 6.2]) {
      this.chair(2.15, y, s2, 0x2b2f36);
      this.chair(7.85, y, s2, 0x2b2f36);
    }
    this.rect([4.6, 10.74, 6.7, 10.78], s2 + 0.9, s2 + 2.4, 0xf4f4f0, false); // screen on the north wall
    this.rect([4.6, 5.3, 5.4, 5.5], s2 + 2.85, s2 + 2.95, GRILL, false); // ceiling projector
  }

  private chair(x: number, y: number, lv: number, color: number): void {
    this.rect([x - 0.24, y - 0.24, x + 0.24, y + 0.24], lv + 0.42, lv + 0.5, color, false);
    this.rect([x - 0.03, y - 0.03, x + 0.03, y + 0.03], lv, lv + 0.42, 0x444a52, false);
    this.rect([x - 0.26, y - 0.26, x + 0.26, y + 0.26], lv, lv + 0.05, 0x444a52, false);
  }

  /**
   * SCADA room (1st floor): eight operator workstations Pc-1 (two monitors each, PC, keyboard, mouse, task chair), the video
   * wall (2 x 3 55" panels) on the north wall, SCADA server and network racks, UPS with battery bank, PLC / RTU master and
   * communication panels, printer, split air conditioners, CO2 extinguisher, wall clock.
   */
  private scadaRoom(lv: number): void {
    const s = this.d.furniture.scada;
    const scr: [THREE.Vector3, number, number, THREE.Quaternion, THREE.Texture, [number, number, number, number]?][] = [];
    const face = (deg: number) => {
      // operator looking at `deg` (0 = plan north, 90 = east): the screen faces back at him (plane normal +z local = plan south)
      const q = new THREE.Quaternion().setFromRotationMatrix(this.f);
      return q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (-deg * Math.PI) / 180));
    };
    let k = 0;
    for (const [x0, y0, x1, y1, look] of s.desks) {
      this.scadaDesks.push(this.world((x0 + x1) / 2, (y0 + y1) / 2, lv + 1.0));
      this.rect([x0, y0, x1, y1], lv + 0.72, lv + 0.75, 0xd8d2c6);
      this.rect([x0 + 0.03, y0 + 0.03, x1 - 0.03, y1 - 0.03], lv, lv + 0.72, 0x9a9488);
      const north = look === 0; // the operator looks north: monitors at the north edge of the desk
      const my = north ? y1 - 0.12 : y0 + 0.12;
      const oy = north ? y0 - 0.35 : y1 + 0.35;
      const W = x1 - x0;
      const nm = W > 1.2 ? 3 : 2;
      for (let i = 0; i < nm; i++) {
        const mx = x0 + (W * (i + 0.5)) / nm;
        this.rect([mx - 0.03, my - 0.03, mx + 0.03, my + 0.03], lv + 0.75, lv + 0.95, 0x222428, false);
        this.rect([mx - 0.28, my - 0.02, mx + 0.28, my + 0.02], lv + 0.95, lv + 1.29, 0x16181b, false);
        const tex = [this.scada.overview, this.scada.trend, this.scada.alarms][(k + i) % 3];
        scr.push([this.world(mx, my + (north ? -0.025 : 0.025), lv + 1.12), 0.53, 0.31, face(look), tex]);
      }
      k++;
      // keyboard, mouse, PC under the desk, chair
      const kx = (x0 + x1) / 2;
      const ky = north ? y0 + 0.2 : y1 - 0.2;
      this.rect([kx - 0.22, ky - 0.07, kx + 0.22, ky + 0.07], lv + 0.75, lv + 0.77, 0x1c1e21, false);
      this.rect([kx + 0.3, ky - 0.04, kx + 0.36, ky + 0.04], lv + 0.75, lv + 0.77, 0x1c1e21, false);
      this.rect([x1 - 0.25, (y0 + y1) / 2 - 0.1, x1 - 0.05, (y0 + y1) / 2 + 0.1], lv, lv + 0.45, 0x2a2d31, false);
      this.chair(kx, oy, lv, 0x1f3550);
    }
    // video wall: 3 x 2 panels of 1.23 x 0.70 m on a frame, the overview spread over them
    const [vx0, vx1, vy] = s.videoWall;
    const pw = (vx1 - vx0) / 3;
    this.rect([vx0, vy - 0.06, vx1, vy], lv + 0.9, lv + 2.45, 0x101214, false);
    this.rect([vx0, vy - 0.5, vx1, vy], lv, lv + 0.8, 0x3a3d42); // media console
    for (let r = 0; r < 2; r++)
      for (let c = 0; c < 3; c++) {
        const p = this.world(vx0 + pw * (c + 0.5), vy - 0.065, lv + 0.95 + 0.375 + (1 - r) * 0.75);
        scr.push([p, pw - 0.02, 0.73, face(0), this.scada.wall, [c / 3, (1 - r) / 2, 1 / 3, 1 / 2]]);
      }
    for (const [x0, y0, x1, y1] of s.racks) {
      this.rect([x0, y0, x1, y1], lv, lv + 2.0, 0x1b1d20);
      // blinking LEDs are drawn by the screens texture strip on the front door
      scr.push([this.world(x0 - 0.002, (y0 + y1) / 2, lv + 1.2), y1 - y0 - 0.1, 1.5, face(90), this.scada.rack]);
    }
    for (const [x0, y0, x1, y1] of s.ups) this.rect([x0, y0, x1, y1], lv, lv + 1.6, 0x2c3035);
    for (const [x0, y0, x1, y1] of s.panels) {
      this.rect([x0, y0, x1, y1], lv + 0.1, lv + 2.1, 0xc9ccc4);
      this.rect([x0, y0, x1, y1], lv, lv + 0.1, 0x3b3e42); // plinth
      scr.push([this.world(x1 + 0.002, (y0 + y1) / 2, lv + 1.5), 0.32, 0.2, face(270), this.scada.hmiSmall]);
    }
    const [px0, py0, px1, py1] = s.printer;
    this.rect([px0, py0, px1, py1], lv + 0.7, lv + 0.74, 0xd8d2c6);
    this.rect([px0 + 0.05, py0 + 0.05, px1 - 0.05, py1 - 0.05], lv, lv + 0.7, 0x9a9488);
    this.rect([px0 + 0.2, py0 + 0.1, px0 + 0.7, py1 - 0.1], lv + 0.74, lv + 1.0, 0xe9e9e6, false);
    for (const [x, y] of s.ac) this.rect([x - 0.45, y, x + 0.45, y + 0.22], lv + 2.45, lv + 2.75, 0xf3f3f1, false);
    this.rect([8.55, 4.82, 8.7, 4.95], lv, lv + 0.6, 0xb8262b, false); // CO2 extinguisher
    scr.push([this.world((vx0 + vx1) / 2, vy - 0.02, lv + 2.75), 0.32, 0.32, face(0), this.scada.clock]);
    for (const [p, w, h, q, tex, uv] of scr) {
      const g = new THREE.PlaneGeometry(w, h);
      if (uv) {
        const a = g.attributes.uv;
        for (let i = 0; i < a.count; i++) a.setXY(i, uv[0] + a.getX(i) * uv[2], uv[1] + a.getY(i) * uv[3]);
      }
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      m.position.copy(p);
      m.quaternion.copy(q);
      this.root.add(m);
    }
  }

  // ------------------------------------------------------------------ electrical (AE-01 / 03 / 07)
  /** Tube lights, fans, wall lights and switch boards of the three floors on the lighting circuits (one per switch board). */
  wire(net: SiteLights): void {
    const e = this.d.electrical;
    if (!e) return;
    const T = this.d.slab;
    const short = { ground: 'GF', first: '1F', second: '2F' } as const;
    for (const k of ['ground', 'first', 'second'] as const) {
      const fl = e[k];
      const lv = this.d.levels[k];
      const ceil = lv + FLOOR_H - T;
      const X = (x: number) => x - this.cx;
      const Z = (y: number) => -(y - this.cy);
      const room = (b: number) => (this.d.floors[k].rooms.find((r) => Math.hypot(r[1] - fl.boards[b][0], r[2] - fl.boards[b][1]) < 4)?.[0] ?? '');
      const ids = fl.boards.map((b, i) => {
        const c = net.circuit(`Admin ${short[k]} ${b[4]}${room(i) ? ' · ' + room(i) : ''}`, null);
        net.circuits[c].pos = net.board(this.f, X(b[0]), lv + 1.35, Z(b[1]), b[2], -b[3], c);
        return c;
      });
      // distribution boards: a steel box, no switching here
      for (const b of fl.db) net.box(this.f, X(b[0]) + b[2] * 0.08, lv + 1.2, Z(b[1]) - b[3] * 0.08, b[2] ? 0.16 : 0.5, 0.7, b[3] ? 0.16 : 0.5, 0x7d858c);
      for (const [x, y, a, b] of fl.tubes) net.tube(this.f, X(x), ceil, Z(y), a === 'x' ? 'x' : 'z', ids[b] ?? net.photocell);
      for (const [x, y, b] of fl.fans) net.fan(this.f, X(x), ceil, Z(y), ids[b] ?? net.photocell);
      for (const [x, y, nx, ny, b] of fl.wall) net.bulkhead(this.f, X(x), b < 0 ? lv + 2.6 : lv + 2.3, Z(y), nx, -ny, b < 0 ? net.photocell : ids[b]);
    }
  }

  // ------------------------------------------------------------------ runtime
  /** Doors open (about 1 s) for anybody within 1.6 m (absolute positions), and close again; shut doors block the way. */
  update(dt: number, near: THREE.Vector3[], time: number): void {
    for (const d of this.doors) {
      const want = near.some((p) => Math.abs(p.y - d.y - 1) < 2 && Math.hypot(p.x - d.x, p.z - d.z) < 1.6) ? 1 : 0;
      d.f = want > d.f ? Math.min(1, d.f + dt / 1.0) : Math.max(0, d.f - dt / 1.4);
      const e = d.f * d.f * (3 - 2 * d.f);
      for (const l of d.leaves) {
        if (l.kind === 'swing') {
          const a = l.base.x + ((l.open as THREE.Euler).y - l.base.x) * e;
          l.pivot.rotation.set(0, 0, 0);
          l.pivot.quaternion.setFromRotationMatrix(this.f).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a));
        } else l.pivot.position.lerpVectors(l.base, l.open as THREE.Vector3, e);
      }
      d.collider.setEnabled(d.f < 0.3);
    }
    this.scada.update(time);
  }
}

/** Rectangle a minus rectangle b, as up to four rectangles. */
function subtract(a: Rect, b: Rect): Rect[] {
  const [ax0, ay0, ax1, ay1] = a;
  const [bx0, by0, bx1, by1] = b;
  if (bx0 >= ax1 || bx1 <= ax0 || by0 >= ay1 || by1 <= ay0) return [a];
  const out: Rect[] = [];
  if (by0 > ay0) out.push([ax0, ay0, ax1, by0]);
  if (by1 < ay1) out.push([ax0, by1, ax1, ay1]);
  const y0 = Math.max(ay0, by0);
  const y1 = Math.min(ay1, by1);
  if (bx0 > ax0) out.push([ax0, y0, bx0, y1]);
  if (bx1 < ax1) out.push([bx1, y0, ax1, y1]);
  return out;
}
