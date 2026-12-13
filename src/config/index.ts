import { z } from 'zod';
import { ruleNames, type ConfigLayer, type ResolvedConfig, type FilePattern } from '../types.js';

const pathOrGlob = z.string().regex(/\S/, 'Expected a non-empty string');
const filter = z.union([pathOrGlob, z.instanceof(RegExp)]);
const patterns = z
  .union([filter, z.array(filter)])
  .transform((value) => (Array.isArray(value) ? value : [value]));
const testMatch = patterns.refine((list) => list.length > 0, 'Expected at least one pattern');
const grep = z
  .union([z.instanceof(RegExp), z.array(z.instanceof(RegExp))])
  .transform((value) => (Array.isArray(value) ? value : [value]));
const projectSchema = z
  .strictObject({
    name: z.string(),
    grep,
    grepInvert: grep,
    testDir: pathOrGlob,
    testMatch,
    testIgnore: patterns,
  })
  .partial();
const level = z.enum(['error', 'warn', 'off']);
const validation = z
  .strictObject(Object.fromEntries(Object.values(ruleNames).map((name) => [name, level])))
  .partial();
const schema = z
  .strictObject({
    validation,
    analysis: z
      .strictObject({
        maxDepth: z.number().int().positive(),
        maxLoopIterations: z.number().int().positive(),
        maxParameterizedCases: z.number().int().positive(),
      })
      .partial(),
    annotations: z
      .strictObject({
        description: pathOrGlob,
        priority: pathOrGlob,
        testDataPrefix: pathOrGlob,
        customFields: z.record(pathOrGlob, pathOrGlob),
      })
      .partial(),
    excludeTags: z.array(pathOrGlob),
    excludeProjects: z.array(pathOrGlob),
    testDir: pathOrGlob,
    testMatch,
    grep,
    grepInvert: grep,
    projects: z.array(projectSchema),
    testIgnore: patterns,
    tsconfig: pathOrGlob,
  })
  .partial();

function playwrightGlob(pattern: FilePattern) {
  if (typeof pattern !== 'string') return pattern;
  return pattern.startsWith('**/') ? pattern : `**/${pattern}`;
}

export function resolveConfig(layers: ConfigLayer[]) {
  const config: ResolvedConfig = {
    testDir: './tests',
    testMatch: ['**/*.{spec,test}.ts'],
    testIgnore: [],
    tsconfig: './tsconfig.json',
  };
  const diagnostics = layers.flatMap((layer) => layer.diagnostics);
  for (const { kind, values, sources } of layers) {
    const result = schema.safeParse(values);
    if (result.success) {
      if (kind === 'playwright') {
        for (const field of ['testMatch', 'testIgnore'] as const) {
          const globs = result.data[field];
          if (globs) result.data[field] = globs.map(playwrightGlob);
          for (const project of result.data.projects ?? []) {
            if (project[field]) project[field] = project[field].map(playwrightGlob);
          }
        }
      } else {
        // Higher-priority layers replace the same field on every Playwright project.
        for (const project of config.projects ?? []) {
          for (const key of ['testDir', 'testMatch', 'testIgnore'] as const) {
            if (result.data[key] !== undefined) delete project[key];
          }
        }
      }
      Object.assign(config, result.data);
      continue;
    }
    for (const issue of result.error.issues) {
      const field = String(issue.path[0] ?? 'config');
      const source = sources[field];
      diagnostics.push({
        severity: 'error',
        code: 'C001',
        message: `${issue.path.join('.') || field}: ${issue.message}`,
        ...(source && { source }),
      });
    }
  }
  return {
    config: diagnostics.some((d) => d.severity === 'error') ? undefined : config,
    diagnostics,
  };
}
