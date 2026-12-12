import { Command } from 'commander';
import { check, generate } from '../core/index.js';
import type { Config, Diagnostic } from '../types.js';

function discoveryOptions(command: Command) {
  return command
    .option('--test-dir <path>', 'Test directory')
    .option('--test-match <glob>', 'Include files matching this glob')
    .option('--test-ignore <glob>', 'Exclude files matching this glob')
    .option('--tsconfig <path>', 'TypeScript configuration path');
}

export async function run(
  args: string[],
  cwd: string,
  out: (line: string) => void,
  err: (line: string) => void,
) {
  let status = 0;
  function report(diagnostics: Diagnostic[]) {
    for (const { severity, code, message, source, testTitle } of diagnostics) {
      const position = source ? `${source.filePath}:${source.line}:${source.column} ` : '';
      const title = testTitle ? `[${testTitle}] ` : '';
      err(`${position}${severity} ${code} ${title}${message}`);
      if (severity === 'error') status = 1;
    }
  }
  const program = new Command()
    .name('spec2docs')
    .description('Discover Playwright tests and generate JSON test cases');
  discoveryOptions(program.command('check'))
    .description('List files only. Test case completeness is not checked.')
    .action(async (options: Config) => {
      const result = await check(cwd, options);
      report(result.diagnostics);
      if (status) return;
      for (const file of result.files) out(file);
      out(`Found ${result.files.length} file(s). Test case completeness is not checked.`);
    });
  discoveryOptions(program.command('generate'))
    .description('Write test cases as JSON without completeness validation.')
    .option('--format <format>', 'Output format', 'json')
    .option('--output <path>', 'JSON file', 'docs/test-cases/cases.json')
    .action(async ({ format, output, ...options }: Config & { format: string; output: string }) => {
      if (format !== 'json' || !output.toLowerCase().endsWith('.json')) {
        report([
          {
            severity: 'error',
            code: 'C001',
            message:
              format !== 'json' ? 'Expected --format json.' : 'Expected a .json file for --output.',
          },
        ]);
        return;
      }
      const result = await generate(cwd, options, output);
      report(result.diagnostics);
      if (!status)
        out(
          `Generated ${result.count} case(s) in ${output}. Test case completeness is not checked.`,
        );
    });
  await program.parseAsync(args, { from: 'user' });
  return status;
}
