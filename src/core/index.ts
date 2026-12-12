import { readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { analyzeFile } from '../analyzer/spec.js';
import { buildDocumentation } from '../documentation/index.js';
import { writeJson } from '../exporters/json.js';
import type { TestIR } from '../ir/index.js';
import { parseConfig } from '../analyzer/index.js';
import { resolveConfig } from '../config/index.js';
import { discover } from '../discovery/index.js';
import type { Config, ConfigLayer, CheckResult, Diagnostic } from '../types.js';

async function select(cwd: string, overrides: Config): Promise<CheckResult & { testDir?: string }> {
  const layers: ConfigLayer[] = [];
  for (const kind of ['playwright', 'spec2docs'] as const) {
    const file = `${kind}.config.ts`;
    let text: string;
    try {
      text = await readFile(join(cwd, file), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      return {
        files: [],
        diagnostics: [{ code: 'C002', severity: 'error', message: `${file}: ${String(error)}` }],
      };
    }
    layers.push(parseConfig(file, text, kind));
  }
  const { config, diagnostics } = resolveConfig([
    ...layers,
    { kind: 'cli', values: overrides, sources: {}, diagnostics: [] },
  ]);
  if (!config) return { files: [], diagnostics };
  try {
    return {
      files: await discover(cwd, config),
      diagnostics,
      testDir: relative(cwd, resolve(cwd, config.testDir)).split(sep).join('/') || '.',
    };
  } catch (error) {
    diagnostics.push({
      severity: 'error',
      code: 'F001',
      message: `Cannot search testDir ${config.testDir}: ${String(error)}`,
    });
    return { files: [], diagnostics };
  }
}

export async function check(cwd: string, overrides: Config = {}): Promise<CheckResult> {
  const { files, diagnostics } = await select(cwd, overrides);
  return { files, diagnostics };
}

function unattachedResults(test: TestIR): Diagnostic[] {
  const warnings: Diagnostic[] = [];
  for (const event of test.events) {
    if (event.kind !== 'expect' || !event.message?.trim()) continue;
    warnings.push({
      severity: 'warning',
      code: 'D003',
      source: event.source,
      testTitle: [...test.suite, test.title].join(' > '),
      message: 'Assertion outside a step was omitted from JSON.',
    });
  }
  return warnings;
}

export async function generate(cwd: string, overrides: Config, output: string) {
  const { files, diagnostics, testDir } = await select(cwd, overrides);
  if (!testDir) return { diagnostics, count: 0 };
  const tests: TestIR[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = await readFile(resolve(cwd, file), 'utf8');
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        code: 'F002',
        message: `Cannot read ${file}: ${String(error)}`,
      });
      return { diagnostics, count: 0 };
    }
    const result = analyzeFile(file, text);
    tests.push(...result.tests);
    diagnostics.push(...result.diagnostics);
    for (const test of result.tests) diagnostics.push(...unattachedResults(test));
  }
  if (diagnostics.some((d) => d.severity === 'error')) return { diagnostics, count: 0 };
  const doc = buildDocumentation(tests, testDir);
  try {
    await writeJson(resolve(cwd, output), doc);
  } catch (error) {
    diagnostics.push({
      severity: 'error',
      code: 'F003',
      message: `Cannot write ${output}: ${String(error)}`,
    });
    return { diagnostics, count: 0 };
  }
  return { diagnostics, count: doc.cases.length };
}
