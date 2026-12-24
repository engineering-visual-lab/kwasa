import * as THREE from 'three';
import { siteFetch } from './siteFetch';
import { netFetch } from './netFetch';
import { MapTiles, TILE_CREDIT, type Georef } from './MapTiles';

/** Flat top view of the running 3D scene (orthographic), with the network drawn over it and an attribute table on click. */
type Pt = [number, number]; // local x (east), z (south)
type Layer = 'boundary' | 'structure' | 'pipe' | 'valve';
interface Feature { layer: Layer; pts: Pt[]; attr: Record<string, unknown>; el?: SVGElement }
interface NetFeature { k: 'point' | 'line' | 'poly'; p: Pt[]; a: Record<string, unknown>; box: number[] }
interface NetLayer { id: string; label: string; color: string; features: NetFeature[] }
const COLOR: Record<Layer, string> = { boundary: '#ffd166', structure: '#4cc9f0', pipe: '#ff4d6d', valve: '#80ed99' };
const NS = 'http://www.w3.org/2000/svg';
const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export interface View2DHost {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  origin: () => { x: number; z: number };
  focus: () => { x: number; z: number };
  goTo: (x: number, z: number) => void;
}

export class View2D {
  active = false;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4000);
  private cx = 0;
  private cz = 0;
  private k = 1; // screen px per metre
  private dirty = true;
  private size = '';
  private fog: THREE.Scene['fog'] = null;
  private hidden: THREE.Object3D[] = [];
  private features: Feature[] | null = null;
  private selected: Feature | null = null;
  private target: Pt | null = null; // last clicked spot: the 3D view opens there
  private pin = document.createElementNS(NS, 'circle');
  private off = new Set<Layer>();
  private net: NetLayer[] = [];
  private netOff = new Set<string>();
  private netSel: { layer: NetLayer; f: NetFeature } | null = null;
  private netState = '';
  private tiles?: MapTiles;
  private bg: 'street' | 'satellite' | 'plain' = 'street'; // satellite: no game terrain at all, only the imagery
  private gameOnly: HTMLInputElement[] = []; // Roads / Water bodies are game terrain: disabled on satellite
  private credit = document.createElement('a');
  private canvas = document.createElement('canvas');
  private ground = new THREE.Mesh(new THREE.PlaneGeometry(200000, 200000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x5c6b52, fog: false }));
  private root = document.createElement('div');
  private svg = document.createElementNS(NS, 'svg');
  private info = document.createElement('div');
  private bar = document.createElement('div');
  private button = document.createElement('button');

  constructor(container: HTMLElement, private host: View2DHost) {
    const box = 'position:fixed;background:#fff;color:#123;border-radius:8px;padding:8px 10px;font:13px system-ui;box-shadow:0 2px 8px #0004;';
    this.root.style.cssText = 'position:fixed;inset:0;z-index:1000;display:none;touch-action:none';
    this.svg.style.cssText = 'width:100%;height:100%';
    this.bar.style.cssText = box + 'left:8px;top:8px';
    this.info.style.cssText = box + 'right:8px;top:56px;max-width:min(360px,75vw);max-height:60vh;overflow:auto;display:none';
    this.button.style.cssText = box + 'left:50%;top:8px;transform:translateX(-50%);z-index:1001;border:2px solid #0b6ea8;font-size:17px;font-weight:700;padding:10px 22px;cursor:pointer';
    this.button.textContent = '2D MAP';
    this.button.onclick = () => {
      const t = this.active ? this.target : null;
      void this.toggle();
      if (t) this.host.goTo(t[0], t[1]);
    };
    for (const [a, v] of [['r', '9'], ['fill', 'none'], ['stroke', '#fff'], ['stroke-width', '4'], ['pointer-events', 'none']]) this.pin.setAttribute(a, v);
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    this.svg.style.position = 'absolute';
    this.ground.position.y = -30;
    this.bar.style.maxHeight = '75vh';
    this.bar.style.overflow = 'auto';
    this.root.append(this.canvas, this.svg, this.bar, this.info);
    container.append(this.root, this.button);
    for (const layer of Object.keys(COLOR) as Layer[]) {
      const l = document.createElement('label');
      l.style.display = 'block';
      l.innerHTML = `<input type="checkbox" checked> <span style="color:${COLOR[layer]}">■</span> ${layer}`;
      l.querySelector('input')!.onchange = (e) => {
        if ((e.target as HTMLInputElement).checked) this.off.delete(layer); else this.off.add(layer);
        this.dirty = true;
      };
      this.bar.append(l);
    }
    for (const [name, label] of [['land-roads', 'Roads'], ['land-water', 'Water bodies']]) {
      const l = document.createElement('label');
      l.style.display = 'block';
      l.innerHTML = `<input type="checkbox" checked> ${label}`;
      l.querySelector('input')!.onchange = (e) => {
        const o = host.scene.getObjectByName(name);
        if (o) o.visible = (e.target as HTMLInputElement).checked;
        this.dirty = true;
      };
      this.gameOnly.push(l.querySelector('input')!);
      this.bar.append(l);
    }
    for (const [id, label] of [['satellite', 'Satellite'], ['plain', 'Plain'], ['street', 'Street map']] as const) {
      const l = document.createElement('label');
      l.style.marginRight = '10px';
      l.innerHTML = `<input type="radio" name="v2d-bg"${id === this.bg ? ' checked' : ''}> ${label}`;
      l.querySelector('input')!.onchange = () => {
        this.bg = id;
        for (const c of this.gameOnly) c.disabled = id === 'satellite';
        this.root.style.background = id === 'satellite' ? '#0d1b24' : ''; // hides the 3D canvas underneath
        this.dirty = true;
      };
      this.bar.prepend(l);
    }
    this.credit.target = '_blank';
    this.credit.rel = 'noopener';
    this.credit.style.cssText = 'position:absolute;right:4px;bottom:2px;background:#fffc;color:#123;font:11px system-ui;padding:1px 5px';
    this.root.append(this.credit);
    void siteFetch('terrain.json').then((r) => r.json()).then((t: { georef: Georef }) => {
      this.tiles = new MapTiles(t.georef, () => { this.dirty = true; });
      this.dirty = true;
    }).catch((err) => console.error(err));
    this.controls();
  }

  async toggle(): Promise<void> {
    const { renderer, scene } = this.host;
    this.active = !this.active;
    this.button.textContent = this.active ? '3D VIEW' : '2D MAP';
    this.root.style.display = this.active ? 'block' : 'none';
    renderer.shadowMap.autoUpdate = !this.active;
    if (!this.active) {
      scene.fog = this.fog;
      scene.remove(this.ground);
      for (const o of this.hidden) o.visible = true;
      return;
    }
    document.exitPointerLock?.();
    this.fog = scene.fog;
    scene.fog = null;
    scene.add(this.ground);
    this.hidden = [];
    scene.traverse((o) => { if (o.name.startsWith('trees-') && o.visible) { o.visible = false; this.hidden.push(o); } });
    const f = this.host.focus();
    this.cx = f.x;
    this.cz = f.z;
    this.k = Math.min(innerWidth, innerHeight) / 500;
    this.netSel = null;
    if (!this.netState) void this.loadNetwork();
    this.dirty = true;
    this.target = null;
    if (!this.features) {
      try { this.features = await loadFeatures(); this.dirty = true; }
      catch (err) { console.error(err); this.show(null, 'Network data could not be loaded'); }
    }
  }

  /** Called by the engine every frame while active; draws only when something changed. */
  render(): void {
    const size = `${innerWidth}x${innerHeight}`;
    if (!this.dirty && size === this.size) return;
    this.dirty = false;
    this.size = size;
    const o = this.host.origin();
    const w = innerWidth / this.k / 2, h = innerHeight / this.k / 2;
    Object.assign(this.cam, { left: -w, right: w, top: h, bottom: -h });
    this.cam.position.set(this.cx - o.x, 1500, this.cz - o.z);
    this.cam.up.set(0, 0, -1);
    this.cam.lookAt(this.cx - o.x, 0, this.cz - o.z);
    this.cam.updateProjectionMatrix();
    if (this.bg !== 'satellite') this.host.renderer.render(this.host.scene, this.cam); // satellite: game terrain is not drawn at all
    this.drawFeatures();
    this.drawNetwork();
    this.drawPin();
  }

  private screen([x, z]: Pt): string {
    return `${((x - this.cx) * this.k + innerWidth / 2).toFixed(1)},${((z - this.cz) * this.k + innerHeight / 2).toFixed(1)}`;
  }

  private drawFeatures(): void {
    for (const f of this.features ?? []) {
      if (!f.el) {
        f.el = document.createElementNS(NS, f.layer === 'valve' ? 'circle' : f.layer === 'pipe' ? 'polyline' : 'polygon');
        f.el.dataset.i = String(this.features!.indexOf(f));
        this.svg.append(f.el);
      }
      const el = f.el, color = f === this.selected ? '#ff9f1c' : COLOR[f.layer];
      el.style.display = this.off.has(f.layer) || (f.layer === 'valve' && this.k < 0.25) ? 'none' : '';
      el.style.cursor = 'pointer';
      el.setAttribute('stroke', color);
      el.setAttribute('stroke-width', f === this.selected ? '6' : f.layer === 'pipe' ? '4' : '2');
      el.setAttribute('fill', f.layer === 'valve' ? color : f.layer === 'structure' ? color : 'none');
      el.setAttribute('fill-opacity', f.layer === 'valve' ? '1' : '0.25');
      if (f.layer === 'valve') {
        const [x, y] = this.screen(f.pts[0]).split(',');
        el.setAttribute('cx', x); el.setAttribute('cy', y); el.setAttribute('r', '6');
      } else el.setAttribute('points', f.pts.map((p) => this.screen(p)).join(' '));
    }
  }

  private drawPin(): void {
    this.pin.style.display = this.target ? '' : 'none';
    if (!this.target) return;
    const [x, y] = this.screen(this.target).split(',');
    this.pin.setAttribute('cx', x);
    this.pin.setAttribute('cy', y);
    this.svg.append(this.pin); // on top
  }

  private show(f: Feature | null, message = ''): void {
    this.netSel = null;
    this.selected = f;
    this.dirty = true;
    this.info.style.display = f || message ? 'block' : 'none';
    if (!f) { this.info.textContent = message; return; }
    this.info.innerHTML = `<b>${f.layer}</b><table>${Object.entries(f.attr).map(([a, v]) => `<tr><th align="left">${esc(a)}</th><td>${esc(v)}</td></tr>`).join('')}</table><button>View here in 3D</button>`;
    this.info.querySelector('button')!.onclick = () => {
      const [x, z] = f.pts[Math.floor(f.pts.length / 2)];
      void this.toggle();
      this.host.goTo(x, z);
    };
  }

  private async loadNetwork(): Promise<void> {
    this.netState = 'loading';
    const note = document.createElement('div');
    note.textContent = 'Loading network…';
    this.bar.append(note);
    try {
      this.net = (await netFetch<{ layers: NetLayer[] }>('network.bin')).layers;
    } catch (err) {
      console.error(err);
      note.textContent = 'Network data missing (run encrypt_network.bat)';
      this.netState = '';
      setTimeout(() => note.remove(), 6000);
      return;
    }
    note.remove();
    this.netState = 'ready';
    for (const layer of this.net) {
      for (const f of layer.features) {
        const xs = f.p.map((q) => q[0]), zs = f.p.map((q) => q[1]);
        f.box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
      }
      const l = document.createElement('label');
      l.style.display = 'block';
      l.innerHTML = `<input type="checkbox" checked> <span style="color:${layer.color === '#ffffff' ? '#777' : layer.color}">■</span> ${esc(layer.label)} (${layer.features.length})`;
      l.querySelector('input')!.onchange = (e) => {
        if ((e.target as HTMLInputElement).checked) this.netOff.delete(layer.id); else this.netOff.add(layer.id);
        this.dirty = true;
      };
      this.bar.append(l);
    }
    const all = document.createElement('button');
    all.textContent = 'Show whole network';
    all.onclick = () => {
      const boxes = this.net.flatMap((l) => l.features.map((f) => f.box));
      const min = (i: number) => boxes.reduce((m, b) => Math.min(m, b[i]), Infinity);
      const max = (i: number) => boxes.reduce((m, b) => Math.max(m, b[i]), -Infinity);
      this.cx = (min(0) + max(2)) / 2;
      this.cz = (min(1) + max(3)) / 2;
      this.k = Math.min(innerWidth / (max(2) - min(0)), innerHeight / (max(3) - min(1))) * 0.9;
      this.dirty = true;
    };
    this.bar.append(all);
    this.dirty = true;
  }

  private drawNetwork(): void {
    const g = this.canvas.getContext('2d')!;
    const r = devicePixelRatio || 1;
    this.canvas.width = innerWidth * r;
    this.canvas.height = innerHeight * r;
    g.setTransform(r, 0, 0, r, 0, 0);
    const credit = this.bg === 'plain' ? null : TILE_CREDIT[this.bg];
    this.credit.style.display = credit ? '' : 'none';
    if (credit) { this.credit.textContent = credit.text; this.credit.href = credit.href; }
    if (this.bg !== 'plain') this.tiles?.draw(g, this.cx, this.cz, this.k, r, this.bg);
    const hw = innerWidth / 2 / this.k, hh = innerHeight / 2 / this.k;
    const sx = (x: number) => (x - this.cx) * this.k + innerWidth / 2;
    const sy = (z: number) => (z - this.cz) * this.k + innerHeight / 2;
    const stroke = (layer: NetLayer, f: NetFeature): void => {
      if (f.k === 'point') {
        g.moveTo(sx(f.p[0][0]) + 4, sy(f.p[0][1]));
        g.arc(sx(f.p[0][0]), sy(f.p[0][1]), 4, 0, 7);
      } else f.p.forEach((q, i) => (i ? g.lineTo(sx(q[0]), sy(q[1])) : g.moveTo(sx(q[0]), sy(q[1]))));
    };
    for (const layer of this.net) {
      if (this.netOff.has(layer.id)) continue;
      const point = layer.features[0].k === 'point';
      if (point && this.k < 0.25) continue; // points would hide the pipes when zoomed far out
      g.beginPath();
      for (const f of layer.features) {
        const b = f.box;
        if (b[2] < this.cx - hw || b[0] > this.cx + hw || b[3] < this.cz - hh || b[1] > this.cz + hh) continue;
        stroke(layer, f);
      }
      g.strokeStyle = g.fillStyle = this.bg === 'street' && layer.id === 'zone' ? '#555' : layer.color; // white would not show on the map
      g.lineWidth = layer.id.startsWith('main') ? 3.5 : layer.id === 'zone' ? 2 : 1.6;
      if (point) g.fill(); else g.stroke();
    }
    if (this.netSel) {
      g.beginPath();
      stroke(this.netSel.layer, this.netSel.f);
      g.strokeStyle = '#ffea00';
      g.lineWidth = 7;
      g.stroke();
    }
  }

  private pickNetwork(at: Pt): void {
    const reach = 8 / this.k;
    let best = reach, found: { layer: NetLayer; f: NetFeature } | null = null;
    for (const layer of this.net) {
      if (this.netOff.has(layer.id)) continue;
      if (layer.features[0].k === 'point' && this.k < 0.25) continue;
      for (const f of layer.features) {
        const b = f.box;
        if (at[0] < b[0] - reach || at[0] > b[2] + reach || at[1] < b[1] - reach || at[1] > b[3] + reach) continue;
        for (let i = 0; i < f.p.length; i++) {
          const a = f.p[i], c = f.p[Math.min(i + 1, f.p.length - 1)];
          const dx = c[0] - a[0], dz = c[1] - a[1];
          const t = THREE.MathUtils.clamp(((at[0] - a[0]) * dx + (at[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
          let d = Math.hypot(at[0] - a[0] - t * dx, at[1] - a[1] - t * dz);
          if (f.k === 'point') d *= 0.5; // a valve wins over the pipe under it
          if (d < best) { best = d; found = { layer, f }; }
        }
      }
    }
    this.show(null);
    if (!found) return;
    this.netSel = found;
    this.info.style.display = 'block';
    this.info.innerHTML = `<b>${esc(found.layer.label)}</b><table>${Object.entries(found.f.a).map(([a, v]) => `<tr><th align="left">${esc(a)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`;
  }

  private controls(): void {
    const down = new Map<number, Pt>();
    let moved = 0;
    let hit: Feature | null = null;
    const zoom = (s: number, x: number, y: number): void => {
      const wx = this.cx + (x - innerWidth / 2) / this.k, wz = this.cz + (y - innerHeight / 2) / this.k;
      this.k = THREE.MathUtils.clamp(this.k * s, 0.008, 40);
      this.cx = wx - (x - innerWidth / 2) / this.k;
      this.cz = wz - (y - innerHeight / 2) / this.k;
      this.dirty = true;
    };
    this.svg.onpointerdown = (e) => {
      if (!down.size) { moved = 0; const i = (e.target as SVGElement).dataset.i; hit = i ? this.features![Number(i)] : null; }
      this.svg.setPointerCapture(e.pointerId);
      down.set(e.pointerId, [e.clientX, e.clientY]);
    };
    this.svg.onpointermove = (e) => {
      const a = down.get(e.pointerId);
      if (!a) return;
      const b: Pt = [e.clientX, e.clientY];
      const other = [...down].find(([id]) => id !== e.pointerId)?.[1];
      down.set(e.pointerId, b);
      moved += Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (other) {
        moved += 10;
        zoom(Math.hypot(b[0] - other[0], b[1] - other[1]) / (Math.hypot(a[0] - other[0], a[1] - other[1]) || 1), (b[0] + other[0]) / 2, (b[1] + other[1]) / 2);
      } else {
        this.cx -= (b[0] - a[0]) / this.k;
        this.cz -= (b[1] - a[1]) / this.k;
        this.dirty = true;
      }
    };
    this.svg.onpointerup = (e) => { down.delete(e.pointerId); if (down.size || moved >= 6) return;
      this.target = [this.cx + (e.clientX - innerWidth / 2) / this.k, this.cz + (e.clientY - innerHeight / 2) / this.k];
      if (hit) this.show(hit); else this.pickNetwork(this.target);
    };
    this.svg.onpointercancel = (e) => { down.delete(e.pointerId); };
    this.root.onwheel = (e) => {
      if (this.info.contains(e.target as Node)) return;
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX, e.clientY);
    };
  }
}

/** The same files the 3D scene is built from, so 2D and 3D always agree. */
async function loadFeatures(): Promise<Feature[]> {
  const load = async (n: string) => (await siteFetch(n)).json();
  const [pipes, wtp, intake] = await Promise.all([load('pipes.json'), load('wtp.json'), load('intake.json')]);
  const out: Feature[] = [];
  const count: Record<string, number> = {};
  const add = (layer: Layer, prefix: string, pts: Pt[], attr: Record<string, unknown>): string => {
    const id = `${prefix}-${String((count[prefix] = (count[prefix] ?? 0) + 1)).padStart(4, '0')}`;
    out.push({ layer, pts, attr: { ID: id, ...attr } });
    return id;
  };
  const rect = (o: { x: number; z: number; yaw: number; w: number; d: number }): Pt[] => {
    const c = Math.cos(o.yaw), s = Math.sin(o.yaw), w = o.w / 2, d = o.d / 2;
    return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => [o.x + a * c + b * s, o.z - a * s + b * c]);
  };
  // draw order: boundaries below, then structures, pipes, valves on top
  for (const [site, data] of [['WTP', wtp], ['INTAKE', intake]] as const) add('boundary', 'BND', data.boundary, { NAME: `${site} boundary`, SITE: site });
  for (const [site, data] of [['WTP', wtp], ['INTAKE', intake]] as const) {
    const items = site === 'WTP' ? [data.ipr.water, ...data.structures] : data.structures;
    for (const o of items) add('structure', 'STR', rect(o), { NAME: o.name, TYPE: o.kind, SITE: site, WIDTH_M: +o.w.toFixed(2), DEPTH_M: +o.d.toFixed(2), HEIGHT_M: o.h === undefined ? '' : +o.h.toFixed(2) });
  }
  const t = wtp.oht;
  add('structure', 'STR', rect({ x: t.x, z: t.z, yaw: 0, w: 2 * t.r, d: 2 * t.r }), { NAME: 'Overhead tank', TYPE: 'oht', SITE: 'WTP', HEIGHT_M: t.h, CAPACITY: t.capacity });
  const ids: Record<string, string> = {};
  for (const l of pipes.lines) {
    const full: number[][] = l.pts;
    let length = 0;
    for (let i = 1; i < full.length; i++) length += Math.hypot(full[i][0] - full[i - 1][0], full[i][1] - full[i - 1][1], l.buried ? 0 : full[i][2] - full[i - 1][2]);
    ids[l.id] = add('pipe', 'PIPE', full.map((p) => [p[0], l.buried ? p[1] : p[2]] as Pt), { NAME: l.name, DN_MM: l.dn, OD_M: l.od, MATERIAL: String(l.material).toUpperCase(), BURIED: l.buried, LENGTH_M: +length.toFixed(1) });
  }
  for (const v of pipes.valves) add('valve', 'VLV', [v.at], { NAME: v.name, TAG: v.id, TYPE: String(v.kind).toUpperCase(), DN_MM: v.dn, PIPE_ID: ids[v.line] });
  return out;
}
