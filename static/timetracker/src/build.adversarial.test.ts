// The production bundle must not contain the mock backend. Builds the real app
// with Vite into a temporary folder and searches every emitted file for strings
// that only exist in src/dev/mockBackend.ts.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MOCK_BACKEND_MARKER } from './dev/mockBackend';

const ROOT = resolve(__dirname, '..');

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}

describe('production build', () => {
  it('contains no trace of the mock backend', () => {
    const out = mkdtempSync(join(tmpdir(), 'tt-build-'));
    try {
      const vite = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
      const res = spawnSync(process.execPath, [vite, 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, NODE_ENV: 'production' },
      });
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
      const files = filesUnder(out);
      expect(files.some((f) => f.endsWith('.js'))).toBe(true);
      expect(files.some((f) => f.endsWith('index.html'))).toBe(true);
      // Strings that exist only in the mock: the marker, seeded people, seeded comments, the fake site.
      const needles = [MOCK_BACKEND_MARKER, 'mock-user-me', 'Andrii Melnyk', 'Olena Bondar', 'Night deploy check', 'example.atlassian.net', 'mockFail'];
      for (const f of files) {
        const text = readFileSync(f, 'utf8');
        for (const n of needles) expect(text.includes(n), `${n} found in ${f}`).toBe(false);
      }
      // No separate chunk was emitted for the mock either.
      expect(files.some((f) => /mock/i.test(f))).toBe(false);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 180_000);
});
