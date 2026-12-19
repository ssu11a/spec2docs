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
const columnKeys = new Set([
  'suite',
  'title',
  'description',
  'priority',
  'tags',
  'preconditions',
  'testData',
  'steps',
  'expectedResults',
  'postconditions',
  'source',
  'projects',
  'modifiers',
  'annotations',
]);
const outputOptions = {
  grouping: z.enum(['project', 'file', 'case']).optional(),
  output: pathOrGlob.optional(),
};
const tableOptions = {
  ...outputOptions,
  rowMode: z.enum(['case', 'step']).optional(),
  columns: z
    .unknown()
    .superRefine((value, ctx) => {
      // Check raw keys before Zod strips __proto__ from records.
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const keys = Object.keys(value);
      if (!keys.length) ctx.addIssue({ code: 'custom', message: 'Expected at least one column' });
      for (const key of keys) {
        if (!columnKeys.has(key) && !/^customFields\..*\S/.test(key))
          ctx.addIssue({ code: 'custom', path: [key], message: 'Unknown export column' });
      }
    })
    .pipe(z.record(z.string(), pathOrGlob))
    .optional(),
};
const exporter = z
  .discriminatedUnion('format', [
    z.strictObject({ format: z.enum(['markdown', 'json']), ...outputOptions }),
    z.strictObject({
      format: z.literal('xlsx'),
      preset: z.literal('testit').optional(),
      ...tableOptions,
    }),
    z.strictObject({
      format: z.literal('csv'),
      preset: z.enum(['generic', 'qase', 'testrail', 'testops']).optional(),
      ...tableOptions,
      delimiter: z
        .string()
        .regex(
          /^[^"\r\n\0]+$/,
          'Expected a non-empty delimiter without quotes, newlines or null bytes',
        )
        .optional(),
    }),
  ])
  .superRefine((item, ctx) => {
    if (
      'preset' in item &&
      item.preset &&
      item.preset !== 'generic' &&
      (item.columns || item.rowMode || 'delimiter' in item)
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Named TMS presets use fixed columns, row mode and delimiter.',
      });
  });
const schema = z
  .strictObject({
    validation,
    exporters: z.array(exporter).min(1),
    hierarchy: z
      .strictObject({
        includeDirectories: z.boolean(),
        includeFileName: z.boolean(),
        includeDescribe: z.boolean(),
      })
      .partial(),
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
