import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { netFetch } from './netFetch';
import type { SiteTerrain } from './SiteTerrain';

/**
 * The network near the viewer in 3D, built as real pipes: solid, lit, the real diameter (attribute D, mm), laid 1.0 - 1.5 m under the
 * ground (cover to the crown by size: up to DN200 1.0 m, up to DN400 1.2 m, larger 1.5 m), with a joint at every vertex, and a real
 * RCC chamber at every valve, washout, WIP chamber and inter-DMA point (cover slab flush with the ground, walls, floor, valve body).
 * The ground is opaque, so a faint thick "ghost" copy is drawn through it to find the pipes; with the see-through ground (U) the
 * ghost goes and the real pipes and chambers show as they lie. J or the button hides everything.
 */
interface Feature { k: string; p: [number, number][]; a: Record<string, unknown> }
interface Layer { id: string; label: string; color: string; features: Feature[] }
/** r: drawn radius of the ghost / the click reach; rr: real radius; cover: ground to the pipe crown (m). */
interface Seg { layer: Layer; f: Feature; a: [number, number]; b: [number, number]; r: number; rr: number; cover: number; last?: boolean }
const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const CELL = 100; // m
const REACH = 1; // cells each way: the pipes 100 - 200 m round the viewer are built (enough for walking)
export const coverFor = (dnMm: number): number => (dnMm <= 200 ? 1.0 : dnMm <= 400 ? 1.2 : 1.5);
/** Chambers by layer: inside size (m), colour of the valve body inside. */
const CHAMBER: Record<string, { S: number; body?: number }> = {
  valve: { S: 1.2, body: 0x2b4a7a },
  washout: { S: 1.0, body: 0xc0392b },
  wip: { S: 2.0 },
  inter: { S: 1.2, body: 0xd98e04 },
};
const WALL = 0.2;
const CONCRETE = 0xb4b0a6;

export class Pipes3D {
  private group = new THREE.Group();
  private cells = new Map<string, Seg[]>();
  private built = new Map<string, THREE.Group>();
  private mats = new Map<string, THREE.Material>();
  private solid = new Map<string, THREE.Material>();
  private tube = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(Math.PI / 2);
  private pipe = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true).rotateX(Math.PI / 2);
  private ball = new THREE.SphereGeometry(1, 10, 8);
  private joint = new THREE.SphereGeometry(1, 14, 10);
  private box = new THREE.BoxGeometry(1, 1, 1);
  private disc = new THREE.CylinderGeometry(1, 1, 1, 16);
  private walls = new Map<string, THREE.BufferGeometry>();
  private concrete = new THREE.MeshLambertMaterial({ color: CONCRETE });
  private lid = new THREE.MeshLambertMaterial({ color: 0x3a3f44 });
  private steel = new THREE.MeshLambertMaterial({ color: 0xc3c8ce });
  private body = new Map<string, THREE.Material>();
  private xray = false;
  private shown = true;
  private info = document.createElement('div');
  private mark?: THREE.Group;
  private picked?: Seg;
  private button = document.createElement('button');

  static async load(scene: THREE.Scene, camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, terrain: SiteTerrain, origin: THREE.Vector3): Promise<Pipes3D> {
    const net = await netFetch<{ layers: Layer[] }>('network.bin');
    return new Pipes3D(net.layers.filter((l) => l.id !== 'zone' && l.id !== 'dma'), scene, terrain, origin, camera, canvas);
  }

  private constructor(layers: Layer[], scene: THREE.Scene, private t: SiteTerrain, private origin: THREE.Vector3, private camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement) {
    const put = (s: Seg) => {
      const key = `${Math.floor((s.a[0] + s.b[0]) / 2 / CELL)},${Math.floor((s.a[1] + s.b[1]) / 2 / CELL)}`;
      const list = this.cells.get(key);
      if (list) list.push(s); else this.cells.set(key, [s]);
    };
    for (const layer of layers) {
      this.mats.set(layer.id, new THREE.MeshBasicMaterial({ color: layer.color, depthTest: false, transparent: true, opacity: 0.55 }));
      this.solid.set(layer.id, new THREE.MeshLambertMaterial({ color: layer.color }));
      for (const f of layer.features) {
        const dn = Number(f.a.D) || 100;
        const rr = dn / 2000;
        const cover = coverFor(dn);
        // the ghost is drawn thicker than real so that small pipes can be found
        const r = Math.max(0.15, rr);
        if (f.k === 'point') put({ layer, f, a: f.p[0], b: f.p[0], r: 0.6, rr: 0.1, cover: 1.2 });
        else for (let i = 1; i < f.p.length; i++) {
          const a = f.p[i - 1], b = f.p[i];
          const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 30));
          const at = (k: number): [number, number] => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
          for (let k = 0; k < n; k++) put({ layer, f, a: at(k), b: at(k + 1), r, rr, cover, last: i === f.p.length - 1 && k === n - 1 });
        }
      }
    }
    this.group.name = 'network-3d';
    scene.add(this.group);
    const button = this.button;
    button.textContent = 'PIPES: ON (J)';
    button.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:900;padding:9px 14px;border:0;border-radius:8px;background:#fff;color:#123;font:700 13px system-ui;cursor:pointer';
    const flip = () => {
      this.shown = !this.shown;
      button.textContent = `PIPES: ${this.shown ? 'ON' : 'OFF'} (J)`;
    };
    button.onclick = () => { flip(); button.blur(); };
    window.addEventListener('keydown', (e) => { if (e.code === 'KeyJ' && !e.repeat && !(e.target instanceof HTMLInputElement)) flip(); });
    document.body.append(button);
    this.info.style.cssText = 'position:fixed;left:8px;top:90px;z-index:900;display:none;max-width:min(340px,75vw);max-height:55vh;overflow:auto;padding:8px 10px;border-radius:8px;background:#fff;color:#123;font:13px system-ui;box-shadow:0 2px 8px #0004';
    document.body.append(this.info);
    this.mats.set('mark', new THREE.MeshBasicMaterial({ color: 0xffea00, depthTest: false, transparent: true }));
    // a click (not a drag): at the pointer, or at the screen centre while the mouse is captured
    let down: { x: number; y: number; locked: boolean } | null = null;
    canvas.addEventListener('pointerdown', (e) => { down = e.button === 0 ? { x: e.clientX, y: e.clientY, locked: !!document.pointerLockElement } : null; });
    canvas.addEventListener('pointerup', (e) => {
      if (!down || !this.group.visible || (!down.locked && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6)) return;
      const box = canvas.getBoundingClientRect();
      this.pick(down.locked ? new THREE.Vector2() : new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), box.height);
    });
  }

  private pick(at: THREE.Vector2, height: number): void {
    const caster = new THREE.Raycaster();
    caster.setFromCamera(at, this.camera);
    const ray = caster.ray, a = new THREE.Vector3(), b = new THREE.Vector3(), on = new THREE.Vector3();
    const perPixel = (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / height; // m per px at 1 m
    let best = 1, found: Seg | undefined;
    for (const key of this.built.keys()) {
      for (const s of this.cells.get(key)!) {
        a.set(s.a[0] - this.origin.x, this.yAt(s, s.a), s.a[1] - this.origin.z);
        b.set(s.b[0] - this.origin.x, this.yAt(s, s.b), s.b[1] - this.origin.z);
        const d = Math.sqrt(ray.distanceSqToSegment(a, b, on));
        // miss distance as a share of the reach allowed there (8 px); a valve wins over the pipe under it
        const score = (d / (s.r + 8 * perPixel * on.distanceTo(ray.origin))) * (s.a === s.b ? 0.5 : 1);
        if (score < best) { best = score; found = s; }
      }
    }
    this.select(found);
  }

  private select(s?: Seg): void {
    this.picked = s;
    if (this.mark) { this.group.remove(this.mark); this.mark = undefined; }
    this.info.style.display = s ? 'block' : 'none';
    if (!s) return;
    const segs = [...this.built.keys()].flatMap((k) => this.cells.get(k)!).filter((q) => q.f === s.f);
    const layer = { ...s.layer, id: 'mark' };
    this.mark = this.build(segs.map((q) => ({ ...q, layer, r: q.r * 1.5, b: q.a === q.b ? q.a : q.b })), true);
    for (const m of this.mark.children) m.renderOrder += 5;
    this.group.add(this.mark);
    this.info.innerHTML = `<b>${esc(s.layer.label)}</b> <button style="float:right">✕</button><table>${Object.entries(s.f.a).map(([k, v]) => `<tr><th align="left">${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`;
    this.info.querySelector('button')!.onclick = () => this.select(undefined);
  }

  /** Pipe centre height at a point of a segment: ground - cover - radius. */
  private yAt(s: Seg, p: [number, number]): number {
    return this.t.heightAt(p[0], p[1]) - s.cover - s.rr;
  }

  /** Nearest pipe piece to a point (cells round it): its size and direction, for the chamber built there. */
  private nearestLine(x: number, z: number): { seg: Seg; d: number; dx: number; dz: number } | null {
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    let best = 8, found: { seg: Seg; d: number; dx: number; dz: number } | null = null;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const s of this.cells.get(`${ci + i},${cj + j}`) ?? []) {
        if (s.a === s.b) continue;
        const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1];
        const t = THREE.MathUtils.clamp(((x - s.a[0]) * dx + (z - s.a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        const d = Math.hypot(x - s.a[0] - t * dx, z - s.a[1] - t * dz);
        if (d < best) { best = d; found = { seg: s, d, dx, dz }; }
      }
    }
    return found;
  }

  private wallGeo(S: number): THREE.BufferGeometry {
    let g = this.walls.get(String(S));
    if (g) return g;
    const o = S + 2 * WALL;
    const part = (w: number, d: number, x: number, z: number) => new THREE.BoxGeometry(w, 1, d).translate(x, 0.5, z);
    g = mergeGeometries([part(o, WALL, 0, (S + WALL) / 2), part(o, WALL, 0, -(S + WALL) / 2), part(WALL, S, (S + WALL) / 2, 0), part(WALL, S, -(S + WALL) / 2, 0)])!;
    this.walls.set(String(S), g);
    return g;
  }

  /** RCC chambers of one layer: walls, raft, roof slab flush with the ground with its cover, the valve body and spindle inside. */
  private buildChambers(id: string, list: Seg[], g: THREE.Group): void {
    const spec = CHAMBER[id] ?? { S: 1.2 };
    const O = spec.S + 2 * WALL;
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n = list.length) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.frustumCulled = false;
      g.add(m);
      return m;
    };
    let bodyMat = this.body.get(id);
    if (!bodyMat && spec.body !== undefined) this.body.set(id, (bodyMat = new THREE.MeshLambertMaterial({ color: spec.body })));
    const walls = mk(this.wallGeo(spec.S), this.concrete), raft = mk(this.box, this.concrete), roof = mk(this.box, this.concrete), lid = mk(this.disc, this.lid);
    const valve = bodyMat ? mk(this.box, bodyMat) : null, spindle = bodyMat ? mk(this.disc, this.steel) : null;
    const m = new THREE.Object3D();
    const put = (mesh: THREE.InstancedMesh | null, i: number, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number) => {
      if (!mesh) return;
      m.position.set(x, y, z);
      m.rotation.set(0, yaw, 0);
      m.scale.set(sx, sy, sz);
      m.updateMatrix();
      mesh.setMatrixAt(i, m.matrix);
    };
    list.forEach((s, i) => {
      const [x, z] = s.a;
      const near = this.nearestLine(x, z);
      const dn = near ? near.seg.rr * 2000 : Number(s.f.a.VALD) || 100;
      const rr = dn / 2000;
      const ground = this.t.heightAt(x, z);
      const yc = ground - coverFor(dn) - rr; // pipe axis
      const yaw = near ? Math.atan2(-near.dz, near.dx) : 0; // chamber +X along the pipe
      const floorTop = yc - rr - 0.35;
      const roofBottom = ground - WALL;
      const H = Math.max(0.4, roofBottom - floorTop);
      put(walls, i, x, floorTop, z, yaw, 1, H, 1);
      put(raft, i, x, floorTop - 0.1, z, yaw, O, 0.2, O);
      put(roof, i, x, ground + 0.02 - WALL / 2, z, yaw, O, WALL, O);
      put(lid, i, x, ground + 0.045, z, yaw, 0.3, 0.05, 0.3);
      put(valve, i, x, yc, z, yaw, 0.45, 2 * rr + 0.12, 2 * rr + 0.12);
      const top = yc + rr + 0.06;
      put(spindle, i, x, (top + roofBottom) / 2, z, yaw, 0.04, Math.max(0.05, roofBottom - top), 0.04);
    });
  }

  private build(segs: Seg[], mark = false): THREE.Group {
    const g = new THREE.Group();
    const lines = new Map<string, Seg[]>();
    const points = new Map<string, Seg[]>();
    for (const s of segs) {
      const into = s.a === s.b ? points : lines;
      const list = into.get(s.layer.id);
      if (list) list.push(s); else into.set(s.layer.id, [s]);
    }
    const m = new THREE.Object3D(), to = new THREE.Vector3();
    for (const [id, list] of lines) {
      const ghost = new THREE.InstancedMesh(this.tube, this.mats.get(id)!, list.length);
      const solid = mark ? null : new THREE.InstancedMesh(this.pipe, this.solid.get(id)!, list.length);
      const joints = mark ? null : new THREE.InstancedMesh(this.joint, this.solid.get(id)!, list.length + list.filter((s) => s.last).length);
      let jn = 0;
      list.forEach((s, i) => {
        const ya = this.yAt(s, s.a), yb = this.yAt(s, s.b);
        m.position.set((s.a[0] + s.b[0]) / 2, (ya + yb) / 2, (s.a[1] + s.b[1]) / 2);
        const len = Math.hypot(s.b[0] - s.a[0], yb - ya, s.b[1] - s.a[1]);
        m.lookAt(to.set(s.b[0], yb, s.b[1]));
        m.scale.set(s.r, s.r, len);
        m.updateMatrix();
        ghost.setMatrixAt(i, m.matrix);
        if (solid && joints) {
          m.scale.set(s.rr, s.rr, len);
          m.updateMatrix();
          solid.setMatrixAt(i, m.matrix);
          m.rotation.set(0, 0, 0);
          m.scale.setScalar(s.rr * 1.04);
          for (const [p, y] of s.last ? ([[s.a, ya], [s.b, yb]] as const) : ([[s.a, ya]] as const)) {
            m.position.set(p[0], y, p[1]);
            m.updateMatrix();
            joints.setMatrixAt(jn++, m.matrix);
          }
        }
      });
      ghost.userData.ghost = !mark;
      ghost.visible = mark || !this.xray;
      ghost.renderOrder = 10;
      ghost.frustumCulled = false;
      g.add(ghost);
      for (const mesh of [solid, joints]) if (mesh) { mesh.frustumCulled = false; g.add(mesh); }
    }
    for (const [id, list] of points) {
      // a marker through the ground, and (not for the click mark) the real chamber
      const ghost = new THREE.InstancedMesh(this.ball, this.mats.get(id)!, list.length);
      list.forEach((s, i) => {
        m.position.set(s.a[0], this.yAt(s, s.a), s.a[1]);
        m.rotation.set(0, 0, 0);
        m.scale.setScalar(s.r);
        m.updateMatrix();
        ghost.setMatrixAt(i, m.matrix);
      });
      ghost.userData.ghost = !mark;
      ghost.visible = mark || !this.xray;
      ghost.renderOrder = 11;
      ghost.frustumCulled = false;
      g.add(ghost);
      if (!mark) this.buildChambers(id, list, g);
    }
    return g;
  }

  /** U (see-through ground): the faint ghost goes, the real pipes and chambers show where they lie. */
  setXray(on: boolean): void {
    this.xray = on;
    for (const g of this.built.values()) g.traverse((o) => { if (o.userData.ghost) o.visible = !on; });
  }

  /** `at`: the world point looked from, or null to hide (the 2D map draws its own lines). */
  update(at: { x: number; z: number } | null): void {
    this.button.style.display = at ? '' : 'none';
    this.group.visible = this.shown && at !== null;
    this.info.style.display = this.group.visible && this.picked ? 'block' : 'none';
    if (!this.group.visible || !at) return;
    this.group.position.set(-this.origin.x, 0, -this.origin.z);
    const ci = Math.floor(at.x / CELL), cj = Math.floor(at.z / CELL);
    const want = new Set<string>();
    for (let i = -REACH; i <= REACH; i++) for (let j = -REACH; j <= REACH; j++) want.add(`${ci + i},${cj + j}`);
    for (const [key, g] of this.built) {
      if (want.has(key)) continue;
      this.group.remove(g);
      for (const mesh of g.children) (mesh as THREE.InstancedMesh).dispose();
      this.built.delete(key);
    }
    for (const key of want) {
      const segs = this.cells.get(key);
      if (!segs || this.built.has(key)) continue;
      const g = this.build(segs);
      this.built.set(key, g);
      this.group.add(g);
    }
  }
}
