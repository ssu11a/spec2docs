import { z } from 'zod';
import type { ConfigLayer, ResolvedConfig } from '../types.js';

const pathOrGlob = z.string().regex(/\S/, 'Expected a non-empty string');
const patterns = z
  .union([pathOrGlob, z.array(pathOrGlob)])
  .transform((value) => (Array.isArray(value) ? value : [value]));
const schema = z
  .strictObject({
    analysis: z
      .strictObject({
        maxDepth: z.number().int().positive(),
        maxLoopIterations: z.number().int().positive(),
      })
      .partial(),
    testDir: pathOrGlob,
    testMatch: patterns.refine((list) => list.length > 0, 'Expected at least one pattern'),
    testIgnore: patterns,
    tsconfig: pathOrGlob,
  })
  .partial();

function playwrightGlob(pattern: string) {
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
