import { readdir, type Dirent } from 'node:fs';
import { stat } from 'node:fs/promises';
import { relative, resolve, sep, win32 } from 'node:path';
import { glob } from 'tinyglobby';
import type { ResolvedConfig } from '../types.js';

export async function discover(cwd: string, config: ResolvedConfig): Promise<string[]> {
  for (const pattern of config.testMatch) {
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
  const files = await glob(config.testMatch, {
    cwd: root,
    ignore: config.testIgnore,
    followSymbolicLinks: false,
    fs: { readdir: readDirectory as typeof readdir },
  });
  if (failure) throw failure;
  return files.map((file) => relative(cwd, resolve(root, file)).split(sep).join('/')).sort();
}
