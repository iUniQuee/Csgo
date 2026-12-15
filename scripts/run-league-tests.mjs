import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = join(mkdtempSync(join(tmpdir(), 'league-test-')), 'league-reset.test.mjs');

await build({
  entryPoints: [join(root, 'scripts/league-reset.test.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  define: {
    'import.meta.env': JSON.stringify({ VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' }),
  },
  outfile,
  logLevel: 'silent',
});

execFileSync(process.execPath, [outfile], { stdio: 'inherit' });
