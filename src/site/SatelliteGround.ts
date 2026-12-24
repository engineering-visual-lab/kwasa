import * as THREE from 'three';
import { TILE_CREDIT, localToUtm, tileUrl, toLonLat, toUtm, utmToLocal, type Georef } from './MapTiles';
import { applySiteHoles, siteTerrainMaterial } from './SiteTerrainMaterial';
import type { SiteTerrain } from './SiteTerrain';

/**
 * 3D ground mode switch (button bottom right, key N):
 *  - TERRAIN (default): the game ground, the same look all over the DEM area (SiteTerrainMaterial) and the road strips.
 *  - SATELLITE: the real satellite imagery (Esri World Imagery, free, no key) draped over the DEM ground, as a quadtree of tiles
 *    that gets finer towards the viewer (zoom 12 .. 17). The game ground, the road strips and the water bodies are hidden then.
 * Nothing is downloaded until Satellite is switched on. Tiles are placed through the same georeference as the 2D map.
 */
const D = Math.PI / 180;
const ROOT_Z = 12;
const MAX_Z = 17;
const RANGE = 6800; // m: a bit more than the camera far plane (6000 m)
const MAX_LOADS = 10;
const BUILD_PER_FRAME = 3;
const KEEP = 400; // frames an unused tile stays in memory

type State = 'new' | 'queued' | 'loading' | 'got' | 'ready' | 'failed';
interface Node {
  z: number;
  x: number;
  y: number;
  key: string;
  cx: number;
  cz: number;
  size: number;
  state: State;
  img?: HTMLImageElement;
  mesh?: THREE.Mesh;
  seen: number;
  dist: number;
  hide: boolean;
  dead: boolean;
  failedAt: number;
}

const lonOf = (x: number, z: number): number => (x / 2 ** z) * 360 - 180;
const latOf = (y: number, z: number): number => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / D;

export class SatelliteGround {
  private group = new THREE.Group();
  private nodes = new Map<string, Node>();
  private queue: Node[] = [];
  private got: Node[] = [];
  private active = 0;
  private frame = 0;
  private mode: 'terrain' | 'satellite' = 'terrain';
  private applied = false;
  private hidden = new Set<THREE.Object3D>();
  private georef: Georef;
  private terrainMat = siteTerrainMaterial(1.0);
  private button = document.createElement('button');
  private credit = document.createElement('a');

  constructor(private scene: THREE.Scene, private t: SiteTerrain, private origin: THREE.Vector3, private xray: () => boolean) {
    this.georef = t.meta.georef;
    this.group.name = 'satellite-ground';
    this.group.visible = false;
    scene.add(this.group);
    const b = this.button;
    b.style.cssText = 'position:fixed;right:8px;bottom:48px;z-index:900;padding:9px 14px;border:0;border-radius:8px;background:#fff;color:#123;font:700 13px system-ui;cursor:pointer';
    b.onclick = () => { this.flip(); b.blur(); };
    this.label();
    document.body.append(b);
    const c = this.credit;
    c.textContent = `Imagery: ${TILE_CREDIT.satellite.text}`;
    c.href = TILE_CREDIT.satellite.href;
    c.target = '_blank';
    c.rel = 'noopener';
    c.style.cssText = 'position:fixed;left:8px;bottom:2px;z-index:900;display:none;background:#fffc;color:#123;font:11px system-ui;padding:1px 6px;border-radius:4px';
    document.body.append(c);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyN' && !e.repeat && !(e.target instanceof HTMLInputElement) && this.button.style.display !== 'none') this.flip();
    });
    if (new URLSearchParams(location.search).has('sat')) this.mode = 'satellite';
    this.label();
  }

  private flip(): void {
    this.mode = this.mode === 'terrain' ? 'satellite' : 'terrain';
    this.label();
  }

  private label(): void {
    this.button.textContent = `GROUND: ${this.mode === 'satellite' ? 'SATELLITE' : 'TERRAIN'} (N)`;
  }

  /** The game ground of the DEM area, the road strips and the water bodies: what Satellite replaces. */
  private collect(): void {
    this.scene.traverse((o) => {
      if (o === this.group || this.hidden.has(o)) return;
      const mesh = o as THREE.Mesh;
      let target: THREE.Object3D | null = null;
      if (mesh.isMesh && mesh.material === this.terrainMat) target = mesh.parent instanceof THREE.LOD ? mesh.parent : mesh; // a LOD resets its levels' visibility itself
      else if (mesh.isMesh && o.name.startsWith('road-')) target = o;
      else if (o.name === 'land-roads' || o.name === 'land-water') target = o;
      if (!target || this.hidden.has(target)) return;
      this.hidden.add(target);
      target.visible = false;
    });
  }

  private apply(sat: boolean): void {
    this.applied = sat;
    this.group.visible = sat;
    this.credit.style.display = sat ? '' : 'none';
    if (sat) this.collect();
    else {
      for (const o of this.hidden) o.visible = true;
      this.hidden.clear();
    }
  }

  /** `at`: the world point looked from, or null when the 2D map is open (the game ground shows there). */
  update(at: { x: number; z: number } | null): void {
    this.button.style.display = at ? '' : 'none';
    const sat = !!at && this.mode === 'satellite';
    if (sat !== this.applied) this.apply(sat);
    if (!sat || !at) return;
    this.frame++;
    if (this.frame % 120 === 0) this.collect(); // late arrivals (road strips load after the ground)
    this.group.position.set(-this.origin.x, 0, -this.origin.z);

    const [lon, lat] = toLonLat(...localToUtm(this.georef, at.x, at.z));
    const n = 2 ** ROOT_Z;
    const tx = Math.floor(((lon + 180) / 360) * n);
    const ty = Math.floor(((1 - Math.asinh(Math.tan(lat * D)) / Math.PI) / 2) * n);
    const seen: Node[] = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) this.visit(ROOT_Z, tx + i, ty + j, at, seen, true);

    // downloads, nearest first
    this.queue = this.queue.filter((q) => {
      if (q.seen === this.frame) return true;
      q.state = 'new';
      return false;
    });
    this.queue.sort((a, b) => a.dist - b.dist);
    while (this.active < MAX_LOADS && this.queue.length) this.load(this.queue.shift()!);
    for (const q of this.nodes.values()) if (q.state === 'failed' && this.frame - q.failedAt > 600) q.state = 'new';
    // build a few meshes per frame
    for (let built = 0; built < BUILD_PER_FRAME && this.got.length; ) {
      const q = this.got.shift()!;
      if (q.dead || !q.img) continue;
      this.build(q);
      built++;
    }
    for (const q of this.nodes.values()) if (q.mesh) q.mesh.visible = q.seen === this.frame && !q.hide;
    // forget tiles that have not been needed for a while
    for (const [key, q] of this.nodes) {
      if (this.frame - q.seen < KEEP) continue;
      q.dead = true;
      if (q.mesh) {
        this.group.remove(q.mesh);
        q.mesh.geometry.dispose();
        const m = q.mesh.material as THREE.MeshLambertMaterial;
        m.map?.dispose();
        m.dispose();
      }
      this.nodes.delete(key);
    }
  }

  private node(z: number, x: number, y: number): Node {
    const key = `${z}/${x}/${y}`;
    let n = this.nodes.get(key);
    if (n) return n;
    const lon = lonOf(x + 0.5, z), lat = latOf(y + 0.5, z);
    const [cx, cz] = utmToLocal(this.georef, ...toUtm(lon, lat));
    n = { z, x, y, key, cx, cz, size: (40075016.7 * Math.cos(lat * D)) / 2 ** z, state: 'new', seen: this.frame, dist: 0, hide: false, dead: false, failedAt: 0 };
    this.nodes.set(key, n);
    return n;
  }

  private visit(z: number, x: number, y: number, at: { x: number; z: number }, out: Node[], root = false): Node | null {
    const n = this.node(z, x, y);
    n.dist = Math.hypot(n.cx - at.x, n.cz - at.z);
    if (root && n.dist - n.size * 0.75 > RANGE) return null;
    n.seen = this.frame;
    n.hide = false;
    out.push(n);
    if (n.state === 'new') { n.state = 'queued'; this.queue.push(n); }
    if (z < MAX_Z && n.dist < n.size * 1.15) {
      const kids: Node[] = [];
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        const k = this.visit(z + 1, x * 2 + i, y * 2 + j, at, out);
        if (k) kids.push(k);
      }
      // the parent is only hidden once all four finer tiles are there
      n.hide = kids.length === 4 && kids.every((k) => k.state === 'ready');
    }
    return n;
  }

  private load(n: Node): void {
    n.state = 'loading';
    this.active++;
    const img = new Image();
    img.crossOrigin = 'anonymous'; // needed to use the picture as a WebGL texture
    img.onload = () => {
      this.active--;
      if (n.dead) return;
      n.img = img;
      n.state = 'got';
      this.got.push(n);
    };
    img.onerror = () => {
      this.active--;
      n.state = 'failed';
      n.failedAt = this.frame;
    };
    img.src = tileUrl('satellite', n.z, n.x, n.y);
  }

  private ground(x: number, z: number): number {
    const t = this.t;
    return x >= t.x0 && x <= t.x1 && z >= t.z0 && z <= t.z1 ? t.visualAt(x, z) : t.heightAt(x, z);
  }

  /** The tile as a grid draped on the ground height: vertices through the same georeference as the 2D map. */
  private build(n: Node): void {
    const N = n.z >= 16 ? 40 : n.z >= 14 ? 32 : 48;
    const pos = new Float32Array((N + 1) * (N + 1) * 3);
    const uv = new Float32Array((N + 1) * (N + 1) * 2);
    let p = 0, q = 0;
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const u = i / N, v = j / N;
        const [x, z] = utmToLocal(this.georef, ...toUtm(lonOf(n.x + u, n.z), latOf(n.y + v, n.z)));
        pos[p++] = x - n.cx;
        pos[p++] = this.ground(x, z);
        pos[p++] = z - n.cz;
        uv[q++] = u;
        uv[q++] = 1 - v;
      }
    }
    const index: number[] = [];
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
        index.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(index);
    g.computeVertexNormals();
    const tex = new THREE.Texture(n.img!);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    const mat = new THREE.MeshLambertMaterial({ map: tex, color: new THREE.Color(1.3, 1.3, 1.3), polygonOffset: true, polygonOffsetFactor: -(n.z - 10), polygonOffsetUnits: -(n.z - 10) });
    mat.userData.ground = true; // U: see-through ground, to show the buried pipes
    if (this.xray()) { mat.transparent = true; mat.opacity = 0.28; mat.depthWrite = false; }
    mat.onBeforeCompile = (shader) => applySiteHoles(shader); // buried structures cut the ground here too
    mat.customProgramCacheKey = () => 'sat-ground-holes';
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.set(n.cx, 0, n.cz);
    mesh.receiveShadow = true;
    mesh.name = 'satellite-tile';
    mesh.frustumCulled = true;
    g.computeBoundingSphere();
    this.group.add(mesh);
    n.mesh = mesh;
    n.img = undefined;
    n.state = 'ready';
  }
}
