import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Documentation } from '../documentation/index.js';

export async function writeJson(path: string, doc: Documentation) {
  const parent = dirname(path);
  await mkdir(parent, { recursive: true });
  const temp = await mkdtemp(join(parent, '.spec2docs-'));
  try {
    const file = join(temp, 'cases.json');
    await writeFile(file, JSON.stringify(doc, null, 2) + '\n', 'utf8');
    await rename(file, path);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
