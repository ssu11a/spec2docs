import { readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { analyzeProject } from '../analyzer/project.js';
import { buildDocumentation } from '../documentation/index.js';
import { writeJson } from '../exporters/json.js';
import { applyLevels } from '../validation/levels.js';
import { validateCase } from '../validation/index.js';
import type { Documentation } from '../documentation/index.js';
import { parseConfig } from '../analyzer/index.js';
import { resolveConfig } from '../config/index.js';
import { discoverProjects } from '../discovery/index.js';
import type {
  Config,
  ConfigLayer,
  CheckResult,
  ProjectSelection,
  ResolvedConfig,
} from '../types.js';

async function select(
  cwd: string,
  overrides: Config,
): Promise<
  CheckResult & { config?: ResolvedConfig; selections?: Map<string, ProjectSelection[]> }
> {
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
    const selections = await discoverProjects(cwd, config);
    return { selections, files: [...selections.keys()], diagnostics, config };
  } catch (error) {
    diagnostics.push({
      severity: 'error',
      code: 'F001',
      message: `Cannot search testDir ${config.testDir}: ${String(error)}`,
    });
    return { files: [], diagnostics };
  }
}

async function prepare(
  cwd: string,
  overrides: Config,
): Promise<CheckResult & { document?: Documentation }> {
  const { files, diagnostics, config, selections } = await select(cwd, overrides);
  if (!config || !selections) return { files, diagnostics };
  const inputs = new Map<string, string>();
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
      return { files, diagnostics };
    }
    inputs.set(file, text);
  }
  const analysis = analyzeProject(cwd, inputs, config, selections);
  // Failure to enumerate declarations must remain fatal even when a case rule is disabled.
  for (const issue of analysis.diagnostics) {
    if (issue.code === 'A001') diagnostics.push(...applyLevels([issue], config.validation));
    else diagnostics.push(issue);
  }

  if (diagnostics.some((d) => d.severity === 'error')) return { files, diagnostics };
  const testDir = relative(cwd, resolve(cwd, config.testDir)).split(sep).join('/') || '.';
  const { cases } = buildDocumentation(analysis.tests, testDir);
  const valid = cases.filter((test, index) => {
    const ir = analysis.tests[index]!;
    const issues = applyLevels(
      [...(ir.diagnostics ?? []), ...validateCase(test, ir)],
      config.validation,
    );
    const testTitle = [...test.suite, test.title].join(' > ');
    for (const issue of issues) diagnostics.push({ ...issue, testTitle, testSource: test.source });
    return !issues.some((issue) => issue.severity === 'error');
  });
  return {
    files,
    diagnostics,
    document: { cases: valid },
    summary: { found: cases.length, skipped: cases.length - valid.length },
  };
}

export async function check(cwd: string, overrides: Config = {}): Promise<CheckResult> {
  const { files, diagnostics, summary } = await prepare(cwd, overrides);
  return { files, diagnostics, ...(summary && { summary }) };
}

export async function generate(cwd: string, overrides: Config, output: string) {
  const { document, diagnostics, summary } = await prepare(cwd, overrides);
  if (!document) return { diagnostics, count: 0 };
  try {
    await writeJson(resolve(cwd, output), document);
  } catch (error) {
    diagnostics.push({
      severity: 'error',
      code: 'F003',
      message: `Cannot write ${output}: ${String(error)}`,
    });
    return { diagnostics, count: 0 };
  }
  return { diagnostics, count: document.cases.length, summary };
}
