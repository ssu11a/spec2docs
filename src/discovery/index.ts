import { readdir, type Dirent } from 'node:fs';
import { stat } from 'node:fs/promises';
import { posix, relative, resolve, sep, win32 } from 'node:path';
import { glob } from 'tinyglobby';
import type { ResolvedConfig, ProjectSelection } from '../types.js';

async function scan(cwd: string, config: ResolvedConfig): Promise<string[]> {
  const match = config.testMatch.filter((p) => typeof p === 'string');
  const include = config.testMatch.filter((p) => typeof p !== 'string');
  const exclude = config.testIgnore.filter((p) => typeof p !== 'string');
  for (const pattern of match) {
    const path = pattern.replace(/^!/, '');
    // tinyglobby also removes escape characters from the directory it traverses.
    const unescaped = path.replaceAll('\\', '');
    if (
      win32.isAbsolute(path) ||
      path.split(/[\\/]/).includes('..') ||
      unescaped.split('/').includes('..')
    ) {
      throw new Error('testMatch must be relative to testDir and cannot contain parent segments');
    }
  }
  const root = resolve(cwd, config.testDir);
  if (!(await stat(root)).isDirectory()) {
    throw new Error(`Expected testDir to be a directory: ${config.testDir}`);
  }

  // tinyglobby suppresses traversal errors. Keep the first one so that callers
  // never receive a partial list. A missing glob prefix simply has no matches.
  let failure: NodeJS.ErrnoException | undefined;
  const readDirectory = (
    path: string,
    options: { withFileTypes: true },
    done: (error: NodeJS.ErrnoException | null, entries: Dirent[]) => void,
  ) => {
    readdir(path, options, (error, entries) => {
      if (error && error.code !== 'ENOENT') failure ??= error;
      done(error, entries);
    });
  };
  const options = {
    cwd: root,
    ignore: config.testIgnore.filter((p) => typeof p === 'string'),
    followSymbolicLinks: false,
    fs: { readdir: readDirectory as typeof readdir },
  };
  const files = new Set(match.length ? await glob(match, options) : []);
  if (include.length) {
    for (const file of await glob('**/*', options)) {
      if (matches(include, resolve(root, file).split(sep).join('/'))) files.add(file);
    }
  }
  if (failure) throw failure;
  return [...files]
    .map((file) => resolve(root, file))
    .filter((file) => !matches(exclude, file.split(sep).join('/')))
    .map((file) => relative(cwd, file).split(sep).join('/'))
    .sort();
}

function matches(patterns: RegExp[], value: string) {
  return patterns.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(value);
  });
}

export async function discoverProjects(
  cwd: string,
  config: ResolvedConfig,
): Promise<Map<string, ProjectSelection[]>> {
  const found = new Map<string, ProjectSelection[]>();
  for (const project of config.projects ?? [{}]) {
    const name = project.name ?? '';
    if (config.excludeProjects?.includes(name)) continue;
    const settings = { ...config, ...project };
    const testDir = relative(cwd, resolve(cwd, settings.testDir)).split(sep).join('/') || '.';
    for (const file of await scan(cwd, settings)) {
      const selections = found.get(file) ?? [];
      const { grep, grepInvert } = settings;
      selections.push({ name, testDir, ...(grep && { grep }), ...(grepInvert && { grepInvert }) });
      found.set(file, selections);
    }
  }
  return new Map([...found.keys()].sort().map((key) => [key, found.get(key)!]));
}

export async function discover(cwd: string, config: ResolvedConfig): Promise<string[]> {
  return [...(await discoverProjects(cwd, config)).keys()];
}

export function selectProjects(
  projects: ProjectSelection[],
  test: { title: string; suite: string[]; tags?: string[]; source: { filePath: string } },
) {
  const selected = projects.filter(({ name, testDir, grep, grepInvert }) => {
    const file = posix.relative(testDir, test.source.filePath);
    const full = [name, file, ...test.suite, test.title, ...(test.tags ?? [])]
      .filter(Boolean)
      .join(' ');
    return (!grep || matches(grep, full)) && (!grepInvert || !matches(grepInvert, full));
  });
  if (!selected[0]) return;
  return {
    projects: [...new Set(selected.map((p) => p.name).filter(Boolean))],
    testDir: selected[0].testDir,
  };
}
