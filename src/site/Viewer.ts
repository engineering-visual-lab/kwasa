import * as THREE from 'three';
import type { FloatingOrigin } from '../world/FloatingOrigin';
import type { SiteTerrain } from './SiteTerrain';
import { Settings } from './SiteSettings';

/** A CCTV camera: fixed position and the point it watches (site metres). */
export interface Cctv { site: string; name: string; pos: THREE.Vector3; look: THREE.Vector3 }
interface Hooks { night(): void; pipes(): void; names(): void; tour(): void; scada(): void; goto(): void }

const CSS = `
.vw button{font:14px system-ui,sans-serif;color:#e8f0f3;background:rgba(16,30,38,.86);border:1px solid #46606e;border-radius:8px;padding:9px 12px;cursor:pointer;touch-action:none;user-select:none}
.vw button.on{background:#1f7a5c;border-color:#48b891}
.vw-top{position:fixed;top:calc(10px + env(safe-area-inset-top,0px));right:10px;z-index:6}
.vw-panel{position:fixed;top:calc(58px + env(safe-area-inset-top,0px));right:10px;bottom:10px;width:min(250px,70vw);overflow:auto;display:flex;flex-direction:column;gap:6px;z-index:6}
.vw-row{display:flex;gap:6px}.vw-row button{flex:1}
.vw-panel input{width:100%}
.vw-panel>*{flex-shrink:0}
.vw-panel select,.vw-panel input[type=search]{box-sizing:border-box;width:100%;font:14px system-ui,sans-serif;color:#e8f0f3;background:rgba(16,30,38,.94);border:1px solid #46606e;border-radius:8px;padding:9px 10px}
.vw-list{display:flex;flex-direction:column;gap:4px;max-height:38vh;overflow:auto}
.vw-list button{text-align:left;flex-shrink:0}
.vw-tag{position:fixed;top:calc(10px + env(safe-area-inset-top,0px));left:10px;z-index:5;font:14px system-ui;color:#fff;background:rgba(0,0,0,.55);padding:6px 10px;border-radius:6px;pointer-events:none}
.vw-stick{position:fixed;left:18px;bottom:46px;width:120px;height:120px;border-radius:50%;background:rgba(16,30,38,.45);border:1px solid #6d8794;touch-action:none;z-index:5}
.vw-stick i{position:absolute;left:35px;top:35px;width:50px;height:50px;border-radius:50%;background:rgba(232,240,243,.75)}
.vw-ud{position:fixed;left:152px;bottom:46px;display:flex;flex-direction:column;gap:10px;z-index:5}
`;

/** The only camera of the site: free flight, or a look-around / zoom view from a CCTV position. */
export class Viewer {
  private pos = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0;
  private fov = Settings.get().fov;
  private cam = -1;
  private keys = new Set<string>();
  private stick = { x: 0, y: 0 };
  private lift = 0;
  private tag = document.createElement('div');
  private panel = document.createElement('div');
  private free!: HTMLButtonElement;
  private search = document.createElement('input');
  private list = document.createElement('div');
  private items: HTMLButtonElement[] = [];

  constructor(
    parent: HTMLElement,
    canvas: HTMLCanvasElement,
    private camera: THREE.PerspectiveCamera,
    private origin: FloatingOrigin,
    private terrain: SiteTerrain,
    private cams: Cctv[],
    hooks: Hooks,
  ) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    const ui = document.createElement('div');
    ui.className = 'vw';
    parent.appendChild(ui);
    this.tag.className = 'vw-tag';
    this.panel.className = 'vw-panel';
    const button = (text: string, onClick?: () => void, into: HTMLElement = this.panel) => {
      const b = document.createElement('button');
      b.textContent = text;
      if (onClick) b.addEventListener('click', onClick);
      into.appendChild(b);
      return b;
    };
    const top = button('Hide panel', undefined, ui);
    top.className = 'vw-top';
    top.addEventListener('click', () => {
      const hide = this.panel.style.display !== 'none';
      this.panel.style.display = hide ? 'none' : '';
      top.textContent = hide ? 'Show cameras' : 'Hide panel';
    });
    this.free = button('Free camera', () => this.select(-1));
    this.cameraPicker(button);
    const row = document.createElement('div');
    row.className = 'vw-row';
    this.panel.appendChild(row);
    button('Day / night', hooks.night, row);
    button('Pipes', hooks.pipes, row);
    button('Names', hooks.names, row);
    const row2 = document.createElement('div');
    row2.className = 'vw-row';
    this.panel.appendChild(row2);
    button('Tour', hooks.tour, row2);
    button('SCADA', hooks.scada, row2);
    button('Go to', hooks.goto, row2);
    const sound = button('', () => {
      Settings.set('sound', !Settings.get().sound);
      label();
    });
    const label = () => (sound.textContent = Settings.get().sound ? 'Sound on' : 'Sound off');
    label();
    const vol = document.createElement('input');
    vol.type = 'range';
    vol.min = '0';
    vol.max = '0.6';
    vol.step = '0.02';
    vol.value = String(Settings.get().volume);
    vol.setAttribute('aria-label', 'Volume');
    vol.addEventListener('input', () => Settings.set('volume', Number(vol.value)));
    this.panel.appendChild(vol);
    ui.append(this.tag, this.panel);

    this.touchUi(ui, button);
    this.lookInput(canvas);
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    this.select(cams.length ? 0 : -1);
  }

  /** Site drop-down, then a search box that opens the list of that site's cameras. */
  private cameraPicker(button: (t: string, f?: () => void, into?: HTMLElement) => HTMLButtonElement): void {
    const site = document.createElement('select');
    site.setAttribute('aria-label', 'Site');
    for (const name of new Set(this.cams.map((c) => c.site))) site.add(new Option(name, name));
    this.search.type = 'search';
    this.search.setAttribute('aria-label', 'Search camera');
    this.list.className = 'vw-list';
    this.list.style.display = 'none';
    const filter = () => {
      const q = this.search.value.trim().toLowerCase();
      this.items.forEach((b, i) => {
        const c = this.cams[i];
        b.style.display = c.site === site.value && `cam ${i + 1} ${c.name}`.toLowerCase().includes(q) ? '' : 'none';
      });
    };
    const show = (on: boolean) => {
      this.list.style.display = on ? '' : 'none';
      if (on) filter();
    };
    this.items = this.cams.map((c, i) => button(`CAM ${i + 1}: ${c.name}`, () => {
      this.select(i);
      this.search.value = '';
      this.search.blur();
      show(false);
    }, this.list));
    this.panel.append(site, this.search, this.list);
    site.addEventListener('change', () => {
      site.blur();
      this.search.value = '';
      show(true);
    });
    this.search.addEventListener('focus', () => show(true));
    this.search.addEventListener('click', () => show(true));
    this.search.addEventListener('input', () => show(true));
    this.search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { this.search.blur(); show(false); }
      if (e.key === 'Enter') this.items.find((b) => b.style.display !== 'none')?.click();
    });
  }

  private touchUi(ui: HTMLElement, button: (t: string, f?: () => void, into?: HTMLElement) => HTMLButtonElement): void {
    if (!matchMedia('(pointer: coarse)').matches && !/[?&]touch=1/.test(location.search)) return;
    this.panel.style.display = 'none';
    (ui.querySelector('.vw-top') as HTMLButtonElement).textContent = 'Show cameras';
    const pad = document.createElement('div');
    pad.className = 'vw-stick';
    const knob = document.createElement('i');
    pad.appendChild(knob);
    ui.appendChild(pad);
    const move = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect();
      let x = (e.clientX - r.left - r.width / 2) / (r.width / 2);
      let y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
      const l = Math.max(1, Math.hypot(x, y));
      x /= l;
      y /= l;
      this.stick = { x, y };
      knob.style.transform = `translate(${x * 35}px,${y * 35}px)`;
    };
    const stop = () => {
      this.stick = { x: 0, y: 0 };
      knob.style.transform = '';
    };
    pad.addEventListener('pointerdown', (e) => {
      pad.setPointerCapture(e.pointerId);
      move(e);
    });
    pad.addEventListener('pointermove', (e) => pad.hasPointerCapture(e.pointerId) && move(e));
    pad.addEventListener('pointerup', stop);
    pad.addEventListener('pointercancel', stop);
    const col = document.createElement('div');
    col.className = 'vw-ud';
    ui.appendChild(col);
    for (const [text, v] of [['Up', 1], ['Down', -1]] as const) {
      const b = button(text, undefined, col);
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture(e.pointerId);
        this.lift = v;
      });
      b.addEventListener('pointerup', () => (this.lift = 0));
      b.addEventListener('pointercancel', () => (this.lift = 0));
    }
  }

  /** Drag to look (mouse or finger); wheel or two-finger pinch: zoom on a CCTV, speed / distance in free flight. */
  private lookInput(el: HTMLElement): void {
    const pts = new Map<number, { x: number; y: number }>();
    const zoom = (k: number) => {
      if (this.cam >= 0) this.fov = THREE.MathUtils.clamp(this.fov * k, 15, 80);
      else this.pos.addScaledVector(this.camera.getWorldDirection(new THREE.Vector3()), (1 - k) * 80);
    };
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    el.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const other = [...pts].find(([id]) => id !== e.pointerId)?.[1];
      if (other) {
        const a = Math.hypot(p.x - other.x, p.y - other.y);
        const b = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        if (a > 10 && b > 10) zoom(a / b);
      } else {
        const s = 0.004 * Settings.get().mouse * (this.fov / Settings.get().fov);
        this.yaw += (e.clientX - p.x) * s;
        this.pitch = THREE.MathUtils.clamp(this.pitch + (e.clientY - p.y) * s, -1.5, 1.5);
      }
      p.x = e.clientX;
      p.y = e.clientY;
    });
    const end = (e: PointerEvent) => pts.delete(e.pointerId);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', (e) => zoom(Math.exp(e.deltaY * 0.001)), { passive: true });
  }

  /** A CCTV moved: take its new place if it is the one in use. */
  refresh(i: number): void {
    if (this.cam === i) this.select(i);
  }

  /** Free camera at a site point, looking at another. */
  place(pos: THREE.Vector3, look: THREE.Vector3): void {
    this.select(-1);
    this.pos.copy(pos);
    const d = look.clone().sub(pos).normalize();
    this.yaw = Math.atan2(-d.x, -d.z);
    this.pitch = Math.asin(d.y);
  }

  /** The guided tour moved the camera: carry on from there afterwards. */
  follow(): void {
    if (this.cam >= 0) this.select(-1);
    this.origin.toWorld(this.camera.position, this.pos);
    const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.yaw = e.y;
    this.pitch = e.x;
  }

  get heading(): number { return this.yaw; }
  get mode(): string { return this.cam >= 0 ? `CCTV ${this.cam + 1}` : 'Free camera'; }

  private select(i: number): void {
    this.cam = i;
    this.free.classList.toggle('on', i < 0);
    this.items.forEach((b, k) => b.classList.toggle('on', k === i));
    this.search.placeholder = i < 0 ? 'Search camera…' : `CAM ${i + 1}: ${this.cams[i].name}`;
    const c = this.cams[i];
    this.fov = Settings.get().fov;
    if (!c) return;
    this.pos.copy(c.pos);
    const d = c.look.clone().sub(c.pos).normalize();
    this.yaw = Math.atan2(-d.x, -d.z);
    this.pitch = Math.asin(d.y);
  }

  update(dt: number): void {
    const k = (...c: string[]) => (c.some((x) => this.keys.has(x)) ? 1 : 0);
    const fwd = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') - this.stick.y;
    const side = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.stick.x;
    const up = k('KeyE', 'Space') - k('KeyQ', 'KeyC') + this.lift;
    // moving leaves a CCTV and flies on from the same spot
    if (this.cam >= 0 && (fwd || side || up)) this.select(-1);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    if (this.cam < 0) {
      const speed = (k('ShiftLeft', 'ShiftRight') ? 90 : 25) * dt;
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const r = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      this.pos.addScaledVector(f, fwd * speed).addScaledVector(r, side * speed);
      this.pos.y += up * speed;
      const t = this.terrain;
      // the plant map, widened to reach every camera (the KWASA building is far outside it)
      const xs = this.cams.map((c) => c.pos.x), zs = this.cams.map((c) => c.pos.z);
      this.pos.x = THREE.MathUtils.clamp(this.pos.x, Math.min(t.x0, ...xs) - 200, Math.max(t.x1, ...xs) + 200);
      this.pos.z = THREE.MathUtils.clamp(this.pos.z, Math.min(t.z0, ...zs) - 200, Math.max(t.z1, ...zs) + 200);
      this.pos.y = THREE.MathUtils.clamp(this.pos.y, Math.max(t.heightAt(this.pos.x, this.pos.z), t.water) + 1.2, 800);
    }
    this.origin.toLocal(this.pos, this.camera.position);
    if (this.camera.fov !== this.fov) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
    const c = this.cams[this.cam];
    this.tag.textContent = c ? `● CAM ${this.cam + 1}  ${c.name}  ${new Date().toLocaleTimeString()}` : 'Free camera';
  }
}
