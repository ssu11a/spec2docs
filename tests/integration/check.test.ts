import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { check } from '../../src/core/index.js';

function project() {
  const cwd = mkdtempSync(join(tmpdir(), 'spec2docs-check-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}
it('selects files using Playwright, Spec2Docs and CLI in order without executing either config', async () => {
  const cwd = project();
  for (const dir of ['pw', 'docs', 'cli']) {
    mkdirSync(join(cwd, dir));
    writeFileSync(join(cwd, dir, 'example.pw.ts'), 'throw Error()');
  }
  writeFileSync(
    join(cwd, 'playwright.config.ts'),
    "throw Error(); export default defineConfig({testDir:'pw',testMatch:'**/*.pw.ts'})",
  );
  expect(await check(cwd)).toMatchObject({
    files: ['pw/example.pw.ts'],
    diagnostics: [{ code: 'A008' }],
    summary: { found: 0, skipped: 0 },
  });
  writeFileSync(join(cwd, 'spec2docs.config.ts'), "throw Error(); export default {testDir:'docs'}");
  expect((await check(cwd)).files).toEqual(['docs/example.pw.ts']);
  expect((await check(cwd, { testDir: 'cli' })).files).toEqual(['cli/example.pw.ts']);
});
it('returns system errors without claiming a partial result', async () => {
  const cwd = project();
  expect(await check(cwd)).toEqual({
    files: [],
    diagnostics: [
      expect.objectContaining({ severity: 'error', message: expect.stringContaining('testDir') }),
    ],
  });
  mkdirSync(join(cwd, 'spec2docs.config.ts'));
  expect((await check(cwd)).diagnostics).toContainEqual(
    expect.objectContaining({
      severity: 'error',
      message: expect.stringContaining('spec2docs.config.ts'),
    }),
  );
});

it('matches nested paths for Playwright globs while keeping CLI globs relative', async () => {
  const cwd = project();
  mkdirSync(join(cwd, 'tests/api'), { recursive: true });
  for (const name of ['user', 'skip']) writeFileSync(join(cwd, 'tests/api', name + '.test.ts'), '');
  writeFileSync(
    join(cwd, 'playwright.config.ts'),
    "export default {testMatch:'*.test.ts',testIgnore:['skip.test.ts']}",
  );
  expect(await check(cwd)).toMatchObject({
    files: ['tests/api/user.test.ts'],
    diagnostics: [{ code: 'A008' }],
    summary: { found: 0, skipped: 0 },
  });
  expect((await check(cwd, { testMatch: '*.test.ts' })).files).toEqual([]);
});
