import type * as THREE from 'three';
import type { SiteTerrain } from './SiteTerrain';
import { Settings } from './SiteSettings';

const CSS = `
.sh-panel{position:absolute;font:13px/1.45 system-ui,"Noto Sans Bengali",sans-serif;color:#eef3f5;background:rgba(12,20,26,.72);border-radius:10px;padding:8px 12px;pointer-events:none;backdrop-filter:blur(4px)}
.sh-info{left:12px;top:52px;min-width:230px}
.sh-info b{color:#8fd3ff;font-weight:600}
.sh-help{left:12px;bottom:12px;max-width:560px}
.sh-help kbd{display:inline-block;min-width:16px;padding:0 5px;margin-right:4px;border-radius:4px;background:#2b3a44;border:1px solid #47606e;font:12px monospace;text-align:center}
.sh-map{left:12px;top:150px;padding:6px;pointer-events:auto}
.sh-map canvas{display:block;border-radius:6px}
.sh-toast{left:50%;top:18%;transform:translateX(-50%);font-size:15px;opacity:0;transition:opacity .3s}
.sh-prompt{left:50%;bottom:22%;transform:translateX(-50%);font-size:15px}
@media (pointer:coarse){.sh-help,.sh-info{display:none}}
.sh-cross{position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px;border-radius:50%;background:rgba(255,255,255,.75);pointer-events:none}
`;

/** What the mini map shows besides the river: roads (local x, z points, width m) and the plant sites (boundary polygons). */
export interface SiteMapData {
  roads: { pts: [number, number][]; width: number; major?: boolean }[];
  sites: { name: string; poly: [number, number][] }[];
}

/** Small on-screen panels: where you are (real UTM coordinates), keys, a drawn mini map of the game (river, roads, plant sites). */
export class SiteHud {
  private info: HTMLDivElement;
  private help: HTMLDivElement;
  private mapBox: HTMLDivElement;
  private map: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement;
  private toastEl: HTMLDivElement;
  private toastTimer = 0;
  private frame = 0;

  constructor(parent: HTMLElement, private terrain: SiteTerrain, mapData: SiteMapData) {
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    const div = (cls: string): HTMLDivElement => {
      const d = document.createElement('div');
      d.className = 'sh-panel ' + cls;
      parent.appendChild(d);
      return d;
    };
    this.info = div('sh-info');
    this.help = div('sh-help');
    this.help.innerHTML = [
      '<b>Afilgate WTP site</b> · free camera · drag to look',
      '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> fly · <kbd>Q</kbd>/<kbd>E</kbd> down/up · <kbd>Shift</kbd> fast · wheel zoom',
      '<kbd>M</kbd> mini map · <kbd>O</kbd> pump / valve / gate · <kbd>L</kbd> light switch · <kbd>U</kbd> buried pipes · <kbd>\\</kbd> day / night / cycle · <kbd>I</kbd> labels · <kbd>K</kbd> sound · <kbd>N</kbd> satellite · <kbd>Y</kbd> tour (<kbd>,</kbd> <kbd>.</kbd> <kbd>B</kbd>) · <kbd>0</kbd> go to · <kbd>Esc</kbd> settings · <kbd>H</kbd> hide',
    ].join('<br>');
    this.mapBox = div('sh-map');
    this.map = document.createElement('canvas');
    // square mini map: the full north-south extent, scrolled east-west with the player
    const w = Math.min(160, Math.round(window.innerWidth * 0.3));
    this.map.width = w;
    this.map.height = w;
    this.mapBox.appendChild(this.map);
    this.ctx = this.map.getContext('2d')!;
    this.base = drawBaseMap(terrain, mapData, Math.round((w * (terrain.x1 - terrain.x0)) / (terrain.z1 - terrain.z0)) * 2, w * 2);
    this.toastEl = div('sh-toast');
    Settings.watch((st) => {
      this.help.style.display = st.help && !this.quiet ? '' : 'none';
      this.mapBox.style.display = st.minimap ? '' : 'none';
      this.info.style.display = st.info ? '' : 'none';
    });
  }

  private quiet = false;
  /** Hide the help card (during the guided tour, where the subtitles go). */
  setQuiet(q: boolean): void {
    if (q === this.quiet) return;
    this.quiet = q;
    this.help.style.display = Settings.get().help && !q ? '' : 'none';
  }

  toggleHelp(): void {
    Settings.set('help', !Settings.get().help);
  }

  toggleMap(): void {
    Settings.set('minimap', !Settings.get().minimap);
  }

  toast(text: string, ms = 3500): void {
    this.toastEl.textContent = text;
    this.toastEl.style.opacity = '1';
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toastEl.style.opacity = '0'), ms);
  }

  update(focus: THREE.Vector3, yaw: number, mode: string): void {
    if (this.frame++ % 6 !== 0) return;
    const t = this.terrain;
    const u = t.localToUtm(focus.x, focus.z);
    const ground = t.heightAt(focus.x, focus.z);
    let html = `<b>${mode}</b><br>UTM 45N &nbsp;E ${u.E.toFixed(1)} &nbsp;N ${u.N.toFixed(1)}<br>Ground ${ground.toFixed(1)} m · eye ${focus.y.toFixed(1)} m`;
    if (t.riverAt(focus.x, focus.z) > 0.5) html += `<br>Bhairab: depth ${(t.water - ground).toFixed(1)} m (water ${t.water.toFixed(1)} m)`;
    this.info.innerHTML = html;

    // mini map
    const c = this.ctx;
    const W = this.map.width;
    const H = this.map.height;
    const full = this.base.width / 2;
    const at = (x: number) => ((x - t.x0) / (t.x1 - t.x0)) * full;
    const off = Math.min(Math.max(at(focus.x) - W / 2, 0), full - W);
    const px = (x: number) => at(x) - off;
    const pz = (z: number) => ((z - t.z0) / (t.z1 - t.z0)) * H;
    c.drawImage(this.base, -off, 0, full, H);
    c.font = '13px sans-serif';
    const x = px(focus.x);
    const z = pz(focus.z);
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    c.fillStyle = '#ffdd33';
    c.strokeStyle = '#000';
    c.beginPath();
    c.moveTo(x + fx * 9, z + fz * 9);
    c.lineTo(x - fx * 5 + fz * 5, z - fz * 5 - fx * 5);
    c.lineTo(x - fx * 5 - fz * 5, z - fz * 5 + fx * 5);
    c.closePath();
    c.fill();
    c.stroke();
  }
}

/** The mini map drawn once from the game data: land, the Bhairab (river mask), roads and the plant sites. */
function drawBaseMap(t: SiteTerrain, d: SiteMapData, W: number, H: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!;
  const sx = W / (t.x1 - t.x0);
  const sz = H / (t.z1 - t.z0);
  const px = (x: number) => (x - t.x0) * sx;
  const pz = (z: number) => (z - t.z0) * sz;
  // land + river
  const img = c.createImageData(W, H);
  const land = [214, 226, 196];
  const water = [110, 170, 214];
  for (let j = 0; j < H; j++) {
    const z = t.z0 + (j + 0.5) / sz;
    for (let i = 0; i < W; i++) {
      const x = t.x0 + (i + 0.5) / sx;
      const r = Math.min(1, Math.max(0, (t.riverAt(x, z) - 0.25) * 2));
      const k = (j * W + i) * 4;
      for (let ch = 0; ch < 3; ch++) img.data[k + ch] = land[ch] + (water[ch] - land[ch]) * r;
      img.data[k + 3] = 255;
    }
  }
  c.putImageData(img, 0, 0);
  // roads: grey edge, white / yellow fill
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const line = (pts: [number, number][]) => {
    c.beginPath();
    pts.forEach(([x, z], k) => (k ? c.lineTo(px(x), pz(z)) : c.moveTo(px(x), pz(z))));
    c.stroke();
  };
  for (const pass of [0, 1]) {
    for (const r of d.roads) {
      const w = Math.max(r.major ? 3 : 1.6, r.width * sx);
      c.lineWidth = pass ? w : w + 1.6;
      c.strokeStyle = pass ? (r.major ? '#f6d878' : '#ffffff') : '#8a8f86';
      line(r.pts);
    }
  }
  // plant sites
  c.font = 'bold 22px system-ui, sans-serif';
  c.textAlign = 'center';
  for (const s of d.sites) {
    c.beginPath();
    s.poly.forEach(([x, z], k) => (k ? c.lineTo(px(x), pz(z)) : c.moveTo(px(x), pz(z))));
    c.closePath();
    c.fillStyle = '#e8a75a';
    c.strokeStyle = '#8a4b12';
    c.lineWidth = 2;
    c.fill();
    c.stroke();
    let cx = 0;
    let cz = 0;
    for (const [x, z] of s.poly) {
      cx += x;
      cz += z;
    }
    cx /= s.poly.length;
    cz /= s.poly.length;
    const ty = pz(cz) - Math.max(...s.poly.map(([, z]) => Math.abs(pz(z) - pz(cz)))) - 6;
    c.lineWidth = 3;
    c.strokeStyle = 'rgba(255,255,255,.9)';
    c.strokeText(s.name, px(cx), ty);
    c.fillStyle = '#5a2e08';
    c.fillText(s.name, px(cx), ty);
  }
  return cv;
}
