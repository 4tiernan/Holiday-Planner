// Fonts and decoders PDF.js loads on demand. Served from our own address, never a CDN.
import { cpSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const from = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
rmSync('public/pdfjs', { recursive: true, force: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) cpSync(join(from, dir), join('public/pdfjs', dir), { recursive: true });
