import { readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { analyzeProject } from '../analyzer/project.js';
import { buildDocumentation, suitePath } from '../documentation/index.js';
import { writeExports } from '../exporters/index.js';
import { planExports, targets, type Artifact } from '../exporters/plan.js';
import { applyLevels } from '../validation/levels.js';
import { validateCase } from '../validation/index.js';
import { parseConfig } from '../analyzer/index.js';
import { resolveConfig } from '../config/index.js';
import { discoverProjects, filterSelection, type Candidate } from '../discovery/index.js';
import type {
  Config,
  Selection,
  ConfigLayer,
  Grouping,
  CheckResult,
  ProjectSelection,
  ResolvedConfig,
} from '../types.js';

async function select(
  cwd: string,
  overrides: Config,
  selection: Selection,
): Promise<
  CheckResult & {
    config?: ResolvedConfig;
    acceptsTest?: (test: Candidate) => boolean;
    selections?: Map<string, ProjectSelection[]>;
  }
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
  let filters;
  try {
    filters = await filterSelection(cwd, config, selection);
  } catch (error) {
    diagnostics.push({ severity: 'error', code: 'C001', message: String(error) });
    return { files: [], diagnostics };
  }
  try {
    const selections = await discoverProjects(cwd, filters.config);
    for (const file of selections.keys()) if (!filters.acceptsFile(file)) selections.delete(file);
    if (selection.paths?.length && !selections.size) {
      diagnostics.push({
        severity: 'error',
        code: 'C001',
        message: 'No test files match the selected paths.',
      });
      return { files: [], diagnostics };
    }
    return {
      selections,
      acceptsTest: filters.acceptsTest,
      files: [...selections.keys()],
      diagnostics,
      config,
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

async function prepare(
  cwd: string,
  overrides: Config,
  output?: string,
  grouping?: Grouping,
  selection: Selection = {},
): Promise<CheckResult & { artifacts?: Artifact[] }> {
  const { files, diagnostics, config, selections, acceptsTest } = await select(
    cwd,
    overrides,
    selection,
  );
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
  const analysis = analyzeProject(cwd, inputs, config, selections, acceptsTest);
  // Failure to enumerate declarations must remain fatal even when a case rule is disabled.
  for (const issue of analysis.diagnostics) {
    if (issue.code === 'A001') diagnostics.push(...applyLevels([issue], config.validation));
    else diagnostics.push(issue);
  }

  if (diagnostics.some((d) => d.severity === 'error')) return { files, diagnostics };
  const testDir = relative(cwd, resolve(cwd, config.testDir)).split(sep).join('/') || '.';
  const { cases } = buildDocumentation(analysis.tests, testDir, config.hierarchy);
  const valid = cases.filter((test, index) => {
    const ir = analysis.tests[index]!;
    const issues = applyLevels(
      [...(ir.diagnostics ?? []), ...validateCase(test, ir)],
      config.validation,
    );
    const testTitle = [...suitePath(ir, testDir), test.title].join(' > ');
    for (const issue of issues) diagnostics.push({ ...issue, testTitle, testSource: test.source });
    return !issues.some((issue) => issue.severity === 'error');
  });
  const roots = new Map<string, string>();
  for (const test of analysis.tests)
    if (!roots.has(test.source.filePath)) roots.set(test.source.filePath, test.testDir ?? testDir);
  try {
    const artifacts = planExports(
      { cases: valid },
      roots,
      targets(config.exporters, output, grouping, !!overrides.exporters),
      cwd,
    );
    return {
      files,
      diagnostics,
      artifacts,
      summary: { found: cases.length, skipped: cases.length - valid.length },
    };
  } catch (error) {
    diagnostics.push({ severity: 'error', code: 'C001', message: String(error) });
    return { files, diagnostics };
  }
}

export async function check(
  cwd: string,
  overrides: Config = {},
  selection: Selection = {},
): Promise<CheckResult> {
  const { files, diagnostics, summary } = await prepare(
    cwd,
    overrides,
    undefined,
    undefined,
    selection,
  );
  return { files, diagnostics, ...(summary && { summary }) };
}

export async function generate(
  cwd: string,
  overrides: Config,
  output?: string,
  grouping?: Grouping,
  selection: Selection = {},
) {
  const { artifacts, diagnostics, summary } = await prepare(
    cwd,
    overrides,
    output,
    grouping,
    selection,
  );
  if (!artifacts || !summary) return { diagnostics, count: 0 };
  try {
    await writeExports(cwd, artifacts);
  } catch (error) {
    diagnostics.push({ severity: 'error', code: 'F003', message: String(error) });
    return { diagnostics, count: 0 };
  }
  return {
    diagnostics,
    count: summary.found - summary.skipped,
    summary,
    outputs: artifacts.map((a) => ({
      path: a.path,
      preset: a.options.preset,
      count: a.document.cases.length,
    })),
  };
}
