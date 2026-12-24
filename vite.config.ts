import { defineConfig } from 'vite';

// GitHub Pages serves the site from /<repo>/ ; set BASE in the workflow (defaults to relative paths)
export default defineConfig({
  base: process.env.BASE ?? './',
  build: { target: 'es2022', chunkSizeWarningLimit: 8000, rollupOptions: { output: { codeSplitting: false } } },
  // the game code runs from a blob: URL after the password page (tools/secure), so its asset URLs go from the page address
  experimental: {
    renderBuiltUrl(filename, { hostType }) {
      if (hostType === 'js') return { runtime: `new URL(${JSON.stringify(filename)}, document.baseURI).href` };
      return { relative: true };
    },
  },
});
