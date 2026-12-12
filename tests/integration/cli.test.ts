import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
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
it('prints discovered paths and explains the scope of check', async () => {
  const { cwd, cli, stdout } = setup();
  mkdirSync(join(cwd, 'custom'));
  writeFileSync(join(cwd, 'custom', 'file.spec.ts'), 'throw Error()');
  expect(await cli('check', '--test-dir', 'custom')).toBe(0);
  expect(stdout).toContain('custom/file.spec.ts');
  expect(stdout.join(' ')).toMatch(/completeness is not checked/i);
});
it('names the invalid field and source, exits with an error and omits the count', async () => {
  const { cwd, cli, stdout, stderr } = setup();
  writeFileSync(join(cwd, 'spec2docs.config.ts'), 'export default {testDir:42}');
  expect(await cli('check')).toBe(1);
  expect(stderr.join(' ')).toMatch(/spec2docs.config.ts:1:\d+.*testDir/);
  expect(stdout).toEqual([]);
});
