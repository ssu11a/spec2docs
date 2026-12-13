import { mkdir, mkdtemp, rename, rm, writeFile, lstat } from 'node:fs/promises';
import { dirname, join, resolve, relative, sep } from 'node:path';
import type { Documentation } from '../documentation/index.js';
import type { Format, ExportOptions } from '../types.js';
import type { Artifact } from './plan.js';
import { renderJson } from './json.js';
import { renderMarkdown } from './markdown.js';
import { renderCsv } from './csv.js';

type Content = string | Uint8Array;
interface Exporter {
  render(doc: Documentation, options: ExportOptions): Content | Promise<Content>;
}
const exporters: Record<Format, Exporter> = {
  json: { render: renderJson },
  markdown: { render: renderMarkdown },
  csv: { render: renderCsv },
  xlsx: {
    async render(doc, options) {
      const { renderXlsx } = await import('./xlsx.js');
      return renderXlsx(doc, options);
    },
  },
};

async function ensureParent(parent: string, root?: string) {
  if (!root) return mkdir(parent, { recursive: true });
  await mkdir(root, { recursive: true });
  let current = root;
  for (const part of relative(root, parent).split(sep).filter(Boolean)) {
    current = join(current, part);
    try {
      await mkdir(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (!(await lstat(current)).isDirectory())
        throw new Error('Expected a directory without symlinks: ' + current);
    }
  }
}
export async function writeExports(cwd: string, artifacts: Artifact[]) {
  const staged: { file: string; destination: string }[] = [];
  const directories: string[] = [];
  let current = '';
  try {
    for (const { path, directory, options, document } of artifacts) {
      current = path;
      const destination = resolve(cwd, path);
      const content = await exporters[options.format].render(document, options);
      const parent = dirname(destination);
      await ensureParent(parent, directory && resolve(cwd, directory));
      const existing = await lstat(destination).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (existing?.isDirectory()) throw new Error('Destination is a directory.');
      const temp = await mkdtemp(join(parent, '.spec2docs-'));
      directories.push(temp);
      const file = join(temp, 'output');
      await writeFile(file, content);
      staged.push({ file, destination });
    }
    for (const { file, destination } of staged) {
      current = destination;
      await rename(file, destination);
    }
  } catch (error) {
    throw new Error('Cannot write ' + current + ': ' + String(error));
  } finally {
    for (const directory of directories) await rm(directory, { recursive: true, force: true });
  }
}
