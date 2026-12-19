import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  symlinkSync,
  mkdirSync,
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

it('reports all reasons for a skip and exports valid siblings under a discovery override', async () => {
  const { cwd, cli, stdout, stderr } = setup();
  writeFileSync(
    join(cwd, 'tests/shop/a.spec.ts'),
    `import {test, expect} from '@playwright/test';
test('First',()=>{expect(1,'Outside').toBe(1);expect(1).toBe(1)});`,
  );
  expect(await cli('--test-dir', 'tests/shop', '--format', 'json')).toBe(1);
  expect(stdout).toContain('Found 2 | Generated 1 | Skipped 1 | Warnings 0');
  expect(stderr.join(' ')).toContain('Skipped [First] (tests/shop/a.spec.ts:2:1)');
  expect(stderr.join(' ')).toMatch(/a.spec.ts:2:.*error D003/i);
  expect(stderr.join(' ')).toContain('error D001');
  expect(stderr.join(' ')).toContain('error D002');
  const doc = JSON.parse(readFileSync(join(cwd, 'docs/test-cases/cases.json'), 'utf8'));
  expect(doc.cases).toMatchObject([{ title: 'Удаление товара', suite: ['Cart'] }]);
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

it('writes Markdown next to the relative spec path by default', async () => {
  const { cwd, cli } = setup();
  expect(await cli()).toBe(0);
  expect(readFileSync(join(cwd, 'docs/test-cases/shop/cart.spec.md'), 'utf8')).toBe(
    readFileSync('tests/fixtures/cart/expected.md', 'utf8'),
  );
  expect(existsSync(join(cwd, 'docs/test-cases/cases.json'))).toBe(false);
});
it('writes all four formats from one selection, counting cases once', async () => {
  const { cwd, cli, stdout, stderr } = setup();
  expect(
    await cli(
      '--format',
      'markdown',
      '--format',
      'json',
      '--format',
      'csv',
      '--format',
      'xlsx',
      '--output',
      'bundle',
    ),
  ).toBe(0);
  expect(stderr).toEqual([]);
  expect(stdout.at(-1)).toBe('Found 1 | Generated 1 | Skipped 0 | Warnings 0');
  for (const [name, ext] of [
    ['shop/cart.spec.md', 'md'],
    ['cases.csv', 'csv'],
  ] as const)
    expect(readFileSync(join(cwd, 'bundle', name), 'utf8')).toBe(
      readFileSync('tests/fixtures/cart/expected.' + ext, 'utf8'),
    );
  expect(JSON.parse(readFileSync(join(cwd, 'bundle/cases.json'), 'utf8'))).toEqual(
    JSON.parse(readFileSync('tests/fixtures/cart/expected.json', 'utf8')),
  );
  expect(readFileSync(join(cwd, 'bundle/cases.xlsx')).subarray(0, 2).toString()).toBe('PK');
});
it('stages all formats before replacing any previous file', async () => {
  const { cwd, cli, stderr } = setup();
  writeFileSync(join(cwd, 'cases.json'), 'previous');
  writeFileSync(join(cwd, 'blocked'), 'file');
  writeFileSync(
    join(cwd, 'spec2docs.config.ts'),
    "export default {exporters:[{format:'json',output:'cases.json'},{format:'csv',output:'blocked/cases.csv'}]}",
  );
  expect(await cli()).toBe(1);
  expect(stderr.join(' ')).toContain('F003');
  expect(readFileSync(join(cwd, 'cases.json'), 'utf8')).toBe('previous');
});

it('does not follow a symlink under a grouped output directory', async () => {
  const { cwd, cli, stderr } = setup();
  mkdirSync(join(cwd, 'out'));
  mkdirSync(join(cwd, 'external'));
  symlinkSync(join(cwd, 'external'), join(cwd, 'out/shop'), 'junction');
  expect(await cli('--output', 'out')).toBe(1);
  expect(stderr.join(' ')).toContain('F003');
  expect(existsSync(join(cwd, 'external/cart.spec.md'))).toBe(false);
});
it('rejects duplicate paths through aliased directories before creating outputs', async () => {
  const { cwd, cli, stderr } = setup();
  mkdirSync(join(cwd, 'out'));
  symlinkSync(join(cwd, 'out'), join(cwd, 'link'), 'junction');
  writeFileSync(
    join(cwd, 'spec2docs.config.ts'),
    "export default {exporters:[{format:'csv',output:'link/sub/data.csv'},{format:'csv',output:'out/sub/data.csv',rowMode:'step'}]}",
  );
  expect(await cli()).toBe(1);
  expect(stderr.join(' ')).toMatch(/C001.*conflict/i);
  expect(existsSync(join(cwd, 'out/sub'))).toBe(false);
});
it('accepts a dotted directory for a bundle and lets an explicit JSON file override configured CSV', async () => {
  const { cwd, cli } = setup();
  writeFileSync(
    join(cwd, 'spec2docs.config.ts'),
    "export default {exporters:[{format:'csv',output:'before.csv'}]}",
  );
  expect(await cli('--format', 'csv', '--format', 'json', '--output', 'release.0.6')).toBe(0);
  expect(existsSync(join(cwd, 'release.0.6/cases.csv'))).toBe(true);
  expect(await cli('--output', 'report.json')).toBe(0);
  expect(existsSync(join(cwd, 'report.json'))).toBe(true);
  expect(existsSync(join(cwd, 'before.csv'))).toBe(false);
});
it('retains the full path of skipped cases when export hierarchy is disabled', async () => {
  const { cwd, cli, stderr } = setup();
  writeFileSync(
    join(cwd, 'spec2docs.config.ts'),
    'export default {hierarchy:{includeDirectories:false,includeDescribe:false}}',
  );
  writeFileSync(
    join(cwd, 'tests/shop/broken.spec.ts'),
    "import {test} from '@playwright/test'; test.describe('Cart',()=>test('Lost',()=>{}));",
  );
  expect(await cli()).toBe(1);
  expect(stderr.join(' ')).toContain('[shop > Cart > Lost]');
});

it('exports configured CSV presets separately and accepts an explicit CLI override', async () => {
  const { cwd, cli, stderr } = setup();
  writeFileSync(
    join(cwd, 'spec2docs.config.ts'),
    `export default {exporters:[{format:'csv',preset:'generic',columns:{title:'Case'}},{format:'csv',preset:'testrail'},{format:'csv',preset:'testops'}]}`,
  );
  expect(await cli('--output', 'bundle'), stderr.join(' ')).toBe(0);
  expect(readFileSync(join(cwd, 'bundle/generic.csv'), 'utf8')).toBe('Case\nУдаление товара\n');
  for (const name of ['testrail', 'testops'])
    expect(readFileSync(join(cwd, 'bundle', name + '.csv'), 'utf8')).toBe(
      readFileSync(`tests/fixtures/cart/${name}.csv`, 'utf8'),
    );
  expect(await cli('--output', 'one.csv')).toBe(1);
  expect(await cli('--preset', 'generic', '--output', 'one.csv')).toBe(0);
  expect(readFileSync(join(cwd, 'one.csv'), 'utf8')).toBe(
    readFileSync('tests/fixtures/cart/expected.csv', 'utf8'),
  );
});

it('rejects incompatible preset options before replacing files', async () => {
  const { cwd, cli, stderr } = setup();
  writeFileSync(join(cwd, 'one.csv'), 'keep');
  for (const args of [
    ['--preset', 'testit'],
    ['--preset', 'unknown'],
    ['--preset', 'qase', '--format', 'xlsx'],
    ['--preset', 'generic', '--format', 'csv', '--format', 'csv'],
  ]) {
    expect(await cli(...args, '--output', 'one.csv')).toBe(1);
    expect(stderr.pop()).toContain('C001');
  }
  writeFileSync(
    join(cwd, 'spec2docs.config.ts'),
    `export default {exporters:[{format:'csv',preset:'qase',rowMode:'case'}]}`,
  );
  expect(await cli('--output', 'one.csv')).toBe(1);
  expect(readFileSync(join(cwd, 'one.csv'), 'utf8')).toBe('keep');
});

it('marks TMS imports as unverified and keeps profiles apart for file grouping', async () => {
  const { cwd, cli, stdout } = setup();
  writeFileSync(
    join(cwd, 'spec2docs.config.ts'),
    `export default {exporters:[{format:'csv',preset:'testrail'},{format:'csv',preset:'testops'}]}`,
  );
  expect(await cli('--grouping', 'file', '--output', 'bundle')).toBe(0);
  for (const name of ['testops', 'testrail']) {
    expect(readFileSync(join(cwd, 'bundle', name, 'shop/cart.spec.csv'), 'utf8')).toBe(
      readFileSync(`tests/fixtures/cart/${name}.csv`, 'utf8'),
    );
    expect(stdout.join(' ')).toContain(`Unverified TMS import: ${name}`);
  }
});
it('checks each repeated grep and combines valid expressions', async () => {
  const { cli, stdout, stderr } = setup();
  expect(await cli('--grep', 'товара', '--grep', 'missing')).toBe(0);
  expect(stdout.join(' ')).toContain('Found 1');
  expect(await cli('--grep', '[', '--grep', 'missing')).toBe(1);
  expect(stderr.join(' ')).toContain('C001');
});
it('rejects symlinks in inferred preset directories', async () => {
  const { cwd, cli, stderr } = setup();
  writeFileSync(
    join(cwd, 'spec2docs.config.ts'),
    `export default {exporters:[{format:'csv',preset:'testrail'},{format:'csv',preset:'testops'}]}`,
  );
  mkdirSync(join(cwd, 'bundle'));
  mkdirSync(join(cwd, 'external'));
  symlinkSync(join(cwd, 'external'), join(cwd, 'bundle/testrail'), 'junction');
  expect(await cli('--grouping', 'file', '--output', 'bundle')).toBe(1);
  expect(stderr.join(' ')).toContain('F003');
  expect(existsSync(join(cwd, 'external/shop/cart.spec.csv'))).toBe(false);
});

it('writes the Qase reference file to the default preset path', async () => {
  const { cwd, cli } = setup();
  expect(await cli('--preset', 'qase', '--format', 'csv')).toBe(0);
  expect(readFileSync(join(cwd, 'docs/test-cases/qase.csv'), 'utf8')).toBe(
    readFileSync('tests/fixtures/cart/qase.csv', 'utf8'),
  );
});
