import { Command } from 'commander';
import { check } from '../core/index.js';
import type { Config } from '../types.js';

export async function run(
  args: string[],
  cwd: string,
  out: (line: string) => void,
  err: (line: string) => void,
) {
  let status = 0;
  const program = new Command().name('spec2docs').description('Discover Playwright test files');
  program
    .command('check')
    .description('List files only. Test case completeness is not checked.')
    .option('--test-dir <path>', 'Test directory')
    .option('--test-match <glob>', 'Include files matching this glob')
    .option('--test-ignore <glob>', 'Exclude files matching this glob')
    .option('--tsconfig <path>', 'TypeScript configuration path')
    .action(async (options: Config) => {
      const result = await check(cwd, options);
      for (const { severity, code, message, source } of result.diagnostics) {
        const position = source ? `${source.filePath}:${source.line}:${source.column} ` : '';
        err(`${position}${severity} ${code} ${message}`);
        if (severity === 'error') status = 1;
      }
      if (status) return;
      for (const file of result.files) out(file);
      out(`Found ${result.files.length} file(s). Test case completeness is not checked.`);
    });
  await program.parseAsync(args, { from: 'user' });
  return status;
}
