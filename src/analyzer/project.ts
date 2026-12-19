import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Project, ts } from 'ts-morph';
import type { Analysis } from '../ir/index.js';
import { selectProjects, type Candidate } from '../discovery/index.js';
import type { ProjectSelection, ResolvedConfig } from '../types.js';
import { CallResolver } from './resolver.js';
import { analyzeSource } from './spec.js';

export function analyzeProject(
  cwd: string,
  inputs: Map<string, string>,
  config: ResolvedConfig,
  selections: Map<string, ProjectSelection[]>,
  acceptsTest: (test: Candidate) => boolean = () => true,
): Analysis {
  const path = resolve(cwd, config.tsconfig);
  const hasConfig = existsSync(path);
  if (
    hasConfig
      ? ts.readConfigFile(path, ts.sys.readFile).error
      : path !== resolve(cwd, 'tsconfig.json')
  ) {
    return {
      tests: [],
      diagnostics: [
        {
          code: 'C002',
          severity: 'error',
          message: `Cannot read tsconfig: ${config.tsconfig}. Check the path and JSON syntax.`,
        },
      ],
    };
  }
  const project = new Project({
    ...(hasConfig ? { tsConfigFilePath: path } : {}),
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  });
  const files = Array.from(inputs, ([filePath, text]) => ({
    filePath,
    file: project.createSourceFile(resolve(cwd, filePath), text, { overwrite: true }),
  }));
  project.resolveSourceFileDependencies();
  const resolver = new CallResolver();
  const analysis: Analysis = { tests: [], diagnostics: [] };
  for (const { file, filePath } of files) {
    let recognized = false;
    const result = analyzeSource(
      file,
      filePath,
      cwd,
      resolver,
      config.analysis,
      config.annotations,
      {
        exclude({ tags }) {
          const excluded = tags?.some((tag) => config.excludeTags?.includes(tag)) ?? false;
          if (excluded) recognized = true;
          return excluded;
        },
        select(candidate) {
          recognized = true;
          if (!acceptsTest(candidate)) return;
          return selectProjects(selections.get(filePath) ?? [], {
            ...candidate,
            source: { filePath },
          });
        },
      },
    );
    if (!recognized && !result.diagnostics.some((d) => d.severity === 'error')) {
      analysis.diagnostics.push({
        severity: 'warning',
        code: 'A008',
        source: { filePath, line: 1, column: 1 },
        message:
          'No Playwright tests recognized. Check imports, tsconfig paths and test declarations.',
      });
    }
    analysis.tests.push(...result.tests);
    analysis.diagnostics.push(...result.diagnostics);
  }
  return analysis;
}
