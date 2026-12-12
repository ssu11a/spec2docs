import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseConfig } from '../analyzer/index.js';
import { resolveConfig } from '../config/index.js';
import { discover } from '../discovery/index.js';
import type { Config, ConfigLayer, CheckResult } from '../types.js';

export async function check(cwd: string, overrides: Config = {}): Promise<CheckResult> {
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
    return { files: await discover(cwd, config), diagnostics };
  } catch (error) {
    diagnostics.push({
      severity: 'error',
      code: 'F001',
      message: `Cannot search testDir ${config.testDir}: ${String(error)}`,
    });
    return { files: [], diagnostics };
  }
}
