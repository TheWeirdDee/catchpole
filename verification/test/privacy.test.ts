import { execFileSync } from 'node:child_process';
import { expect, test } from 'vitest';
import { isPrivatePath } from '../src/privacy.js';

test.each(['.env', '.env.production', 'local/.ENV', 'docs/PRD-private.md', '.gate-zero/report.md', 'local\\.env.test'])(
  'blocks private path %s', path => expect(isPrivatePath(path)).toBe(true),
);

test.each(['.env.example', 'README.md', 'src/env.ts', 'runs/real/report.md'])(
  'allows shareable path %s', path => expect(isPrivatePath(path)).toBe(false),
);

test('no private inputs are tracked by Git', () => {
  const paths = execFileSync('git', ['ls-files', '-z', '--full-name'], {
    cwd: new URL('../../', import.meta.url), encoding: 'utf8',
  }).split('\0').filter(Boolean);
  expect(paths.length).toBeGreaterThan(0);
  expect(paths.filter(isPrivatePath)).toHaveLength(0);
});
