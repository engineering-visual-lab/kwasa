// AES-256-GCM with a key from the password (PBKDF2-SHA256). File format: 12-byte IV, then the ciphertext with its tag.
// The password is never written anywhere: it comes from the AFIL_PASS environment variable (or a GitHub Actions secret).
import { webcrypto as wc } from 'node:crypto';
import fs from 'node:fs';

export const ITER = 250000;

export function password() {
  const p = process.env.AFIL_PASS;
  if (!p) {
    console.error('AFIL_PASS is not set: export AFIL_PASS=<the game password> first');
    process.exit(1);
  }
  return p;
}

export async function deriveKey(pass, salt) {
  const base = await wc.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return wc.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
}

export async function encrypt(key, data) {
  const iv = wc.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await wc.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

/** lock.json: the salt and an encrypted check text. Re-uses the salt of an existing lock (so the files stay valid together). */
export async function lock(dir, pass) {
  const f = dir + '/lock.json';
  let salt;
  if (fs.existsSync(f)) salt = Buffer.from(JSON.parse(fs.readFileSync(f, 'utf8')).salt, 'base64');
  else salt = wc.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(pass, salt);
  const check = await encrypt(key, new TextEncoder().encode('afilgate-ok'));
  fs.writeFileSync(f, JSON.stringify({ salt: Buffer.from(salt).toString('base64'), iter: ITER, check: Buffer.from(check).toString('base64') }));
  return key;
}
