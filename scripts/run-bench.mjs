// Runs the opt-in performance test (512×512×1000) with a larger heap.
import { spawnSync } from 'node:child_process';

const r = spawnSync('npx', ['vitest', 'run', 'src/tests/performance.test.ts', '--reporter=verbose', '--silent=false'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, CT_STUDIO_BENCH: '1', NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=8192`.trim() },
});
process.exit(r.status ?? 1);
