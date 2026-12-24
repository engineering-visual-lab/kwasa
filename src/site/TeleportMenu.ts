/**
 * "Go to" menu of the site game: 0 opens it, then a number key (or a click) takes the player to that place: the WTP gate, the
 * intake, the IPR, the treatment units, the reservoir, the pump house, the OHT, the admin building ... Esc or 0 closes it.
 */
export interface Place {
  name: string;
  note: string;
  go: () => void;
}

const CSS = `
.tp{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:45;width:min(430px,92vw);padding:14px 16px 10px;border-radius:14px;
background:rgba(12,22,30,.95);color:#e6eef2;font:14px system-ui,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.5)}
.tp h2{margin:0 0 8px;font-size:17px}
.tp button{display:flex;width:100%;align-items:center;gap:10px;margin:3px 0;padding:6px 8px;border-radius:8px;border:1px solid transparent;
background:#16252f;color:#e6eef2;font:14px system-ui,sans-serif;text-align:left;cursor:pointer}
.tp button:hover{border-color:#3fb487;background:#1c3340}
.tp kbd{display:inline-block;min-width:20px;padding:1px 5px;border-radius:5px;background:#2b3a44;border:1px solid #47606e;font:12px monospace;text-align:center}
.tp small{margin-left:auto;color:#8fa9b6;font-size:12px}
.tp .hint{margin-top:6px;color:#8fa9b6;font-size:12px}
`;

const KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9'];

export class TeleportMenu {
  private el: HTMLDivElement;
  private open_ = false;

  constructor(parent: HTMLElement, private places: Place[]) {
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    this.el = document.createElement('div');
    this.el.className = 'tp';
    this.el.style.display = 'none';
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
    parent.appendChild(this.el);
    const head = document.createElement('h2');
    head.textContent = '📍 Go to';
    this.el.appendChild(head);
    places.slice(0, KEYS.length).forEach((p, i) => {
      const b = document.createElement('button');
      b.innerHTML = `<kbd>${i + 1}</kbd><span>${p.name}</span><small>${p.note}</small>`;
      b.onclick = () => this.pick(i);
      this.el.appendChild(b);
    });
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = 'Press the number, or click. 0 or Esc closes.';
    this.el.appendChild(hint);
    // the menu reads its own keys (the game keys 1..9 are not used elsewhere on the site)
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.open_ || e.repeat) return;
        const i = KEYS.indexOf(e.code.replace('Numpad', 'Digit'));
        if (i >= 0) {
          e.preventDefault();
          this.pick(i);
        } else if (e.code === 'Escape') {
          e.stopImmediatePropagation();
          this.toggle(false);
        }
      },
      true,
    );
  }

  get isOpen(): boolean {
    return this.open_;
  }

  toggle(open = !this.open_): void {
    this.open_ = open;
    this.el.style.display = open ? '' : 'none';
    if (open && document.pointerLockElement) document.exitPointerLock();
  }

  private pick(i: number): void {
    const p = this.places[i];
    if (!p) return;
    this.toggle(false);
    p.go();
  }
}
