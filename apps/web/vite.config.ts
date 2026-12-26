import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Writes /sw.js with the exact list of files in this build. */
function serviceWorker(): Plugin {
  let out = 'dist';
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(c) { out = join(c.root, c.build.outDir); },
    closeBundle: {
      order: 'post',
      handler() {
        const files = readdirSync(out, { recursive: true, withFileTypes: true })
          .filter((f) => f.isFile())
          .map((f) => `/${join(f.parentPath, f.name).slice(out.length + 1).replaceAll('\\', '/')}`)
          // Character maps and decoders are large and rarely needed: kept once used.
          .filter((f) => f !== '/sw.js' && !/^\/pdfjs\/(cmaps|wasm)\//.test(f) && !f.endsWith('.map'))
          .sort();
        const template = readFileSync('src/offline/sw.js', 'utf8');
        const hash = createHash('sha256').update(template);
        for (const f of files) hash.update(f).update(readFileSync(join(out, f)));
        writeFileSync(
          join(out, 'sw.js'),
          template.replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace("['__FILES__']", JSON.stringify(files)),
        );
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker()],
  // Inlined assets would be data: URLs, which the content security policy blocks for fonts.
  build: { assetsInlineLimit: 0 },
  worker: { format: 'es' },
  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:3000' } },
});
