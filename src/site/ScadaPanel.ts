import { VERB, type Area, type Device, type PlantControl } from './PlantControl';
import type { SiteLights } from './SiteLights';

/**
 * The SCADA operator panel (opened with O at an operator desk in the SCADA room): plant flows and levels, every device with its
 * state, start / stop (open / close) and auto / manual, filter backwash, the lighting circuits and the event list.
 */
const AREAS: Area[] = ['Intake', 'Raw water main', 'IPR pumping station', 'Chemical / chlorine', 'Distribution', 'Power'];

export class ScadaPanel {
  readonly el: HTMLDivElement;
  private body: HTMLDivElement;
  private head: HTMLDivElement;
  private evts: HTMLDivElement;
  private open_ = false;
  private t = 0;

  constructor(
    private plant: PlantControl,
    private lights?: SiteLights,
  ) {
    const st = document.createElement('style');
    st.textContent = `
.sp{position:fixed;inset:4% 6%;z-index:30;display:none;flex-direction:column;background:#0b1620f2;color:#cfe3f2;font:13px system-ui,sans-serif;border:1px solid #2b4a63;border-radius:10px;box-shadow:0 10px 40px #000a}
.sp header{display:flex;align-items:center;gap:14px;padding:10px 14px;border-bottom:1px solid #22384a}
.sp header b{font-size:16px}
.sp .x{margin-left:auto;cursor:pointer;background:#29445a;border:0;color:#fff;border-radius:6px;padding:5px 12px}
.sp .kp{display:flex;flex-wrap:wrap;gap:8px;padding:8px 14px;border-bottom:1px solid #22384a}
.sp .kp div{background:#122636;border-radius:6px;padding:5px 9px}.sp .kp i{font-style:normal;color:#7fd3ff;font-weight:600}
.sp main{display:flex;gap:12px;flex:1;min-height:0;padding:10px 14px}
.sp .devs{flex:2;overflow:auto}.sp .side{flex:1;overflow:auto;display:flex;flex-direction:column;gap:10px}
.sp h4{margin:8px 0 4px;color:#7fb0d0;font-weight:600}
.sp table{width:100%;border-collapse:collapse}.sp td{padding:3px 6px;border-bottom:1px solid #18303f;white-space:nowrap}
.sp td.n{white-space:normal;color:#9db6c8}
.sp .on{color:#26c75a;font-weight:600}.sp .off{color:#d45b5b;font-weight:600}.sp .tr{color:#ffa020;font-weight:700}
.sp .wa{color:#4fb3ff;font-weight:600}.sp tr.th td{color:#8aa0b4;font-size:11px}.sp .fh{color:#9fb3c4;font-size:12px;margin:2px 0 6px}
.sp button.b{background:#1f3b52;border:1px solid #33607f;color:#e5f2fb;border-radius:5px;padding:2px 8px;cursor:pointer;font-size:12px}
.sp button.b.a{background:#215a33;border-color:#2f8a4c}
.sp .ev{font:12px ui-monospace,monospace}.sp .ev .al{color:#ffa020}`;
    document.head.appendChild(st);
    this.el = document.createElement('div');
    this.el.className = 'sp';
    this.el.innerHTML = `<header><b>SCADA · Afil Gate WTP — plant control</b><span>Click a button to work a device. Operator commands put it in manual; Auto gives it back to the automation.</span><button class="x">Close (O / Esc)</button></header><div class="kp"></div><main><div class="devs"></div><div class="side"><div class="fl"></div><div class="li"></div><div><h4>Events</h4><div class="ev"></div></div></div></main>`;
    document.body.appendChild(this.el);
    this.head = this.el.querySelector('.kp') as HTMLDivElement;
    this.body = this.el.querySelector('.devs') as HTMLDivElement;
    this.evts = this.el.querySelector('.ev') as HTMLDivElement;
    (this.el.querySelector('.x') as HTMLButtonElement).onclick = () => this.toggle(false);
    // keep clicks and keys inside the panel away from the game
    for (const ev of ['mousedown', 'mouseup', 'click', 'pointerdown', 'wheel']) this.el.addEventListener(ev, (e) => e.stopPropagation());
    this.el.addEventListener('click', (e) => this.onClick(e));
    window.addEventListener('keydown', (e) => {
      if (this.open_ && e.code === 'Escape') this.toggle(false);
    });
  }

  get isOpen(): boolean {
    return this.open_;
  }

  toggle(on = !this.open_): void {
    this.open_ = on;
    this.el.style.display = on ? 'flex' : 'none';
    if (on) {
      document.exitPointerLock?.();
      this.render();
    }
  }

  private onClick(e: Event): void {
    const b = (e.target as HTMLElement).closest('button.b') as HTMLButtonElement | null;
    if (!b) return;
    const [kind, id] = (b.dataset.k ?? '').split(':');
    const d = this.plant.devices[Number(id)];
    if (kind === 'cmd' && d) this.plant.command(d, !d.on);
    else if (kind === 'auto' && d) this.plant.setAuto(d, !d.auto);
    else if (kind === 'wash') this.plant.washFilter?.(Number(id));
    else if (kind === 'washauto') this.plant.washAuto?.(!this.plant.washAuto());
    else if (kind === 'light' && this.lights) {
      const c = this.lights.circuits[Number(id)];
      c.on = !c.on;
    }
    this.render();
  }

  private row(d: Device, i: number): string {
    const w = this.plant.word(d);
    const cls = d.tripped || w === 'NO POWER' ? 'tr' : d.f >= 0.5 ? 'on' : 'off';
    const v = VERB[d.kind][d.on ? 1 : 0];
    const act = v[0].toUpperCase() + v.slice(1);
    return `<tr><td>${d.tag}</td><td class="n">${d.name}</td><td class="${cls}">${w}${d.tripped ? ' · ' + d.tripped : ''}</td><td><button class="b" data-k="cmd:${i}">${act}</button></td><td><button class="b ${d.auto ? 'a' : ''}" data-k="auto:${i}">${d.auto ? 'Auto' : 'Manual'}</button></td></tr>`;
  }

  private render(): void {
    const s = this.plant.state;
    const k = (l: string, v: string) => `<div>${l}: <i>${v}</i></div>`;
    this.head.innerHTML =
      k('Intake pumps', `${s.qIntake.toFixed(0)} m³/h`) +
      k('Intake sump', `${s.sump.toFixed(2)} m`) +
      k('Raw water main', `${s.qMain.toFixed(0)} m³/h`) +
      k('Into the IPR', `${s.qIprIn.toFixed(0)} m³/h`) +
      k('IPR level', `${s.ipr.toFixed(2)} m (max +5.50)`) +
      k('IPR pumps', `${s.qIpr.toFixed(0)} m³/h`) +
      k('Parshall flume (to the WTP)', `${s.qWtp.toFixed(0)} m³/h`) +
      k('CWR level', `${s.cwr.toFixed(2)} m (HWL +7.20)`) +
      k('Distribution', `${s.qOut.toFixed(0)} m³/h`) +
      k('Town demand', `${s.qTown.toFixed(0)} m³/h`) +
      k('OHT level', `+${s.oht.toFixed(2)} (LWL +29.30, HWL +34.30)`) +
      k('CWR power', `${s.power}${s.grid ? '' : ' · grid down (load shedding)'}`);
    const devs = this.plant.devices;
    this.body.innerHTML = AREAS.map((a) => {
      const rows = devs.map((d, i) => (d.area === a ? this.row(d, i) : '')).join('');
      return rows ? `<h4>${a}</h4><table>${rows}</table>` : '';
    }).join('');
    const fi = this.plant.filterInfo?.() ?? [];
    const auto = this.plant.washAuto?.() ?? false;
    (this.el.querySelector('.fl') as HTMLDivElement).innerHTML = fi.length
      ? `<h4>Rapid sand filters <button class="b ${auto ? 'a' : ''}" data-k="washauto:0">${auto ? 'Auto backwash' : 'Manual backwash'}</button></h4>` +
        `<div class="fh">filtrate ${(this.plant.filtrate?.() ?? 0).toFixed(2)} NTU · backwash at headloss 1.80 m, 35 min run or 0.9 NTU</div>` +
        `<table><tr class="th"><td></td><td>state</td><td>m³/h</td><td>headloss</td><td>run</td><td>NTU</td><td></td></tr>${fi
          .map((f, i) => {
            const st = f.state === 'filtering' ? (f.due ? `due (${f.due})` : 'filtering') : `${f.state} · ${Math.ceil(f.left / 60)} min`;
            const cls = f.state === 'filtering' ? (f.due ? 'tr' : 'on') : 'wa';
            const hlc = f.hl > 1.5 ? 'tr' : '';
            return `<tr><td>F-${i + 1}</td><td class="${cls}">${st}</td><td>${f.q.toFixed(0)}</td><td class="${hlc}">${f.hl.toFixed(2)} m</td><td>${(f.run / 60).toFixed(0)} min</td><td>${f.ntu.toFixed(2)}</td><td>${f.state === 'filtering' ? `<button class="b" data-k="wash:${i}">Backwash</button>` : ''}</td></tr>`;
          })
          .join('')}</table>`
      : '';
    const L = this.lights;
    (this.el.querySelector('.li') as HTMLDivElement).innerHTML = L
      ? `<h4>Lighting circuits</h4><table>${L.circuits
          .map((c, i) => (c.auto ? '' : `<tr><td class="n">${c.name}</td><td class="${c.on ? 'on' : 'off'}">${c.on ? 'ON' : 'OFF'}</td><td><button class="b" data-k="light:${i}">${c.on ? 'Off' : 'On'}</button></td></tr>`))
          .join('')}</table>`
      : '';
    this.evts.innerHTML = this.plant.events
      .slice(0, 25)
      .map((e) => {
        const t = Math.floor(e.t);
        const hh = `${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
        return `<div class="${e.alarm ? 'al' : ''}">${hh} ${e.text}</div>`;
      })
      .join('');
  }

  /** Refresh twice a second while open. */
  update(dt: number): void {
    if (!this.open_) return;
    this.t += dt;
    if (this.t > 0.5) {
      this.t = 0;
      this.render();
    }
  }
}
