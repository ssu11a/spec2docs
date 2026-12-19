import { realpathSync } from 'node:fs';
import { basename, join, posix, resolve, dirname, extname } from 'node:path';
import type { Documentation } from '../documentation/index.js';
import type { ExportOptions, Format, Grouping } from '../types.js';

type Target = ExportOptions & { sharedDirectory?: string };
export type Artifact = {
  directory?: string;
  path: string;
  document: Documentation;
  options: ExportOptions;
};
export const extensions: Record<Format, string> = {
  markdown: '.md',
  json: '.json',
  csv: '.csv',
  xlsx: '.xlsx',
};
export const defaultDirectory = 'docs/test-cases';

function slug(title: string) {
  return (
    Array.from(title.replace(/[^\p{L}\p{N}]+/gu, '-'))
      .slice(0, 55)
      .join('')
      .replace(/^-|-$/g, '') || 'case'
  );
}
export function planExports(
  doc: Documentation,
  roots: Map<string, string>,
  exporters: Target[] = [{ format: 'markdown' }],
  cwd = process.cwd(),
): Artifact[] {
  const plans: Artifact[] = [];
  for (const options of exporters) {
    const { format, output } = options;
    const ext = extensions[format];
    const suffix = output ? extname(output).toLowerCase() : '';
    const grouping =
      options.grouping ?? (format === 'markdown' && suffix !== ext ? 'file' : 'project');
    if (
      output &&
      (grouping === 'project' ? suffix !== ext : Object.values(extensions).includes(suffix))
    )
      throw new Error(
        'Invalid output ' + output + ' for format ' + format + ' and grouping ' + grouping + '.',
      );
    if (grouping === 'project') {
      plans.push({
        path: output ?? join(defaultDirectory, (options.preset ?? 'cases') + ext),
        document: doc,
        options,
      });
      continue;
    }
    const groups = new Map<string, Documentation>();
    for (const test of doc.cases) {
      const file = test.source.filePath;
      const group: Documentation = groups.get(file) ?? { cases: [] };
      group.cases.push(test);
      groups.set(file, group);
    }
    for (const [file, document] of groups) {
      const source = posix.relative(roots.get(file) ?? '.', file);
      const relativeStem = source.slice(0, source.length - posix.extname(source).length);
      if (
        relativeStem.split('/').some((part) => !part || part === '..' || part === '.') ||
        source.includes('\\') ||
        posix.isAbsolute(source)
      )
        throw new Error('Source outside testDir: ' + file);
      const directory = options.sharedDirectory ?? output ?? defaultDirectory;
      const profile = (!output || options.sharedDirectory) && options.preset;
      const stem = join(directory, profile || '', relativeStem);
      if (grouping === 'file') plans.push({ directory, path: stem + ext, document, options });
      else
        document.cases.forEach((test, i) => {
          const path = join(stem, String(i + 1).padStart(3, '0') + '-' + slug(test.title) + ext);
          plans.push({ directory, path, document: { cases: [test] }, options });
        });
    }
  }
  // Resolve only the parent: rename replaces the final entry without following a link.
  const parents = new Map<string, string>();
  function canonical(dir: string): string {
    const cached = parents.get(dir);
    if (cached) return cached;
    let resolved: string;
    try {
      resolved = realpathSync.native(dir);
    } catch (error) {
      if (
        !['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '') ||
        dirname(dir) === dir
      )
        throw error;
      resolved = join(canonical(dirname(dir)), basename(dir));
    }
    parents.set(dir, resolved);
    return resolved;
  }
  const files = new Set<string>();
  const dirs = new Set<string>();
  for (const { path } of plans) {
    const target = resolve(cwd, path);
    const key = join(canonical(dirname(target)), basename(target))
      .normalize()
      .toLowerCase();
    if (files.has(key) || dirs.has(key)) throw new Error('Conflicting output: ' + path);
    files.add(key);
    for (let parent = dirname(key); parent !== dirname(parent); parent = dirname(parent)) {
      if (files.has(parent)) throw new Error('Conflicting output: ' + path);
      dirs.add(parent);
    }
  }
  return plans;
}

export function targets(
  configured?: ExportOptions[],
  output?: string,
  grouping?: Grouping,
  explicitFormat = false,
): Target[] {
  if (grouping !== undefined && !['project', 'file', 'case'].includes(grouping))
    throw new Error('Expected --grouping project, file or case.');
  if (output !== undefined && !output.trim()) throw new Error('Expected a non-empty output.');
  const suffix = output ? extname(output).toLowerCase() : '';
  const inferred = (Object.keys(extensions) as Format[]).find((key) => extensions[key] === suffix);
  if (
    inferred &&
    !explicitFormat &&
    configured &&
    configured.filter((item) => item.format === inferred).length > 1
  )
    throw new Error('Ambiguous output format. Select --preset or --format.');
  const list: ExportOptions[] =
    inferred && !explicitFormat
      ? [
          {
            ...configured?.find((option) => option.format === inferred),
            format: inferred,
            grouping: 'project',
          },
        ]
      : (configured ?? [{ format: 'markdown' }]);
  if (output && suffix && !inferred && list.length === 1)
    throw new Error('Unsupported output extension: ' + suffix);
  if (inferred && list.length > 1) throw new Error('Use an output directory for multiple formats.');
  return list.map((item) => {
    const options: Target = { ...item, ...(grouping && { grouping }) };
    if (output) {
      const project =
        options.grouping === 'project' || (!options.grouping && options.format !== 'markdown');
      if (!project && list.length > 1 && options.preset) options.sharedDirectory = output;
      options.output =
        project && !inferred
          ? join(output, (options.preset ?? 'cases') + extensions[options.format])
          : output;
    }
    return options;
  });
}
