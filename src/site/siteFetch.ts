/**
 * Site data and models. The site holds them only encrypted (public/site/<name>.enc, AES-GCM, the key from the password:
 * tools/secure/loader.html on the built site, unlockDev() under `npm run dev`). Under `npm run dev` the plain files in
 * secret/site/ (not in git) are used when that folder is there.
 */
type W = { __afilKey?: CryptoKey; __afilPlain?: boolean };

export async function siteFetch(name: string): Promise<Response> {
  const w = window as unknown as W;
  if (import.meta.env.DEV && w.__afilPlain) return fetch('/secret/site/' + name);
  const key = w.__afilKey;
  if (!key) throw new Error('locked: open the site with the password');
  const r = await fetch(import.meta.env.BASE_URL + 'site/' + name + '.enc');
  if (!r.ok || (r.headers.get('content-type') ?? '').includes('text/html')) throw new Error(`missing data file public/site/${name}.enc (HTTP ${r.status})`);
  const buf = new Uint8Array(await r.arrayBuffer());
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
  return new Response(plain);
}

/**
 * `npm run dev`: with secret/site/ present the plain files are read; without it (a fresh copy of the repository) the password is
 * asked here, like on the built site, and the encrypted files are used.
 */
export async function unlockDev(): Promise<void> {
  const w = window as unknown as W;
  if (!import.meta.env.DEV || w.__afilKey) return;
  const probe = await fetch('/secret/site/terrain.json').catch(() => undefined);
  if (probe?.ok && (probe.headers.get('content-type') ?? '').includes('json')) {
    w.__afilPlain = true;
    return;
  }
  const lock = (await fetch(import.meta.env.BASE_URL + 'site/lock.json').then((r) => r.json())) as { salt: string; iter: number; check: string };
  const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;background:#0d1418;font:15px system-ui;color:#dfe8ec';
  box.innerHTML = `<form style="display:flex;flex-direction:column;gap:12px;width:300px;padding:26px;border-radius:12px;background:#16232b"><b style="font-size:19px">Khulna Water Supply and Sewerage Authority (KWASA)</b><div>Enter the password to open the site.</div><input type="password" placeholder="Password" style="padding:10px;border-radius:8px;border:1px solid #33505f;background:#0d1418;color:#fff"><button style="padding:10px;border:0;border-radius:8px;background:#2f8fc7;color:#fff">Open</button><div class="m" style="color:#f08a7a;font-size:13px;min-height:18px"></div></form>`;
  document.body.appendChild(box);
  const form = box.querySelector('form')!;
  const input = box.querySelector('input')!;
  input.focus();
  await new Promise<void>((done) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(input.value), 'PBKDF2', false, ['deriveKey']);
        const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(lock.salt), iterations: lock.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
        const c = b64(lock.check);
        await crypto.subtle.decrypt({ name: 'AES-GCM', iv: c.slice(0, 12) }, key, c.slice(12));
        w.__afilKey = key;
        box.remove();
        done();
      } catch {
        (box.querySelector('.m') as HTMLDivElement).textContent = 'Wrong password';
      }
    });
  });
}
