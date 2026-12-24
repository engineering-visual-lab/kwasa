import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { SiteWtp, WtpStructure } from './SiteWtp';
import { Batch } from './SiteIntake';

/**
 * Afil Gate intake: the pump house block from its drawings, in place of the plain boxes of intake.json
 * (structures pumproom / control / office / toilet):
 *  - column layout KWSP2-AFIL-INT-S-05 (PDF p30): grid 1-2-3-4 = 5362 / 4263 / 4275, A-B-C = 4800 / 4800; C1 300 x 300 on grid 1,
 *    C2 400 x 400 on grids 2..4; the pump room stands on the reservoir roof (grids 2..4), the sub station (5.00 x 4.00) and the
 *    control panel room (5.00 x 5.63) between grids 1 and 2; first floor (C-03, p18): the office room (5.12 x 4.70) over the
 *    control panel room, a toilet beside it, the open terrace with SS railing over the sub station and the SS steps up to the pump
 *    room roof;
 *  - sections 5-5 / 6-6 (M-04, p48): plinth PL +7.45, first floor +10.45, office roof +13.45, pump room 4975 high,
 *    300 x 400 / 300 x 600 beams under the slabs, 125 brick walls, thermal and moisture protection concrete on the roofs;
 *  - elevations A-01 (p22): rolling shutter in the pump room front, collapsible gates, windows with sunshades, SS railings round
 *    the terrace over the control room and on the pump room roof, the water tank (WT) on the roof; the stair (S-18, p43) runs
 *    up along the A wall inside the pump room to the office door (two flights, UP / UP in the plan);
 *  - wash room C-06 (p23): 2050 x 1700 inside, 250 brick to the plinth, 125 brick above, 2975 to the 125 RCC slab, PVC door
 *    750 x 2100, sliding window 650 x 650 at 1450, WC, basin, floor trap, the 2-chamber septic tank and soak well of p24 beside it;
 *  - electrical G-01 / AE-03 / AE-04 / E-02 (p50 .. p56): 11 kV overhead line pole with drop-out fuses and lightning arresters, 1 x 3c
 *    95 mm2 XLPE cable down to the VCB 630 A, 315 kVA MV/LV transformer, LT panel (ACB 500 A, bus bar 600 A, MCCBs), four VFD panels
 *    for the 80 kW pump motors, 189 kvar capacitor bank, DB-ER, cable trench, tube lights, ceiling fans, bulkhead lights, switch
 *    boards and sockets, split AC, the double-arm yard light poles, inspection pits (IP) and the earth pits.
 * Local frame: x along the grid numbers (grid 1 at -X), z along the rows (A, river side, at -Z), origin = pump room centre.
 */
const PLASTER = 0xe9e3d3;
const PLASTER_IN = PLASTER;
const RCC = 0xd3cec2;
const PLINTH = 0x9a968c;
const FLOOR = 0xbdb8ad;
const TILE = FLOOR;
const FRAME = 0xc9ccd0;
const GLASS = 0x35505f;
const STEEL = 0xb9bec4;
const MS = 0x3a3f44;
const DOOR = 0x6b5a48;
const PVC = FRAME;
const SHUTTER = 0x8d969c;
const PANEL = 0xcfd3cc;
const PANEL_DARK = 0x4a5258;
const TRANSFORMER = 0x6f8a7a;
const LAMP = 0xf6f7ef;
const FAN = 0x7a5c3a;
const CABLE = 0x1d1f22;
const COPPER = 0x8a4b32;
const PORCELAIN = 0x8a4b32;
const WATER_TANK = CABLE;
const GRATING = 0x4a4f55;
const SS_STEP = STEEL;
const CHEQUER = GRATING;

// grid (S-05) and levels (M-04)
const X1 = -9.662;
const X2 = -4.3;
const X3 = -0.03;
const X4 = 4.3;
const ZA = -4.8;
const ZC = 4.8;
const ZP = -0.6; // partition sub station | control panel room (sub station 4.00 inside)
const GL = 7.0;
const PL = 7.45;
const FF = 10.45;
const OFFICE_ROOF = 13.45;
const PUMP_ROOF = 12.6;
const SLAB = 0.15;
const T = 0.25; // outer walls (plastered brick)
const TI = 0.125; // partitions

type Hole = { a0: number; a1: number; y0: number; y1: number };

export class SiteIntakeHouse {
  readonly root = new THREE.Group();
  private B: Batch;
  private f: THREE.Matrix4;

  constructor(
    pump: WtpStructure,
    physics: PhysicsWorld,
    private site: SiteWtp,
  ) {
    this.root.name = 'intake-house';
    const R = physics.RAPIER;
    this.B = new Batch(physics, physics.world.createRigidBody(R.RigidBodyDesc.fixed()));
    this.f = new THREE.Matrix4().compose(new THREE.Vector3(pump.x, 0, pump.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), pump.yaw), new THREE.Vector3(1, 1, 1));
    this.frameWork();
    this.walls();
    this.stair();
    this.roofs();
    this.washRoom();
    this.electricalRooms();
    this.lighting();
    this.yard();
    this.B.finish(this.root);
    const L = (t: string, x: number, y: number, z: number) => {
      const p = this.p(x, y, z);
      site.label(t, p.x, p.y, p.z);
    };
    L('Pump room (over the 8 x 9 x 9 m reservoir)', 2.2, PUMP_ROOF + 2.0, 0);
    L('Sub station (315 kVA transformer, VCB 630 A)', -7.0, FF + 2.6, -2.6);
    L('Control panel room (LT panel, 4 VFD, 189 kvar capacitor)', -7.0, OFFICE_ROOF + 2.6, 2.2);
    L('Office room (1st floor)', -7.0, OFFICE_ROOF + 1.4, 2.2);
    L('Wash room', -8.5, PL + 4.2, 6.1);
  }

  // ------------------------------------------------------------------ helpers
  private p(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x, y, z).applyMatrix4(this.f);
  }

  /** Box between two corners (local), solid by default. */
  private bx(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number, solid = true): void {
    this.B.box(this.f, (x0 + x1) / 2, Math.min(y0, y1), (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), color, solid);
  }

  private rod(a: THREE.Vector3, b: THREE.Vector3, r: number, color: number, seg = 10): void {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    if (len < 1e-3) return;
    const g = new THREE.CylinderGeometry(r, r, len, seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    this.B.mesh(g, color);
  }

  /** Local rod. */
  private lr(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, color: number, seg = 10): void {
    this.rod(this.p(x0, y0, z0), this.p(x1, y1, z1), r, color, seg);
  }

  private cyl(x: number, y0: number, z: number, r: number, h: number, color: number, seg = 12): void {
    const g = new THREE.CylinderGeometry(r, r, h, seg);
    g.translate(x, y0 + h / 2, z);
    g.applyMatrix4(this.f);
    this.B.mesh(g, color);
  }

  /**
   * A straight wall along X (axis 'x': at z = c, from a0 to a1) or along Z (axis 'z': at x = c), from y0 to y1, thickness t,
   * minus its openings (along the wall, a0..a1, y0..y1).
   */
  private wall(axis: 'x' | 'z', c: number, a0: number, a1: number, y0: number, y1: number, t: number, holes: Hole[], color = PLASTER): void {
    const put = (u0: number, u1: number, v0: number, v1: number) => {
      if (u1 - u0 < 0.005 || v1 - v0 < 0.005) return;
      if (axis === 'x') this.bx(u0, v0, c - t / 2, u1, v1, c + t / 2, color);
      else this.bx(c - t / 2, v0, u0, c + t / 2, v1, u1, color);
    };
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

  /** Aluminium window (frame, two sashes, glass, sill) in an opening of a wall; `out` = +1 / -1: the outside face, with a sunshade over it. */
  private window(axis: 'x' | 'z', c: number, h: Hole, t: number, out: number, shade = true): void {
    const along = (u0: number, u1: number, v0: number, v1: number, d0: number, d1: number, color: number, solid = false) => {
      if (axis === 'x') this.bx(u0, v0, c + d0, u1, v1, c + d1, color, solid);
      else this.bx(c + d0, v0, u0, c + d1, v1, u1, color, solid);
    };
    const fw = 0.05;
    const m = (h.a0 + h.a1) / 2;
    along(h.a0, h.a1, h.y0, h.y1, -0.02, 0.02, GLASS, true); // glass (solid: you cannot walk through a window)
    along(h.a0, h.a1, h.y0, h.y0 + fw, -0.04, 0.04, FRAME);
    along(h.a0, h.a1, h.y1 - fw, h.y1, -0.04, 0.04, FRAME);
    along(h.a0, h.a0 + fw, h.y0, h.y1, -0.04, 0.04, FRAME);
    along(h.a1 - fw, h.a1, h.y0, h.y1, -0.04, 0.04, FRAME);
    along(m - 0.03, m + 0.03, h.y0, h.y1, -0.045, 0.045, FRAME); // meeting rail of the two sliding sashes
    // sill outside, and the RCC sunshade (chajja) over the opening
    const so = out * (t / 2);
    along(h.a0 - 0.05, h.a1 + 0.05, h.y0 - 0.06, h.y0, Math.min(so, so + out * 0.08), Math.max(so, so + out * 0.08), RCC);
    if (shade) along(h.a0 - 0.15, h.a1 + 0.15, h.y1 + 0.15, h.y1 + 0.23, Math.min(so, so + out * 0.45), Math.max(so, so + out * 0.45), RCC, true);
  }

  /** A door leaf standing open at 90 deg at the hinge side a0 of the opening, turned to side `s` (+1 / -1 off the wall line). */
  private doorLeaf(axis: 'x' | 'z', c: number, h: Hole, s: number, color: number): void {
    const w = h.a1 - h.a0;
    if (axis === 'x') this.bx(h.a0, h.y0 + 0.01, c + s * 0.05, h.a0 + 0.04, h.y1 - 0.02, c + s * (0.05 + w), color, false);
    else this.bx(c + s * 0.05, h.y0 + 0.01, h.a0, c + s * (0.05 + w), h.y1 - 0.02, h.a0 + 0.04, color, false);
  }

  /** Door frame (architrave) round an opening, both faces. */
  private doorFrame(axis: 'x' | 'z', c: number, h: Hole, t: number): void {
    for (const s of [-1, 1]) {
      const d0 = s * (t / 2);
      const d1 = s * (t / 2 + 0.02);
      const lo = Math.min(d0, d1);
      const hi = Math.max(d0, d1);
      if (axis === 'x') {
        this.bx(h.a0 - 0.06, h.y0, c + lo, h.a0, h.y1 + 0.06, c + hi, FRAME, false);
        this.bx(h.a1, h.y0, c + lo, h.a1 + 0.06, h.y1 + 0.06, c + hi, FRAME, false);
        this.bx(h.a0, h.y1, c + lo, h.a1, h.y1 + 0.06, c + hi, FRAME, false);
      } else {
        this.bx(c + lo, h.y0, h.a0 - 0.06, c + hi, h.y1 + 0.06, h.a0, FRAME, false);
        this.bx(c + lo, h.y0, h.a1, c + hi, h.y1 + 0.06, h.a1 + 0.06, FRAME, false);
        this.bx(c + lo, h.y1, h.a0, c + hi, h.y1 + 0.06, h.a1, FRAME, false);
      }
    }
  }

  /** SS pipe railing along a line (local), posts every 1.2 m, a collider so you do not fall off. */
  private railing(x0: number, z0: number, x1: number, z1: number, y: number): void {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / 1.2));
    for (const hy of [1.0, 0.55]) this.lr(x0, y + hy, z0, x1, y + hy, z1, 0.022, STEEL, 8);
    for (let i = 0; i <= n; i++) {
      const k = i / n;
      const x = x0 + (x1 - x0) * k;
      const z = z0 + (z1 - z0) * k;
      this.lr(x, y, z, x, y + 1.0, z, 0.02, STEEL, 8);
    }
    // collider along the rail line
    const m = new THREE.Matrix4().multiplyMatrices(this.f, new THREE.Matrix4().makeTranslation((x0 + x1) / 2, 0, (z0 + z1) / 2));
    m.multiply(new THREE.Matrix4().makeRotationY(Math.atan2(-(z1 - z0), x1 - x0)));
    this.B.collider(m, 0, y, 0, len, 1.0, 0.06);
  }

  // ------------------------------------------------------------------ columns, beams, plinth, floors
  private frameWork(): void {
    // plinth of the control / sub station part (the pump room floor is the reservoir roof, +7.45)
    this.bx(X1 - 0.3, GL - 0.3, ZA - 0.3, X2 - 0.2, PL, ZC + 0.3, PLINTH);
    this.bx(X1 - 0.15, PL - 0.02, ZA - 0.15, X2 - 0.2, PL + 0.02, ZC + 0.15, FLOOR); // floor finish
    // apron and the two entrance steps on the front (row C) of the pump room shutter
    this.bx(-3.6, GL - 0.1, ZC + 0.2, -0.2, GL + 0.15, ZC + 1.4, PLINTH);
    this.bx(-3.6, GL + 0.15, ZC + 0.2, -0.2, GL + 0.3, ZC + 0.8, PLINTH);
    // columns: C1 300 x 300 on grid 1, C2 400 x 400 on grids 2 .. 4
    const zs = [ZA, 0, ZC];
    for (const z of zs) {
      // the office (first floor) stands over the control panel room only: the row A column stops at the terrace
      this.bx(X1 - 0.15, PL, z - 0.15, X1 + 0.15, z === ZA ? FF : OFFICE_ROOF, z + 0.15, RCC);
      for (const x of [X2, X3, X4]) {
        if (x === X3 && z === 0) continue; // no column in the middle of the pump room
        const top = x === X2 && z !== ZA ? OFFICE_ROOF : PUMP_ROOF;
        this.bx(x - 0.2, PL, z - 0.2, x + 0.2, top, z + 0.2, RCC);
      }
    }
    // beams under the slabs (RB1 300 x 400, RB2 300 x 600): pump room roof along the rows and grids 2 .. 4, the first floor and the office roof
    for (const z of zs) this.bx(X2, PUMP_ROOF - 0.6, z - 0.15, X4, PUMP_ROOF - SLAB, z + 0.15, RCC);
    for (const x of [X2, X3, X4]) this.bx(x - 0.15, PUMP_ROOF - 0.6, ZA, x + 0.15, PUMP_ROOF - SLAB, ZC, RCC);
    for (const y of [FF, OFFICE_ROOF]) {
      for (const z of y === FF ? [ZA, ZP, ZC] : [ZP, ZC]) this.bx(X1, y - 0.4, z - 0.15, X2, y - SLAB, z + 0.15, RCC);
      this.bx(X1 - 0.15, y - 0.4, y === FF ? ZA : ZP, X1 + 0.15, y - SLAB, ZC, RCC);
    }
  }

  // ------------------------------------------------------------------ walls, doors, windows
  private walls(): void {
    const W = (a0: number, a1: number, sill: number, hgt: number): Hole => ({ a0, a1, y0: sill, y1: sill + hgt });
    // --- pump room (grids 2 .. 4, rows A .. C), up to the roof slab
    const top = PUMP_ROOF - SLAB;
    // row A: two high windows (over the stair)
    const aw = [W(-1.6, -0.1, PL + 2.6, 1.2), W(1.6, 3.1, PL + 2.6, 1.2)];
    this.wall('x', ZA, X2 + 0.2, X4 - 0.2, PL, top, T, aw);
    aw.forEach((h) => this.window('x', ZA, h, T, -1));
    // grid 4: two windows
    const gw = [W(-3.2, -1.7, PL + 1.0, 1.4), W(1.7, 3.2, PL + 1.0, 1.4)];
    this.wall('z', X4, ZA + 0.2, ZC - 0.2, PL, top, T, gw);
    gw.forEach((h) => this.window('z', X4, h, T, 1));
    // row C: rolling shutter 3000 x 3000 (rolled up, open), one window, the DN450 header through the wall
    const sh = W(-3.4, -0.4, PL, 3.0);
    const rw = W(2.2, 3.6, PL + 1.0, 1.4);
    const hdr = W(0.62, 1.38, 7.75, 8.5);
    this.wall('x', ZC, X2 + 0.2, X4 - 0.2, PL, top, T, [sh, rw, hdr]);
    this.window('x', ZC, rw, T, 1);
    // shutter: the roll box over the opening, guide channels at its sides, the slats rolled up into the box
    this.bx(sh.a0 - 0.1, sh.y1, ZC + T / 2, sh.a1 + 0.1, sh.y1 + 0.5, ZC + T / 2 + 0.45, SHUTTER, false);
    for (const a of [sh.a0, sh.a1]) this.bx(a - 0.05, PL, ZC + T / 2, a + 0.05, sh.y1, ZC + T / 2 + 0.1, SHUTTER, false);
    this.bx(sh.a0, sh.y1 - 0.25, ZC + T / 2 + 0.02, sh.a1, sh.y1, ZC + T / 2 + 0.06, SHUTTER, false); // bottom rail of the rolled slats
    // grid 2: the wall between the pump room and the sub station / control room (ground floor), the office (first floor)
    const subDoor = W(-2.7, -1.7, PL, 2.1);
    const ctlDoor = W(3.0, 4.0, PL, 2.1);
    const offDoor: Hole = { a0: -4.45, a1: -3.65, y0: FF, y1: FF + 2.0 };
    this.wall('z', X2, ZA + 0.2, ZC - 0.2, PL, top, T, [subDoor, ctlDoor, offDoor]);
    // the part of grid 2 above the pump room roof is the office wall (to the office roof)
    this.wall('z', X2, ZP, ZC - 0.2, top, OFFICE_ROOF - SLAB, T, []);
    for (const d of [subDoor, ctlDoor, offDoor]) {
      this.doorFrame('z', X2, d, T);
      this.doorLeaf('z', X2, d, -1, DOOR); // steel-faced doors open into the rooms
    }
    // --- sub station / control room (grids 1 .. 2), ground floor
    const g1Sub = W(-3.9, -1.5, PL, 2.4); // collapsible gate (transformer way in)
    const g1Ctl = W(0.6, 2.0, PL + 1.0, 1.4);
    const g1Ctl2 = W(2.6, 4.0, PL + 1.0, 1.4);
    this.wall('z', X1, ZA + 0.15, ZC - 0.15, PL, FF - SLAB, T, [g1Sub, g1Ctl, g1Ctl2]);
    [g1Ctl, g1Ctl2].forEach((h) => this.window('z', X1, h, T, -1));
    this.collapsible('z', X1, g1Sub, -1);
    const aSub = W(-8.4, -6.9, PL + 1.0, 1.4);
    this.wall('x', ZA, X1 + 0.15, X2 - 0.2, PL, FF - SLAB, T, [aSub]);
    this.window('x', ZA, aSub, T, -1);
    const cCtl = W(-6.4, -4.9, PL + 1.0, 1.4);
    this.wall('x', ZC, X1 + 0.15, X2 - 0.2, PL, FF - SLAB, T, [cCtl]);
    this.window('x', ZC, cCtl, T, 1);
    this.wall('x', ZP, X1 + 0.15, X2 - 0.2, PL, FF - SLAB, TI, [], PLASTER_IN);
    // --- first floor (C-03): the office over the control panel room, windows on grid 1 and row C, its door from the terrace;
    // the small toilet beside it on the terrace (grid 1 end)
    const oW1 = W(1.4, 2.9, FF + 0.9, 1.4);
    const oWC = W(-8.4, -6.9, FF + 0.9, 1.4);
    const oDoor = W(-7.55, -6.65, FF, 2.1);
    this.wall('z', X1, ZP, ZC - 0.15, FF, OFFICE_ROOF - SLAB, T, [oW1]);
    this.window('z', X1, oW1, T, -1);
    this.wall('x', ZC, X1 + 0.15, X2 - 0.2, FF, OFFICE_ROOF - SLAB, T, [oWC]);
    this.window('x', ZC, oWC, T, 1);
    this.wall('x', ZP, X1 + 0.15, X2 - 0.2, FF, OFFICE_ROOF - SLAB, T, [oDoor]);
    this.doorFrame('x', ZP, oDoor, T);
    this.doorLeaf('x', ZP, oDoor, 1, DOOR);
    // first floor toilet (1.4 x 1.2 inside, 125 brick) against the office, its door to the terrace
    const tx0 = X1 + 0.15;
    const tx1 = tx0 + 1.65;
    const tz0 = ZP - 1.45;
    const tDoor: Hole = { a0: tx0 + 0.75, a1: tx0 + 1.45, y0: FF, y1: FF + 2.1 };
    const tTop = FF + 2.6;
    this.wall('x', tz0 + 0.0625, tx0, tx1, FF, tTop, 0.125, [tDoor]);
    this.wall('z', tx1 - 0.0625, tz0 + 0.125, ZP - T / 2, FF, tTop, 0.125, []);
    this.wall('z', tx0 + 0.0625, tz0 + 0.125, ZP - T / 2, FF, tTop, 0.125, []);
    this.bx(tx0 - 0.05, tTop, tz0 - 0.05, tx1 + 0.05, tTop + 0.1, ZP, RCC);
    this.doorFrame('x', tz0 + 0.0625, tDoor, 0.125);
    this.doorLeaf('x', tz0 + 0.0625, tDoor, 1, PVC);
    this.bx(tx0 + 0.25, FF, ZP - 0.85, tx0 + 0.6, FF + 0.4, ZP - 0.25, 0xf4f4f0, false); // WC
  }

  /** Collapsible (folding MS) gate: folded back at both sides of the opening, the top and bottom tracks. */
  private collapsible(axis: 'x' | 'z', c: number, h: Hole, out: number): void {
    const d0 = c + out * 0.02;
    const d1 = c + out * 0.12;
    const lo = Math.min(d0, d1);
    const hi = Math.max(d0, d1);
    const put = (u0: number, u1: number, y0: number, y1: number) => {
      if (axis === 'x') this.bx(u0, y0, lo, u1, y1, hi, MS, false);
      else this.bx(lo, y0, u0, hi, y1, u1, MS, false);
    };
    put(h.a0, h.a1, h.y1 - 0.06, h.y1); // top track
    put(h.a0, h.a1, h.y0, h.y0 + 0.02); // bottom track
    for (const [u0, u1] of [[h.a0, h.a0 + 0.3], [h.a1 - 0.3, h.a1]]) for (let u = u0; u < u1; u += 0.1) put(u, u + 0.02, h.y0, h.y1 - 0.06);
  }

  // ------------------------------------------------------------------ stair (S-18): two flights up the A wall to the office door
  private stair(): void {
    const z0 = ZA + T / 2 + 0.02;
    const z1 = z0 + 1.0;
    const rise = (FF - PL) / 18;
    const run = 0.25;
    // top landing at the office door, mid landing, flights going down towards +X
    const xTop = X2 + T / 2; // landing x from here to +1.0
    const landing = (xa: number, xb: number, y: number) => this.bx(xa, y - 0.15, z0, xb, y, z1, RCC);
    landing(xTop, xTop + 1.0, FF);
    let x = xTop + 1.0;
    let y = FF;
    const flight = (n: number) => {
      for (let i = 0; i < n; i++) {
        y -= rise;
        this.bx(x, y - 0.15, z0, x + run, y, z1, RCC); // tread with its waist (you can walk under the upper flight)
        this.bx(x, y, z0, x + 0.03, y + rise, z1, RCC, false); // riser face
        x += run;
      }
    };
    flight(8);
    y -= rise;
    landing(x, x + 1.0, y);
    x += 1.0;
    flight(8);
    // posts under the two landings (the flights hang between them), SS railing on the open side
    const xMid = xTop + 1.0 + 8 * run; // mid landing xMid .. xMid + 1.0
    this.bx(xTop + 0.9, PL, z1 - 0.2, xTop + 1.0, FF - 0.15, z1, RCC);
    this.bx(xMid + 0.9, PL, z1 - 0.2, xMid + 1.0, FF - 9 * rise - 0.15, z1, RCC);
    for (let k = 0; k < 2; k++) {
      const xa = k === 0 ? xTop + 1.0 : xTop + 1.0 + 8 * run + 1.0;
      const ya = k === 0 ? FF : FF - 9 * rise;
      const xb = xa + 8 * run;
      const yb = ya - 8 * rise;
      for (const hy of [0.95, 0.5]) this.lr(xa, ya + hy, z1 + 0.03, xb, yb + hy, z1 + 0.03, 0.022, STEEL, 8);
      for (let i = 0; i <= 4; i++) {
        const xx = xa + ((xb - xa) * i) / 4;
        const yy = ya + ((yb - ya) * i) / 4;
        this.lr(xx, yy, z1 + 0.03, xx, yy + 0.95, z1 + 0.03, 0.02, STEEL, 8);
      }
    }
    this.railing(xMid, z1 + 0.03, xMid + 1.0, z1 + 0.03, FF - 9 * rise); // along the mid landing
    this.railing(xTop + 0.2, z1 + 0.03, xTop + 1.0, z1 + 0.03, FF); // and the top landing
    // the flights: colliders along the open side so you do not step off
    for (const [xa, ya] of [[xTop + 1.0, FF], [xMid + 1.0, FF - 9 * rise]] as const) {
      const m = new THREE.Matrix4().multiplyMatrices(this.f, new THREE.Matrix4().makeTranslation(xa + 4 * run, ya - 4 * rise, z1 + 0.03));
      m.multiply(new THREE.Matrix4().makeRotationZ(-Math.atan2(8 * rise, 8 * run)));
      this.B.collider(m, 0, 0.2, 0, Math.hypot(8 * run, 8 * rise), 0.9, 0.05);
    }
  }

  // ------------------------------------------------------------------ roofs: slabs, parapets, railings, the water tank
  private roofs(): void {
    const P = 0.45; // slab over-hang (450 in the sections)
    // pump room roof (with its thermal / moisture protection concrete), SS railing round it
    this.bx(X2 - 0.2, PUMP_ROOF - SLAB, ZA - P, X4 + P, PUMP_ROOF, ZC + P, RCC);
    this.bx(X2 + 0.2, PUMP_ROOF, ZA - 0.2, X4 + 0.2, PUMP_ROOF + 0.08, ZC + 0.2, 0xc2bdb1);
    this.railing(X2 + 0.2, ZA - 0.15, X4 + 0.15, ZA - 0.15, PUMP_ROOF + 0.08);
    this.railing(X4 + 0.15, ZA - 0.15, X4 + 0.15, ZC + 0.15, PUMP_ROOF + 0.08);
    this.railing(X4 + 0.15, ZC + 0.15, X2 + 0.2, ZC + 0.15, PUMP_ROOF + 0.08);
    // grid 2 edge over the terrace: railing with a gap where the SS steps come up from the terrace
    const sz0 = ZP - 1.05;
    const sz1 = ZP - 0.25;
    this.railing(X2 + 0.2, ZA - 0.15, X2 + 0.2, sz0, PUMP_ROOF + 0.08);
    // 1000 l PVC water tank (WT) on the pump room roof by the office (C-03), its stand
    this.bx(X2 + 0.6, PUMP_ROOF + 0.08, ZC - 1.7, X2 + 1.9, PUMP_ROOF + 0.38, ZC - 0.4, RCC);
    this.cyl(X2 + 1.25, PUMP_ROOF + 0.38, ZC - 1.05, 0.55, 1.2, WATER_TANK, 14);
    this.cyl(X2 + 1.25, PUMP_ROOF + 1.58, ZC - 1.05, 0.2, 0.1, WATER_TANK, 16);
    // first floor slab over the sub station and control room; the open terrace over the sub station with its SS railing
    this.bx(X1 - P, FF - SLAB, ZA - P, X2 - 0.2, FF, ZC + P, RCC);
    this.bx(X1 - 0.15, FF, ZA - 0.15, X2 - 0.2, FF + 0.05, ZP - 0.07, TILE);
    this.railing(X1 - 0.3, ZA - 0.3, X1 - 0.3, ZP - 1.5, FF + 0.05);
    this.railing(X1 - 0.3, ZA - 0.3, X2 - 0.25, ZA - 0.3, FF + 0.05);
    // SS 316L steps (C-03) from the terrace up to the pump room roof, along the office wall, with hand rails
    {
      const n = 7;
      const rise = (PUMP_ROOF + 0.08 - (FF + 0.05)) / n;
      const run = 0.29;
      const xs = X2 - 0.2 - (n - 1) * run;
      for (let k = 1; k < n; k++) this.bx(xs + (k - 1) * run, FF + 0.05 + k * rise - 0.05, sz0, xs + k * run, FF + 0.05 + k * rise, sz1, SS_STEP);
      for (const z of [sz0, sz1]) {
        this.lr(xs, FF + 1.0, z, X2 - 0.2, PUMP_ROOF + 1.0, z, 0.02, STEEL, 8);
        this.lr(xs, FF + 0.05, z, xs, FF + 1.0, z, 0.02, STEEL, 8);
        this.lr(xs + (n - 2) * run, PUMP_ROOF - 0.4, z, xs + (n - 2) * run, PUMP_ROOF + 0.85, z, 0.02, STEEL, 8);
      }
      this.B.collider(this.f, xs + ((n - 1) * run) / 2, FF + 0.05, sz0 - 0.03, (n - 1) * run, 3.0, 0.04);
    }
    // office roof with a low parapet
    this.bx(X1 - P, OFFICE_ROOF - SLAB, ZP - 0.2, X2 + 0.2, OFFICE_ROOF, ZC + P, RCC);
    this.bx(X1 - P, OFFICE_ROOF, ZC + P - 0.12, X2 + 0.2, OFFICE_ROOF + 0.25, ZC + P, PLASTER);
    this.bx(X1 - P, OFFICE_ROOF, ZP - 0.2, X2 + 0.2, OFFICE_ROOF + 0.25, ZP - 0.08, PLASTER);
    this.bx(X1 - P, OFFICE_ROOF, ZP - 0.2, X1 - P + 0.12, OFFICE_ROOF + 0.25, ZC + P, PLASTER);
    // rain water down pipes (PVC) at the corners
    for (const [x, z, y] of [[X4 + 0.3, ZA - 0.3, PUMP_ROOF], [X4 + 0.3, ZC + 0.3, PUMP_ROOF], [X1 - 0.3, ZC + 0.3, OFFICE_ROOF]] as const) this.lr(x, GL, z, x, y, z, 0.05, 0xd5d0c4, 10);
  }

  // ------------------------------------------------------------------ wash room (C-06) and its septic tank (p24)
  private washRoom(): void {
    const x0 = X1 - 0.12;
    const x1 = x0 + 2.55;
    const z0 = ZC + 0.15;
    const z1 = z0 + 2.2;
    const pl = PL;
    const top = pl + 2.975;
    // 250 brick under the floor (sand filling), floor, 125 brick walls above
    this.bx(x0, GL - 0.3, z0, x1, pl, z1, PLINTH);
    this.bx(x0 + 0.25, pl - 0.01, z0 + 0.25, x1 - 0.25, pl + 0.01, z1 - 0.25, TILE);
    const door: Hole = { a0: x0 + 0.42, a1: x0 + 1.17, y0: pl, y1: pl + 2.1 };
    const win: Hole = { a0: z0 + 0.6, a1: z0 + 1.25, y0: pl + 1.45, y1: pl + 2.1 };
    this.wall('x', z1 - 0.0625, x0, x1, pl, top, 0.125, [door]); // front (outside face +Z)
    this.wall('z', x1 - 0.0625, z0, z1 - 0.125, pl, top, 0.125, [win]);
    this.wall('z', x0 + 0.0625, z0, z1 - 0.125, pl, top, 0.125, []);
    this.wall('x', z0 + 0.0625, x0 + 0.125, x1 - 0.125, pl, top, 0.125, []);
    this.window('z', x1 - 0.0625, win, 0.125, 1, false);
    this.doorFrame('x', z1 - 0.0625, door, 0.125);
    this.doorLeaf('x', z1 - 0.0625, door, -1, PVC);
    // slab 125 with a small overhang, the step in front of the door (900 wide)
    this.bx(x0 - 0.1, top, z0 - 0.1, x1 + 0.1, top + 0.125, z1 + 0.1, RCC);
    this.bx(door.a0 - 0.075, GL, z1, door.a0 + 0.825, pl - 0.225, z1 + 0.6, PLINTH);
    this.bx(door.a0 - 0.075, GL, z1, door.a0 + 0.825, pl - 0.01, z1 + 0.3, PLINTH);
    // fittings: WC (pedestal + cistern), wash basin, floor trap
    const wx = x1 - 0.55;
    this.bx(wx - 0.19, pl, z0 + 0.3, wx + 0.19, pl + 0.4, z0 + 0.95, 0xf4f4f0, false);
    this.bx(wx - 0.22, pl + 0.4, z0 + 0.15, wx + 0.22, pl + 0.8, z0 + 0.32, 0xf4f4f0, false);
    this.bx(x0 + 0.3, pl + 0.75, z0 + 0.15, x0 + 0.8, pl + 0.88, z0 + 0.6, 0xf4f4f0, false);
    this.lr(x0 + 0.55, pl, z0 + 0.25, x0 + 0.55, pl + 0.75, z0 + 0.25, 0.04, 0xf4f4f0);
    this.bx(x0 + 0.5, pl + 1.0, z0 + 0.13, x0 + 0.6, pl + 1.6, z0 + 0.14, 0xc8d4dc, false); // mirror
    this.bx(x0 + 1.2, pl + 0.01, z0 + 1.2, x0 + 1.35, pl + 0.02, z0 + 1.35, MS, false);
    // septic tank (10 users, p24): two chambers under the ground beside the wash room, RCC cover slab with manholes, the vent pipe
    const sx = x0 - 0.15;
    const sz = z1 + 1.0;
    this.bx(sx, GL - 0.12, sz, sx + 2.6, GL + 0.12, sz + 1.4, RCC);
    for (const u of [0.55, 1.95]) this.bx(sx + u - 0.3, GL + 0.12, sz + 0.4, sx + u + 0.3, GL + 0.15, sz + 1.0, MS, false);
    this.lr(sx + 2.4, GL + 0.12, sz + 1.2, sx + 2.4, GL + 3.0, sz + 1.2, 0.04, 0xd5d0c4);
    this.cyl(sx + 2.4, GL + 3.0, sz + 1.2, 0.08, 0.08, 0xd5d0c4, 10);
    // soak well (dia 1.2) next to it
    this.cyl(sx + 3.5, GL - 0.12, sz + 0.7, 0.7, 0.26, RCC, 14);
    this.cyl(sx + 3.5, GL + 0.14, sz + 0.7, 0.3, 0.02, MS, 16);
    // the pipe from the wash room to the septic tank
    this.lr(x0 + 1.0, GL + 0.05, z1, x0 + 1.0, GL + 0.05, sz, 0.05, 0xd5d0c4);
  }

  // ------------------------------------------------------------------ sub station and control panel room (E-02 single line diagram)
  private electricalRooms(): void {
    // --- sub station: VCB 630 A panel against the A wall, the 315 kVA transformer on its rails, cable trench to the control room
    const vx = -6.0;
    this.panel(vx, ZA + T / 2 + 0.05, 0.9, 1.0, 2.2, 1, 'VCB');
    // transformer (oil, ONAN): tank, radiator fins both sides, conservator, HV (3) / LV (4) bushings, wheels on rails
    const tx = -7.4;
    const tz = -2.7;
    for (const dz of [-0.45, 0.45]) this.bx(tx - 1.2, PL, tz + dz - 0.04, tx + 1.2, PL + 0.12, tz + dz + 0.04, MS);
    this.bx(tx - 0.75, PL + 0.25, tz - 0.5, tx + 0.75, PL + 1.75, tz + 0.5, TRANSFORMER);
    this.bx(tx - 0.85, PL + 1.75, tz - 0.6, tx + 0.85, PL + 1.82, tz + 0.6, TRANSFORMER);
    for (const s of [-1, 1]) this.bx(tx - 0.6, PL + 0.4, tz + s * 0.52, tx + 0.6, PL + 1.6, tz + s * 0.85, TRANSFORMER, false); // radiator banks
    for (const s of [-1, 1]) this.bx(tx - 0.65, PL + 0.4, tz + s * 0.5, tx + 0.65, PL + 1.6, tz + s * 0.51, TRANSFORMER, true); // the fins block you
    this.lr(tx - 0.6, PL + 2.15, tz - 0.25, tx + 0.6, PL + 2.15, tz - 0.25, 0.18, TRANSFORMER, 18); // conservator
    this.lr(tx + 0.3, PL + 1.82, tz - 0.25, tx + 0.3, PL + 2.0, tz - 0.25, 0.05, TRANSFORMER);
    for (let i = 0; i < 3; i++) this.porcelain(tx - 0.4 + i * 0.4, PL + 1.82, tz + 0.15, 0.42);
    for (let i = 0; i < 4; i++) this.lr(tx - 0.45 + i * 0.3, PL + 1.82, tz + 0.4, tx - 0.45 + i * 0.3, PL + 2.05, tz + 0.4, 0.03, PORCELAIN);
    for (const [dx, dz] of [[-0.6, -0.45], [0.6, -0.45], [-0.6, 0.45], [0.6, 0.45]]) this.lr(tx + dx - 0.05, PL + 0.2, tz + dz, tx + dx + 0.05, PL + 0.2, tz + dz, 0.08, MS, 12);
    this.bx(tx + 0.3, PL + 0.6, tz + 0.5, tx + 0.5, PL + 0.85, tz + 0.53, 0xdddddd, false); // rating plate
    // HT cable from the VCB to the transformer, LV bus duct / cables from the transformer to the LT panel
    this.lr(vx + 0.45, PL + 2.2, ZA + 0.6, tx - 0.4, PL + 2.6, tz + 0.15, 0.045, CABLE);
    this.lr(tx - 0.4, PL + 2.6, tz + 0.15, tx - 0.4, PL + 2.25, tz + 0.15, 0.045, CABLE);
    // cable trench along the rooms with chequer plate covers (flush with the floor)
    this.bx(-7.8, PL + 0.0, -1.6, -7.0, PL + 0.02, 3.6, CHEQUER, false);
    // fire extinguisher and sand bucket (sub station)
    this.cyl(X2 - 0.5, PL, ZP - 0.4, 0.09, 0.6, 0xc0392b, 12);
    this.cyl(X2 - 0.9, PL, ZP - 0.4, 0.15, 0.3, 0xc0392b, 14);

    // --- control panel room: LT panel (ACB 500 A incomer, 600 A bus bar, MCCB outgoings), 189 kvar capacitor bank, 4 VFDs
    const pz = ZP + TI / 2 + 0.02;
    this.panel(X1 + 0.35, pz, 2.4, 0.8, 2.2, 1, 'LT');
    this.panel(X1 + 2.85, pz, 1.0, 0.8, 2.0, 1, 'CAP');
    const vz = ZC - T / 2 - 0.02;
    for (let i = 0; i < 4; i++) this.panel(X1 + 0.5 + i * 0.95, vz, 0.85, 0.6, 2.2, -1, 'VFD');
    // DB-ER on the grid 2 wall, the split AC (AC1) on the grid 1 wall
    this.bx(X2 - T / 2 - 0.15, PL + 1.2, 0.9, X2 - T / 2, PL + 2.0, 1.5, PANEL, false);
    this.bx(X2 - T / 2 - 0.16, PL + 1.3, 0.95, X2 - T / 2 - 0.15, PL + 1.9, 1.45, PANEL_DARK, false);
    this.bx(X1 + T / 2, PL + 2.5, 1.2, X1 + T / 2 + 0.22, PL + 2.8, 2.2, 0xf2f2ee, false);
    // outdoor unit of the AC on the grid 1 wall outside
    this.bx(X1 - T / 2 - 0.35, PL + 0.3, 1.3, X1 - T / 2, PL + 0.85, 2.1, 0xe6e6e2, false);
    // cables from the VFDs into the pump room (along the wall, into a cable tray over the risers)
    this.bx(X2 + 0.2, PL + 3.6, -2.6, X4 - 0.5, PL + 3.65, -2.3, GRATING, false);
    this.bx(X1 + 0.4, PL + 2.4, ZC - 0.6, X2, PL + 2.45, ZC - 0.3, GRATING, false);
    // local control stations by the pumps (start / stop push buttons), pump room
    for (const z of [-2.3, -0.77, 0.77, 2.3]) {
      this.lr(-3.6, PL, z + 0.5, -3.6, PL + 1.1, z + 0.5, 0.03, MS);
      this.bx(-3.7, PL + 1.1, z + 0.4, -3.5, PL + 1.4, z + 0.6, 0xc8a020, false);
    }
  }

  /** A floor-standing electrical panel against a wall: x0 = its left end along X, z = the wall face, `face` +1 = doors towards +Z. */
  private panel(x0: number, z: number, w: number, d: number, h: number, face: number, kind: 'LT' | 'VFD' | 'CAP' | 'VCB'): void {
    const z0 = face > 0 ? z : z - d;
    const z1 = face > 0 ? z + d : z;
    this.bx(x0, PL, z0, x0 + w, PL + 0.1, z1, MS); // base channel
    this.bx(x0, PL + 0.1, z0, x0 + w, PL + h, z1, PANEL);
    const fz = face > 0 ? z1 : z0;
    const s = face;
    const doors = Math.max(1, Math.round(w / 0.6));
    for (let i = 0; i < doors; i++) {
      const a = x0 + (i * w) / doors;
      const b = a + w / doors;
      this.bx(a + 0.01, PL + 0.12, fz, b - 0.01, PL + h - 0.02, fz + s * 0.01, PANEL, false);
      this.bx(b - 0.06, PL + 1.0, fz, b - 0.04, PL + 1.2, fz + s * 0.03, PANEL_DARK, false); // handle
    }
    // meters, lamps and the display of each type
    const mk = (x: number, y: number, wd: number, hd: number, color: number) => this.bx(x - wd / 2, y - hd / 2, fz, x + wd / 2, y + hd / 2, fz + s * 0.015, color, false);
    if (kind === 'VFD') {
      mk(x0 + w / 2, PL + 1.6, 0.2, 0.14, 0x2b3a4a); // keypad / display
      for (let i = 0; i < 3; i++) mk(x0 + w / 2 - 0.1 + i * 0.1, PL + 1.85, 0.05, 0.05, [0xd0b030, 0xc0392b, 0x2e86c1][i]); // Y R G (B) lamps
      mk(x0 + w / 2, PL + 0.4, w - 0.2, 0.25, 0x6f7a80); // vent louvre
    } else if (kind === 'LT') {
      mk(x0 + 0.4, PL + 1.5, 0.45, 0.3, 0x2b3a4a); // ACB 500 A
      for (let i = 0; i < 3; i++) mk(x0 + 1.0 + i * 0.25, PL + 1.85, 0.12, 0.12, 0xeeeeee); // V / A / pf meters
      for (let i = 0; i < 8; i++) mk(x0 + 1.0 + (i % 4) * 0.33, PL + 1.3 - Math.floor(i / 4) * 0.35, 0.16, 0.22, 0x2b3a4a); // MCCBs
    } else if (kind === 'CAP') {
      mk(x0 + w / 2, PL + 1.6, 0.22, 0.22, 0xeeeeee); // APFC relay
      mk(x0 + w / 2, PL + 0.5, w - 0.2, 0.3, 0x6f7a80);
    } else {
      mk(x0 + w / 2, PL + 1.5, 0.3, 0.2, 0x2b3a4a);
      mk(x0 + w / 2, PL + 1.85, 0.12, 0.12, 0xeeeeee);
      mk(x0 + w / 2 - 0.15, PL + 1.1, 0.06, 0.06, 0xc0392b);
      mk(x0 + w / 2 + 0.15, PL + 1.1, 0.06, 0.06, 0x2e8b57);
    }
    // danger plate
    mk(x0 + w / 2, PL + h - 0.2, 0.2, 0.14, 0xd0b030);
  }

  private porcelain(x: number, y: number, z: number, h: number): void {
    this.cyl(x, y, z, 0.06, h, PORCELAIN, 8);
  }

  // ------------------------------------------------------------------ lights, fans, switches, sockets (AE-03, AE-04)
  private lighting(): void {
    const tube = (x: number, y: number, z: number, alongX: boolean) => {
      if (alongX) this.bx(x - 0.62, y - 0.06, z - 0.06, x + 0.62, y, z + 0.06, LAMP, false);
      else this.bx(x - 0.06, y - 0.06, z - 0.62, x + 0.06, y, z + 0.62, LAMP, false);
    };
    const fan = (x: number, y: number, z: number) => {
      this.lr(x, y, z, x, y - 0.35, z, 0.015, FAN, 6);
      this.cyl(x, y - 0.45, z, 0.1, 0.1, FAN, 14);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const m = new THREE.Matrix4().multiplyMatrices(this.f, new THREE.Matrix4().makeTranslation(x, 0, z).multiply(new THREE.Matrix4().makeRotationY(a)));
        this.B.box(m, 0.55, y - 0.42, 0, 0.8, 0.012, 0.12, FAN, false);
      }
    };
    // sub station: 2 tube lights, 1 fan; control room: 4 tube lights, 2 fans
    const gc = FF - SLAB - 0.02;
    tube(-8.4, gc, -2.6, false);
    tube(-5.6, gc, -2.6, false);
    fan(-7.0, gc, -1.6);
    for (const x of [-8.4, -5.6]) for (const z of [1.0, 3.4]) tube(x, gc, z, false);
    fan(-7.0, gc, 1.0);
    fan(-7.0, gc, 3.6);
    // office: 2 tube lights and a fan
    const oc = OFFICE_ROOF - SLAB - 0.02;
    tube(-8.4, oc, 2.2, false);
    tube(-5.6, oc, 2.2, false);
    fan(-7.0, oc, 2.2);
    // pump room: 6 tube lights on the beams (2 rows of 3)
    const pc = PUMP_ROOF - 0.62;
    for (const x of [-1.9, 2.0]) for (const z of [-2.4, 0, 2.4]) tube(x, pc, z, false);
    // switch boards by the doors (inside), sockets
    const sw = (x: number, z: number, y = PL + 1.25) => this.bx(x - 0.03, y, z - 0.12, x + 0.03, y + 0.2, z + 0.12, 0xf4f4f0, false);
    sw(X2 - T / 2 - 0.03, -1.4);
    sw(X2 - T / 2 - 0.03, 2.8);
    sw(X2 + T / 2 + 0.03, 4.3);
    sw(X2 - T / 2 - 0.03, 0.4, FF + 1.25);
    for (const [x, z] of [[X1 + T / 2 + 0.03, -0.3], [X1 + T / 2 + 0.03, 0.2], [X4 - T / 2 - 0.03, -2.4], [X4 - T / 2 - 0.03, 2.4]] as const) sw(x, z, PL + 0.35);
    // bulkhead lights on the outside walls (the green circles of AE-03), and the wash room
    const bulk = (x: number, z: number, nx: number, nz: number, y: number) => {
      this.bx(x - 0.13 + nx * 0.06, y, z - 0.13 + nz * 0.06, x + 0.13 + nx * 0.06, y + 0.26, z + 0.13 + nz * 0.06, 0x2f3438, false);
      this.bx(x - 0.1 + nx * 0.1, y + 0.03, z - 0.1 + nz * 0.1, x + 0.1 + nx * 0.1, y + 0.23, z + 0.1 + nz * 0.1, LAMP, false);
    };
    const oy = PL + 2.4;
    bulk(-7.0, ZA - T / 2 - 0.1, 0, -1, oy);
    bulk(-1.9, ZA - T / 2 - 0.1, 0, -1, oy + 1.4);
    bulk(2.0, ZA - T / 2 - 0.1, 0, -1, oy + 1.4);
    bulk(X1 - T / 2 - 0.1, -1.0, -1, 0, oy);
    bulk(X1 - T / 2 - 0.1, 3.3, -1, 0, oy);
    bulk(X4 + T / 2 + 0.1, -2.4, 1, 0, oy + 1.4);
    bulk(X4 + T / 2 + 0.1, 2.4, 1, 0, oy + 1.4);
    bulk(1.0, ZC + T / 2 + 0.1, 0, 1, oy + 0.6);
    bulk(-8.3, ZC + 2.5, 0, 1, PL + 2.3);
    this.bx(-8.6, PL + 2.95, ZC + 1.0, -8.2, PL + 2.97, ZC + 1.4, LAMP, false); // wash room ceiling lamp
  }

  // ------------------------------------------------------------------ yard: 11 kV pole, yard light poles, inspection pits, earth pits
  private yard(): void {
    // 11 kV overhead line pole (outside the grid 1 boundary) with the cross arm, pin insulators, drop-out fuses, lightning arresters,
    // the 1 x 3c 95 mm2 XLPE cable down a GI riser pipe and under the ground to the VCB
    const hx = X1 - 2.2;
    const hz = ZA - 0.6;
    const ph = 11.0;
    this.bx(hx - 0.15, GL - 1.5, hz - 0.15, hx + 0.15, GL + ph, hz + 0.15, 0xb8b4aa);
    this.bx(hx - 0.06, GL + ph - 0.4, hz - 1.0, hx + 0.06, GL + ph - 0.3, hz + 1.0, MS, false);
    for (const dz of [-0.9, 0, 0.9]) {
      this.porcelain(hx, GL + ph - 0.3, hz + dz, 0.25);
      this.lr(hx, GL + ph - 0.05, hz + dz, hx - 30, GL + ph - 0.6, hz + dz - 4, 0.008, 0x6f7a80, 4); // the line, out to the utility
    }
    this.bx(hx - 0.05, GL + ph - 1.5, hz - 0.8, hx + 0.05, GL + ph - 1.42, hz + 0.8, MS, false);
    for (const dz of [-0.6, 0, 0.6]) {
      this.lr(hx + 0.1, GL + ph - 1.42, hz + dz, hx + 0.1, GL + ph - 1.0, hz + dz, 0.025, PORCELAIN); // drop-out fuse
      this.lr(hx - 0.1, GL + ph - 1.42, hz + dz, hx - 0.1, GL + ph - 1.1, hz + dz, 0.03, 0x6f7a80); // lightning arrester
      this.lr(hx + 0.1, GL + ph - 1.42, hz + dz, hx + 0.18, GL + ph - 2.2, hz, 0.01, COPPER, 4);
    }
    this.bx(hx + 0.12, GL + ph - 2.4, hz - 0.12, hx + 0.32, GL + ph - 2.1, hz + 0.12, 0x2f3438, false); // cable termination
    this.lr(hx + 0.22, GL, hz, hx + 0.22, GL + ph - 2.4, hz, 0.05, 0x9aa4a8); // GI riser pipe
    // earth pits (2, E-02) with their covers, by the sub station
    for (const x of [-8.6, -5.6]) {
      this.bx(x - 0.3, GL - 0.05, ZA - 1.15, x + 0.3, GL + 0.06, ZA - 0.55, RCC);
      this.cyl(x, GL + 0.06, ZA - 0.85, 0.15, 0.02, MS, 12);
    }
    // inspection pits (IP) on the cable route (G-01)
    for (const [x, z] of [[-11.4, 9.6], [-11.4, 15.5], [3.3, -2.3], [0.45, 3.4], [-7.6, 3.3]] as const) {
      const y = x > X2 && x < X4 && z > ZA && z < ZC ? PL : x > X1 && x < X2 && z > ZA && z < ZC ? PL : GL;
      this.bx(x - 0.35, y - 0.02, z - 0.35, x + 0.35, y + 0.02, z + 0.35, CHEQUER, false);
    }
    // double-arm yard light poles (G-01): GI pole on a base, two arms with LED lanterns
    for (const [x, z] of [[20.9, -5.9], [6.8, 13.6], [20.9, 13.6]] as const) this.yardLight(x, z);
  }

  private yardLight(x: number, z: number): void {
    const h = 8.0;
    this.bx(x - 0.3, GL - 0.6, z - 0.3, x + 0.3, GL + 0.3, z + 0.3, RCC);
    this.lr(x, GL + 0.3, z, x, GL + h, z, 0.08, 0x9aa4a8, 12);
    // the arms run across the line from the pump house (towards both sides of the yard)
    for (const s of [-1, 1]) {
      const ax = x + s * 1.3;
      this.lr(x, GL + h - 0.3, z, ax, GL + h + 0.25, z, 0.04, 0x9aa4a8, 8);
      this.bx(ax - 0.3, GL + h + 0.12, z - 0.15, ax + 0.3, GL + h + 0.28, z + 0.15, 0x3a3f44, false);
      this.bx(ax - 0.26, GL + h + 0.1, z - 0.12, ax + 0.26, GL + h + 0.12, z + 0.12, LAMP, false);
    }
  }
}
