import { siteFetch } from './siteFetch';

const cache = new Map<string, Promise<unknown>>();

/** Gzipped JSON from secret/net (under `npm run dev` with plain files) or its encrypted copy in public/site. Read once. */
export function netFetch<T>(name: string): Promise<T> {
  let p = cache.get(name);
  if (!p) {
    p = (async () => {
      const plain = import.meta.env.DEV && (window as unknown as { __afilPlain?: boolean }).__afilPlain;
      const res = plain ? await fetch('/secret/net/' + name) : await siteFetch(name);
      if (!res.ok) throw new Error(`${name} HTTP ${res.status}`);
      return new Response(res.body!.pipeThrough(new DecompressionStream('gzip'))).json();
    })();
    cache.set(name, p);
    p.catch(() => cache.delete(name));
  }
  return p as Promise<T>;
}
