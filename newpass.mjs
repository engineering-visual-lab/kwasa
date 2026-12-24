import readline from 'node:readline/promises';
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const a = await rl.question('Notun password likhun: ');
const b = await rl.question('Abar likhun: ');
rl.close();
if (!a || a !== b) {
  console.log('Duita password mile nai. Abar chalan.');
  process.exit(1);
}
process.env.AFIL_PASS = a;
await import('./tools/secure/encrypt_assets.mjs');
console.log('Hoye geche. Ekhon public\\site folder-er file gula GitHub-e upload korun.');
