import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { discover } from '../../src/discovery/index.js';

const config = {
  testDir: './tests',
  testMatch: ['**/*.{spec,test}.ts'],
  testIgnore: [],
  tsconfig: './tsconfig.json',
};

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'spec2docs-discovery-'));
  await mkdir(join(cwd, 'tests/api'), { recursive: true });
  for (const file of [
    'tests/cart.spec.ts',
    'tests/api/user.test.ts',
    'tests/helpers.ts',
    'outside.spec.ts',
  ]) {
    await writeFile(join(cwd, file), 'throw new Error("Unexpected execution")');
  }
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

it('lists nested spec and test files in stable project-relative order', async () => {
  expect(await discover(cwd, config)).toEqual(['tests/api/user.test.ts', 'tests/cart.spec.ts']);
});

it('applies match and ignore patterns from testDir without duplicates', async () => {
  const files = await discover(cwd, {
    ...config,
    testDir: join(cwd, 'tests'),
    testMatch: ['**/*.ts', '**/*.test.ts'],
    testIgnore: ['**/*.spec.ts'],
  });
  expect(files).toEqual(['tests/api/user.test.ts', 'tests/helpers.ts']);
});

it('reports a file used as testDir instead of silently reporting zero matches', async () => {
  await expect(discover(cwd, { ...config, testDir: 'tests/helpers.ts' })).rejects.toThrow();
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'rejects a partial result when a nested directory cannot be read',
  async () => {
    const nested = join(cwd, 'tests/api');
    await chmod(nested, 0);
    try {
      await expect(discover(cwd, config)).rejects.toMatchObject({ code: 'EACCES' });
    } finally {
      await chmod(nested, 0o700);
    }
  },
);

it('rejects a testMatch pattern outside testDir before returning any matches', async () => {
  for (const pattern of [
    '../outside.spec.ts',
    join(cwd, 'outside.spec.ts'),
    'api/../../outside.spec.ts',
    '..\\outside.spec.ts',
    '.\\./outside.spec.ts',
  ]) {
    await expect(discover(cwd, { ...config, testMatch: ['**/*.ts', pattern] })).rejects.toThrow(
      /testMatch/,
    );
  }
});
