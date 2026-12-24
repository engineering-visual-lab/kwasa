// secret/net/* -> public/site/<n>.enc with the game password. Leaves the other encrypted files alone.
import fs from 'node:fs';
import { webcrypto as wc } from 'node:crypto';
import { deriveKey, encrypt, password } from './crypto.mjs';

const info = JSON.parse(fs.readFileSync('public/site/lock.json', 'utf8'));
const salt = Buffer.from(info.salt, 'base64');
const check = Buffer.from(info.check, 'base64');
const pass = password().trim();
const base = await wc.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
const probe = await wc.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: info.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
try { await wc.subtle.decrypt({ name: 'AES-GCM', iv: check.subarray(0, 12) }, probe, check.subarray(12)); }
catch { console.error('Wrong password: nothing was written.'); process.exit(1); }
const key = await deriveKey(pass, salt);
for (const name of fs.readdirSync('secret/net')) {
  fs.writeFileSync(`public/site/${name}.enc`, await encrypt(key, fs.readFileSync(`secret/net/${name}`)));
  console.log(`OK: public/site/${name}.enc written`);
}
