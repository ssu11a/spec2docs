import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { run } from '../../src/cli/run.js';

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), 'spec2docs-cli-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const stdout: string[] = [],
    stderr: string[] = [];
  return {
    cwd,
    stdout,
    stderr,
    cli: (...args: string[]) =>
      run(
        args,
        cwd,
        (line) => stdout.push(line),
        (line) => stderr.push(line),
      ),
  };
}
it('prints discovered paths and counts analyzer warnings without failing', async () => {
  const { cwd, cli, stdout } = setup();
  mkdirSync(join(cwd, 'custom'));
  writeFileSync(join(cwd, 'custom', 'file.spec.ts'), 'throw Error()');
  expect(await cli('check', '--test-dir', 'custom')).toBe(0);
  expect(stdout).toContain('custom/file.spec.ts');
  expect(stdout).toContain('Found 0 | Valid 0 | Skipped 0 | Warnings 1');
});
it('names the invalid field and source, exits with an error and omits the count', async () => {
  const { cwd, cli, stdout, stderr } = setup();
  writeFileSync(join(cwd, 'spec2docs.config.ts'), 'export default {testDir:42}');
  expect(await cli('check')).toBe(1);
  expect(stderr.join(' ')).toMatch(/spec2docs.config.ts:1:\d+.*testDir/);
  expect(stdout).toEqual([]);
});

it('shows the test declaration, helper violation and call chain without writing during check', async () => {
  const { cwd, cli, stdout, stderr } = setup();
  mkdirSync(join(cwd, 'tests/shop'), { recursive: true });
  writeFileSync(
    join(cwd, 'table.ts'),
    `import {expect} from '@playwright/test';
export function verify(){expect(1,'Visible').toBe(1)}`,
  );
  writeFileSync(
    join(cwd, 'tests/shop/file.spec.ts'),
    `import {test} from '@playwright/test';
import {verify} from '../../table';
test.describe('Cart',()=>{
  test('Check',()=>test.step('Read',()=>{if(flag)verify()}));
});`,
  );
  expect(await cli('check')).toBe(1);
  expect(stdout).toContain('Found 1 | Valid 0 | Skipped 1 | Warnings 0');
  expect(stderr.join(' ')).toContain('Skipped [shop > Cart > Check] (tests/shop/file.spec.ts:4:3)');
  expect(stderr.join('\n')).toMatch(/table\.ts:2:\d+ error D005/);
  expect(stderr.join('\n')).toMatch(/called from tests\/shop\/file\.spec\.ts:4:\d+/);
  expect(existsSync(join(cwd, 'docs'))).toBe(false);
});
