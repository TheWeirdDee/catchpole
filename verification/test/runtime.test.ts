import { expect, test } from 'vitest';
import { supportsRuntime } from '../src/runtime.js';

test.each(['22.18.0', '22.19.1', '24.0.0', process.versions.node])('supports Node %s', version => {
  expect(supportsRuntime(version)).toBe(true);
});

test.each(['20.19.5', '22.17.9', '22.18', '24.0.0-rc.1'])('rejects Node %s', version => {
  expect(supportsRuntime(version)).toBe(false);
});
