import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { Batch } from './SiteIntake';
import type { SiteWtp, WtpStructure } from './SiteWtp';

/**
 * Warehouse of the Afil Gate WTP, from KWSP2-AFI-WTP-WAR-A-01 and WAR-S-01 .. S-09 (PDF p245-254):
 *  - 20.0 x 15.0 m (grids 1-5 @ 5.0 m, A-D @ 5.0 m), plinth +300 over the finished ground, 75 BFS + 50 CC floor on sand filling;
 *  - steel portal frames on every grid: columns 400 x 300 x 16 x 10 I (SC1) on A and D with concrete jacketing at the foot,
 *    rafters 400 x 200 x 10 x 6 I (R1), eave +4.75, ridge +7.25 (2.50 rise) along the middle of the 15 m span;
 *  - purlins 75 x 75 x 10 angles about 500 c/c, roof bracing rods in the end bays, zinc-aluminium coloured sheet with sky-light
 *    sheets (side elevation), the gables and the band above the walls in the same sheet;
 *  - 125 / 114 mm hollow brick walls plastered both sides up to the lintel band (+2.85), 250 x 250 brick columns on grids B / C
 *    of the end walls, ten aluminium sliding windows W1 2.00 x 1.20 (sill +1.50), a 3.60 x 2.70 roller shutter in the west end
 *    wall between B and C, and the ramp (3.50 slope + 2.00 landing, 5.0 m wide) in front of it.
 * The roller shutter rolls up when somebody comes near.
 * Plan frame: X along the 20 m (grid 1 -> 5), Y along the 15 m (D -> A); the ramp side (grid 1) faces the warehouse shade.
 */

const LEN = 20;
const SPAN = 15;
const PL = 0.3; // plinth over the finished ground level
const EAVE = 4.75;
const RIDGE = 7.25;
const BAND = 2.85; // top of brick (lintel band) above the plinth
const PLASTER = 0xe8e1d2;
const PLINTH = 0xa8a294;
const FLOOR = 0xb9b6ae;
const STEEL = 0x6f7f8c;
const JACKET = 0xb5b0a4;
const ALU = 0xc4c8cc;
const BRICK_COL = 0xd9d2c2;

interface Opening {
  a0: number;
  a1: number;
  y0: number;
  y1: number;
}

export class SiteWarehouse {
  readonly root = new THREE.Group();
  private B: Batch;
  private F: THREE.Matrix4;
  private shutter!: { mesh: THREE.Mesh; drum: THREE.Vector3; f: number; collider: { setEnabled(on: boolean): void } };
  private sheetTex: THREE.CanvasTexture;
  private glass = new THREE.MeshStandardMaterial({ color: 0x9fb8c4, metalness: 0.1, roughness: 0.08, transparent: true, opacity: 0.45 });

  constructor(s: WtpStructure, physics: PhysicsWorld, site: SiteWtp, pad: number) {
    this.root.name = 'warehouse';
    const body = physics.world.createRigidBody(physics.RAPIER.RigidBodyDesc.fixed());
    this.B = new Batch(physics, body);
    // structure frame turned half a turn (plan X runs against the layout's w axis: the ramp, grid 1, is at the shade side),
    // then moved so the plan origin (grid 1 / D) is at the corner
    this.F = new THREE.Matrix4()
      .compose(new THREE.Vector3(s.x, pad, s.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw + Math.PI), new THREE.Vector3(1, 1, 1))
      .multiply(new THREE.Matrix4().makeTranslation(-LEN / 2, 0, -SPAN / 2));
    this.sheetTex = sheetTexture();

    this.floor();
    this.walls(physics, body);
    this.frames();
    this.roof();
    this.ramp();
    this.B.finish(this.root);
    const top = this.at(LEN / 2, SPAN / 2, RIDGE + PL + 2);
    site.label('Warehouse', top.x, top.y, top.z);
  }

  /** Plan point (x along the 20 m, y along the 15 m, h above the finished ground) in WTP root coordinates. */
  private at(x: number, y: number, h: number): THREE.Vector3 {
    return new THREE.Vector3(x, h, y).applyMatrix4(this.F);
  }

  private box(x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, color: number, solid = true): void {
    this.B.box(this.F, (x0 + x1) / 2, h0, (y0 + y1) / 2, x1 - x0, h1 - h0, y1 - y0, color, solid);
  }

  /** A box from plan point a to b (centre line), `w` wide (horizontal, across) and `t` thick (the other way). */
  private bar(a: THREE.Vector3, b: THREE.Vector3, w: number, t: number, color: number, up = new THREE.Vector3(0, 1, 0)): void {
    const L = a.distanceTo(b);
    const g = new THREE.BoxGeometry(w, t, L);
    const m = new THREE.Matrix4().lookAt(a, b, up);
    m.setPosition(a.clone().add(b).multiplyScalar(0.5));
    g.applyMatrix4(m).applyMatrix4(this.F);
    this.B.mesh(g, color);
  }

  /** I section from a to b: depth along `up` (projected), flanges `bf` wide, `tf` / `tw` thick. */
  private ibeam(a: THREE.Vector3, b: THREE.Vector3, depth: number, bf: number, tf: number, tw: number, up: THREE.Vector3): void {
    const ax = b.clone().sub(a).normalize();
    const n = up.clone().sub(ax.clone().multiplyScalar(up.dot(ax))).normalize(); // depth direction
    const off = n.clone().multiplyScalar(depth / 2 - tf / 2);
    const side = new THREE.Vector3().crossVectors(ax, n);
    // lookAt(a, b, up) puts the box's local y along `up` (projected): flanges are wide across (x), thin along y
    this.bar(a.clone().add(off), b.clone().add(off), bf, tf, STEEL, n);
    this.bar(a.clone().sub(off), b.clone().sub(off), bf, tf, STEEL, n);
    this.bar(a, b, tw, depth - 2 * tf, STEEL, n);
    void side;
  }

  // ------------------------------------------------------------------ floor, plinth
  private floor(): void {
    // plinth (250 out from the wall line) and the floor
    this.box(-0.25, -0.25, LEN + 0.25, SPAN + 0.25, -0.05, PL - 0.02, PLINTH);
    this.box(0.06, 0.06, LEN - 0.06, SPAN - 0.06, PL - 0.02, PL, FLOOR, false);
  }

  // ------------------------------------------------------------------ walls, windows, shutter
  private walls(physics: PhysicsWorld, body: ReturnType<PhysicsWorld['world']['createRigidBody']>): void {
    const T = 0.125;
    const H0 = PL;
    const H1 = PL + BAND;
    const W = (a0: number, a1: number): Opening => ({ a0, a1, y0: PL + 1.5, y1: PL + 2.7 });
    // long walls (A at y = 15, D at y = 0): W1 between grids 2-3 and 3-4 (S-01)
    const long = [W(6.364, 8.364), W(11.375, 13.375)];
    // west end (grid 1): W1 next to A and D, the roller shutter between B and C; east end (grid 5): three W1
    const shutter: Opening = { a0: 5.7, a1: 9.3, y0: PL, y1: PL + 2.7 };
    const west = [W(1.875, 3.875), shutter, W(10.95, 12.95)];
    const east = [W(1.875, 3.875), W(6.5, 8.5), W(10.95, 12.95)];
    const runs: { axis: 'x' | 'y'; c: number; a0: number; a1: number; holes: Opening[]; out: number }[] = [
      { axis: 'x', c: SPAN, a0: 0, a1: LEN, holes: long, out: 1 },
      { axis: 'x', c: 0, a0: 0, a1: LEN, holes: long, out: -1 },
      { axis: 'y', c: 0, a0: 0, a1: SPAN, holes: west, out: -1 },
      { axis: 'y', c: LEN, a0: 0, a1: SPAN, holes: east, out: 1 },
    ];
    for (const r of runs) {
      const cc = r.c - (r.out * T) / 2; // the wall stands inside the grid line, its outer face on it
      const put = (a0: number, a1: number, y0: number, y1: number, color = PLASTER) => {
        if (r.axis === 'x') this.box(a0, cc - T / 2, a1, cc + T / 2, y0, y1, color);
        else this.box(cc - T / 2, a0, cc + T / 2, a1, y0, y1, color);
      };
      // brick up to the band, minus the openings
      let a = r.a0;
      const hs = [...r.holes].sort((p, q) => p.a0 - q.a0);
      for (const h of hs) {
        put(a, h.a0, H0, H1);
        put(h.a0, h.a1, H0, h.y0); // sill wall (none under the shutter)
        put(h.a0, h.a1, h.y1, H1); // lintel
        a = h.a1;
      }
      put(a, r.a1, H0, H1);
      // lintel band / sun shade (WAR-S-05): a 75 projection over the windows
      for (const h of hs) {
        if (h === shutter) continue;
        const o = r.out;
        if (r.axis === 'x') this.box(h.a0 - 0.15, Math.min(r.c, r.c + o * 0.45), h.a1 + 0.15, Math.max(r.c, r.c + o * 0.45), h.y1 + 0.05, h.y1 + 0.13, PLASTER, false);
        else this.box(Math.min(r.c, r.c + o * 0.45), h.a0 - 0.15, Math.max(r.c, r.c + o * 0.45), h.a1 + 0.15, h.y1 + 0.05, h.y1 + 0.13, PLASTER, false);
        this.window(r.axis, cc, h, o);
      }
      // the sheet cladding from the band to the eave (long walls) / to the rafters (gables)
      this.cladding(r.axis, r.c, r.out);
    }
    // 250 x 250 brick columns on B / C of both end walls (S-01)
    for (const x of [0, LEN]) for (const y of [5, 10]) this.box(x - 0.125, y - 0.125, x + 0.125, y + 0.125, PL, PL + BAND, BRICK_COL);
    this.rollerShutter(shutter, physics, body);
  }

  /** Aluminium sliding window W1: outer frame, two sashes (one slid half open), glass. */
  private window(axis: 'x' | 'y', cc: number, h: Opening, out: number): void {
    const fr = 0.05;
    const L = h.a1 - h.a0;
    const piece = (a0: number, a1: number, y0: number, y1: number, off: number, t: number, color: number) => {
      if (axis === 'x') this.box(a0, cc + off - t / 2, a1, cc + off + t / 2, y0, y1, color, false);
      else this.box(cc + off - t / 2, a0, cc + off + t / 2, a1, y0, y1, color, false);
    };
    piece(h.a0, h.a1, h.y0, h.y0 + fr, 0, 0.1, ALU);
    piece(h.a0, h.a1, h.y1 - fr, h.y1, 0, 0.1, ALU);
    piece(h.a0, h.a0 + fr, h.y0, h.y1, 0, 0.1, ALU);
    piece(h.a1 - fr, h.a1, h.y0, h.y1, 0, 0.1, ALU);
    // two sashes on two tracks: the outer one at the left, the inner one slid a little
    const sw = L / 2 + 0.03;
    const sashes: [number, number, number][] = [[h.a0 + fr, h.a0 + fr + sw, out * 0.02], [h.a1 - fr - sw - 0.25, h.a1 - fr - 0.25, -out * 0.02]];
    for (const [s0, s1, off] of sashes) {
      piece(s0, s1, h.y0 + fr, h.y0 + fr + 0.04, off, 0.03, ALU);
      piece(s0, s1, h.y1 - fr - 0.04, h.y1 - fr, off, 0.03, ALU);
      piece(s0, s0 + 0.04, h.y0 + fr, h.y1 - fr, off, 0.03, ALU);
      piece(s1 - 0.04, s1, h.y0 + fr, h.y1 - fr, off, 0.03, ALU);
      const g = new THREE.PlaneGeometry(s1 - s0 - 0.08, h.y1 - h.y0 - 2 * fr - 0.08);
      const p = axis === 'x' ? this.at((s0 + s1) / 2, cc + off, (h.y0 + h.y1) / 2) : this.at(cc + off, (s0 + s1) / 2, (h.y0 + h.y1) / 2);
      const m = new THREE.Mesh(g, this.glass);
      m.position.copy(p);
      m.quaternion.setFromRotationMatrix(this.F);
      if (axis === 'y') m.rotateY(Math.PI / 2);
      this.root.add(m);
    }
  }

  /** Zinc-aluminium coloured sheet on the wall line: the long walls from the band up to the eave, the gables up to the rafters. */
  private cladding(axis: 'x' | 'y', c: number, out: number): void {
    const y0 = PL + BAND;
    const pos: number[] = [];
    const uv: number[] = [];
    const quad = (pts: [number, number, number][], uvs: [number, number][]) => {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const v = this.at(...pts[i]);
        pos.push(v.x, v.y, v.z);
        uv.push(...uvs[i]);
      }
    };
    const o = out * 0.06;
    if (axis === 'x') {
      const y = c + o;
      quad([[-0.1, y, y0], [LEN + 0.1, y, y0], [LEN + 0.1, y, PL + EAVE], [-0.1, y, PL + EAVE]], [[0, 0], [LEN / 0.76, 0], [LEN / 0.76, 1], [0, 1]]);
    } else {
      const x = c + o;
      // band up to the eave, then the gable triangle to the ridge
      quad([[x, -0.1, y0], [x, SPAN + 0.1, y0], [x, SPAN + 0.1, PL + EAVE], [x, -0.1, PL + EAVE]], [[0, 0], [SPAN / 0.76, 0], [SPAN / 0.76, 1], [0, 1]]);
      const v0 = this.at(x, -0.1, PL + EAVE);
      const v1 = this.at(x, SPAN + 0.1, PL + EAVE);
      const v2 = this.at(x, SPAN / 2, PL + RIDGE);
      pos.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
      uv.push(0, 0, SPAN / 0.76, 0, SPAN / 1.52, 1.3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: this.sheetTex, color: 0xd6dde2, side: THREE.DoubleSide }));
    m.castShadow = true;
    m.receiveShadow = true;
    this.root.add(m);
  }

  /** Roller shutter 3.60 x 2.70 (front elevation): slats rolling into a drum over the opening, guides both sides. */
  private rollerShutter(o: Opening, physics: PhysicsWorld, body: ReturnType<PhysicsWorld['world']['createRigidBody']>): void {
    const x = -0.09; // just outside the west wall
    const W = o.a1 - o.a0;
    const H = o.y1 - o.y0;
    // guides and the drum box
    this.box(x - 0.05, o.a0 - 0.08, x + 0.05, o.a0, o.y0, o.y1 + 0.3, STEEL, false);
    this.box(x - 0.05, o.a1, x + 0.05, o.a1 + 0.08, o.y0, o.y1 + 0.3, STEEL, false);
    this.box(x - 0.2, o.a0 - 0.08, x + 0.06, o.a1 + 0.08, o.y1, o.y1 + 0.32, 0x7d8a93, false);
    const tex = this.sheetTex.clone();
    tex.needsUpdate = true;
    tex.repeat.set(1, 1);
    const g = new THREE.PlaneGeometry(W, H);
    g.translate(0, -H / 2, 0); // hangs from the drum
    const uvA = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uvA.count; i++) uvA.setXY(i, uvA.getY(i) * H / 0.1, uvA.getX(i)); // slats run across
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex, color: 0xb9c2c8, side: THREE.DoubleSide }));
    mesh.position.copy(this.at(x, (o.a0 + o.a1) / 2, o.y1));
    mesh.quaternion.setFromRotationMatrix(this.F).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2));
    this.root.add(mesh);
    const c = this.at(x, (o.a0 + o.a1) / 2, o.y0 + H / 2);
    const q = new THREE.Quaternion().setFromRotationMatrix(this.F);
    const R = physics.RAPIER;
    const col = physics.world.createCollider(R.ColliderDesc.cuboid(0.05, H / 2, W / 2).setTranslation(c.x, c.y, c.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }), body);
    this.shutter = { mesh, drum: this.at(x, (o.a0 + o.a1) / 2, o.y1 + 0.16), f: 0, collider: col };
  }

  // ------------------------------------------------------------------ steel frames, purlins, bracing
  private frames(): void {
    const up = new THREE.Vector3(0, 1, 0);
    const ridgeY = SPAN / 2;
    for (let i = 0; i <= 4; i++) {
      const x = i * 5;
      // columns SC1 400 x 300 on A and D: the 400 depth across the span, foot in a concrete jacket (S-01)
      for (const [y, inward] of [[0.2, 1], [SPAN - 0.2, -1]] as const) {
        this.box(x - 0.25, y - 0.25, x + 0.25, y + 0.25, PL, PL + 0.9, JACKET);
        this.ibeam(new THREE.Vector3(x, PL + 0.9, y), new THREE.Vector3(x, PL + EAVE, y), 0.4, 0.3, 0.016, 0.01, new THREE.Vector3(0, 0, inward));
      }
      // rafters R1 400 x 200 from the column heads to the ridge (haunched at the eave)
      for (const y of [0.2, SPAN - 0.2]) {
        this.ibeam(new THREE.Vector3(x, PL + EAVE - 0.2, y), new THREE.Vector3(x, PL + RIDGE - 0.2, ridgeY), 0.4, 0.2, 0.01, 0.006, up);
        // haunch plate
        this.bar(new THREE.Vector3(x, PL + EAVE - 0.6, y), new THREE.Vector3(x, PL + EAVE - 0.2, y + (y < ridgeY ? 0.8 : -0.8)), 0.012, 0.35, STEEL);
      }
      // apex plate
      this.box(x - 0.11, ridgeY - 0.25, x + 0.11, ridgeY + 0.25, PL + RIDGE - 0.45, PL + RIDGE - 0.02, STEEL, false);
    }
    // purlins 75 x 75 angles about 500 c/c on each slope (S-08), from gable to gable
    const slope = Math.hypot(SPAN / 2, RIDGE - EAVE);
    const n = Math.round(slope / 0.5);
    for (const side of [0, 1]) {
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const y = side ? SPAN - 0.2 - t * (SPAN / 2 - 0.2) : 0.2 + t * (SPAN / 2 - 0.2);
        const h = PL + EAVE + t * (RIDGE - EAVE) + 0.02;
        this.box(-0.3, y - 0.0375, LEN + 0.3, y + 0.0375, h, h + 0.075, STEEL, false);
      }
    }
    // roof bracing rods (WAR-S-07): X in both end bays on each slope, and the eave ties
    for (const [x0, x1] of [[0, 5], [15, 20]]) {
      for (const side of [0, 1]) {
        const ya = side ? SPAN - 0.2 : 0.2;
        const ha = PL + EAVE - 0.05;
        const hb = PL + RIDGE - 0.05;
        const a = new THREE.Vector3(x0, ha, ya);
        const b = new THREE.Vector3(x1, hb, ridgeY);
        const c = new THREE.Vector3(x1, ha, ya);
        const d = new THREE.Vector3(x0, hb, ridgeY);
        this.bar(a, b, 0.025, 0.025, STEEL);
        this.bar(c, d, 0.025, 0.025, STEEL);
      }
    }
    for (const y of [0.2, SPAN - 0.2]) this.bar(new THREE.Vector3(0, PL + EAVE, y), new THREE.Vector3(LEN, PL + EAVE, y), 0.1, 0.1, STEEL);
    // ridge
    this.bar(new THREE.Vector3(0, PL + RIDGE, ridgeY), new THREE.Vector3(LEN, PL + RIDGE, ridgeY), 0.12, 0.12, STEEL);
  }

  // ------------------------------------------------------------------ roof sheet with sky lights
  private roof(): void {
    const over = 0.45;
    const ridgeY = SPAN / 2;
    const top = PL + RIDGE + 0.13;
    const eave = PL + EAVE + 0.13;
    // the eaves stick out `over` past the walls, along the slope
    const dy = ridgeY + over;
    const dh = ((RIDGE - EAVE) * over) / ridgeY;
    const pos: number[] = [];
    const uv: number[] = [];
    const sky: [number, number, number, number][] = [];
    for (const side of [0, 1]) {
      const yE = side ? SPAN + over : -over;
      const pts: [number, number, number][] = [[-over, yE, eave - dh], [LEN + over, yE, eave - dh], [LEN + over, ridgeY, top], [-over, ridgeY, top]];
      for (const i of side ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) {
        const v = this.at(...pts[i]);
        pos.push(v.x, v.y, v.z);
        const u = i === 0 || i === 3 ? 0 : (LEN + 2 * over) / 0.76;
        uv.push(u, i < 2 ? 0 : 1);
      }
      // sky lights (side elevation): one panel in the middle of each bay, the lower half of the slope
      for (let b = 0; b < 4; b++) sky.push([b * 5 + 1.6, b * 5 + 3.4, side, 0]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ map: this.sheetTex, color: 0x8fa8b8, side: THREE.DoubleSide });
    const m = new THREE.Mesh(g, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    this.root.add(m);
    // sky-light sheets: translucent panels just over the roof sheet
    const skyMat = new THREE.MeshStandardMaterial({ color: 0xeef4f2, transparent: true, opacity: 0.75, roughness: 0.4, side: THREE.DoubleSide, emissive: 0x444a48 });
    for (const [x0, x1, side] of sky) {
      const t0 = 0.25;
      const t1 = 0.65;
      const yA = side ? SPAN + over - t0 * dy : -over + t0 * dy;
      const yB = side ? SPAN + over - t1 * dy : -over + t1 * dy;
      const hA = eave - dh + t0 * (top - eave + dh) + 0.02;
      const hB = eave - dh + t1 * (top - eave + dh) + 0.02;
      const q = [this.at(x0, yA, hA), this.at(x1, yA, hA), this.at(x1, yB, hB), this.at(x0, yB, hB)];
      const gg = new THREE.BufferGeometry().setFromPoints([q[0], q[1], q[2], q[0], q[2], q[3]]);
      gg.computeVertexNormals();
      this.root.add(new THREE.Mesh(gg, skyMat));
    }
    // gutters along both eaves
    for (const side of [0, 1]) {
      const y = side ? SPAN + over + 0.08 : -over - 0.08;
      this.box(-over, y - 0.08, LEN + over, y + 0.08, eave - dh - 0.15, eave - dh - 0.02, 0x9aa4ab, false);
    }
  }

  // ------------------------------------------------------------------ ramp at the shutter (plan: 3.50 slope + 2.00 landing)
  private ramp(): void {
    const y0 = 5.0;
    const y1 = 10.0;
    // landing at plinth level in front of the shutter
    this.box(-2.0, y0, 0, y1, -0.05, PL - 0.02, PLINTH);
    // slope from the ground up to the landing: a tilted slab (tilt about the frame z axis = plan y)
    const L = 3.5;
    const a = Math.atan2(PL, L);
    const len = Math.hypot(L, PL);
    this.B.box(this.F, -2.0 - L / 2, PL / 2 - 0.2, (y0 + y1) / 2, len, 0.2, y1 - y0, PLINTH, true, a);
    // low side walls of the ramp
    for (const y of [y0 - 0.125, y1 + 0.125]) this.box(-2.0 - L, y - 0.0625, 0, y + 0.0625, -0.05, PL + 0.15, PLASTER);
  }

  // ------------------------------------------------------------------ runtime
  /** The roller shutter rolls up (about 3 s) for anybody within 4 m of it, and down again. */
  update(dt: number, near: THREE.Vector3[]): void {
    const s = this.shutter;
    const want = near.some((p) => p.distanceTo(s.drum) < 5) ? 1 : 0;
    s.f = want > s.f ? Math.min(1, s.f + dt / 3) : Math.max(0, s.f - dt / 4);
    s.mesh.scale.y = Math.max(0.02, 1 - s.f);
    s.collider.setEnabled(s.f < 0.7);
  }
}

/** Zinc-aluminium coloured profile sheet: light and dark stripes of the corrugation (one texture repeat = 0.76 m cover width). */
function sheetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 8;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 64, 0);
  for (let i = 0; i <= 6; i++) {
    grad.addColorStop(i / 6, '#f4f6f7');
    if (i < 6) grad.addColorStop((i + 0.5) / 6, '#9aa3a8');
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 8);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
