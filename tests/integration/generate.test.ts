import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { run } from '../../src/cli/run.js';

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), 'spec2docs-generate-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  cpSync('tests/fixtures/cart/tests', join(cwd, 'tests'), { recursive: true });
  const stdout: string[] = [],
    stderr: string[] = [];
  return {
    cwd,
    stdout,
    stderr,
    cli: (...args: string[]) =>
      run(
        ['generate', ...args],
        cwd,
        (line) => stdout.push(line),
        (line) => stderr.push(line),
      ),
  };
}

it('writes the reference project tree without executing the spec', async () => {
  const { cwd, cli, stdout, stderr } = setup();
  expect(await cli('--format', 'json', '--output', 'export/cart.json')).toBe(0);
  expect(stderr).toEqual([]);
  expect(stdout.join(' ')).toContain('Generated 1 case(s) in export/cart.json');
  const json = readFileSync(join(cwd, 'export/cart.json'), 'utf8');
  expect(JSON.parse(json)).toEqual(
    JSON.parse(readFileSync('tests/fixtures/cart/expected.json', 'utf8')),
  );
  expect(json.endsWith('\n')).toBe(true);
});

it('rejects unsupported formats and unsafe output paths before writing', async () => {
  const { cwd, cli, stderr } = setup();
  expect(await cli('--format', 'csv', '--output', 'cases.json')).toBe(1);
  expect(stderr.join(' ')).toContain('format');
  expect(existsSync(join(cwd, 'cases.json'))).toBe(false);
  const spec = 'tests/shop/cart.spec.ts';
  const original = readFileSync(join(cwd, spec), 'utf8');
  expect(await cli('--output', spec)).toBe(1);
  expect(stderr.join(' ')).toContain('output');
  expect(readFileSync(join(cwd, spec), 'utf8')).toBe(original);
});

it('reports write failures and preserves the existing file', async () => {
  const { cwd, cli, stderr } = setup();
  writeFileSync(join(cwd, 'blocked'), 'existing');
  expect(await cli('--output', 'blocked/out.json')).toBe(1);
  expect(stderr.join(' ')).toContain('blocked/out.json');
  expect(readFileSync(join(cwd, 'blocked'), 'utf8')).toBe('existing');
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'reports an unreadable input without writing partial documentation',
  async () => {
    const { cwd, cli, stderr } = setup();
    writeFileSync(join(cwd, 'tests/broken.spec.ts'), '');
    const file = join(cwd, 'tests/broken.spec.ts');
    chmodSync(file, 0);
    try {
      expect(await cli()).toBe(1);
      expect(stderr.join(' ')).toContain('broken.spec.ts');
      expect(existsSync(join(cwd, 'docs'))).toBe(false);
    } finally {
      chmodSync(file, 0o600);
    }
  },
);

it('uses discovery overrides and warns about described assertions outside steps', async () => {
  const { cwd, cli, stderr } = setup();
  writeFileSync(
    join(cwd, 'tests/shop/a.spec.ts'),
    `import {test, expect} from '@playwright/test';
test('First',()=>{expect(1,'Outside').toBe(1);expect(1).toBe(1)});`,
  );
  expect(await cli('--test-dir', 'tests/shop')).toBe(0);
  expect(stderr).toEqual([
    expect.stringMatching(/a.spec.ts:2:.*warning D003.*First.*outside.*step/i),
  ]);
  const doc = JSON.parse(readFileSync(join(cwd, 'docs/test-cases/cases.json'), 'utf8'));
  expect(doc.cases).toMatchObject([
    { title: 'First', suite: [], steps: [] },
    { title: 'Удаление товара', suite: ['Cart'] },
  ]);
});

it('preserves the previous export when any input has invalid syntax', async () => {
  const { cwd, cli, stderr } = setup();
  writeFileSync(join(cwd, 'tests/broken.spec.ts'), "test('unfinished', () => {");
  writeFileSync(join(cwd, 'cases.json'), 'previous');
  expect(await cli('--output', 'cases.json')).toBe(1);
  expect(stderr.join(' ')).toContain('broken.spec.ts');
  expect(readFileSync(join(cwd, 'cases.json'), 'utf8')).toBe('previous');
});

it('replaces only the output entry when it shares an inode with an input', async () => {
  const { cwd, cli } = setup();
  const path = join(cwd, 'tests/shop/cart.spec.ts');
  const original = readFileSync(path, 'utf8');
  linkSync(path, join(cwd, 'cases.json'));
  expect(await cli('--output', 'cases.json')).toBe(0);
  expect(readFileSync(path, 'utf8')).toBe(original);
});

it('warns when a discovered file has no recognized Playwright declarations', async () => {
  const { cwd, cli, stderr } = setup();
  writeFileSync(
    join(cwd, 'tests/missing.spec.ts'),
    "import {test} from '@missing'; test('Lost',()=>{});",
  );
  expect(await cli('--test-match', 'missing.spec.ts')).toBe(0);
  expect(stderr.join(' ')).toMatch(/tests\/missing.spec.ts:1:1 warning A008.*Playwright/);
});
