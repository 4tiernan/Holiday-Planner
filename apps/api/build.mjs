import { build } from 'esbuild';
import { cpSync, readFileSync, rmSync } from 'node:fs';

const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['src/server.ts', 'src/cli.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  // Everything except our own TypeScript packages is loaded from node_modules.
  external: Object.keys(dependencies)
    .filter((d) => !d.startsWith('@hp/'))
    .flatMap((d) => [d, `${d}/*`]),
});
cpSync('drizzle', 'dist/drizzle', { recursive: true });
