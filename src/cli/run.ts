import { Command } from 'commander';
import { check, generate } from '../core/index.js';
import type { CheckResult, Config, Diagnostic, LocationRef } from '../types.js';

function discoveryOptions(command: Command) {
  return command
    .option('--test-dir <path>', 'Test directory')
    .option('--test-match <glob>', 'Include files matching this glob')
    .option('--test-ignore <glob>', 'Exclude files matching this glob')
    .option('--tsconfig <path>', 'TypeScript configuration path');
}

function position(source: LocationRef) {
  return `${source.filePath}:${source.line}:${source.column}`;
}

export async function run(
  args: string[],
  cwd: string,
  out: (line: string) => void,
  err: (line: string) => void,
) {
  let status = 0;
  function report(diagnostics: Diagnostic[]) {
    for (const {
      severity,
      code,
      message,
      source,
      testTitle,
      testSource,
      callStack,
    } of diagnostics) {
      const origin = source ? `${position(source)} ` : '';
      const title = testTitle ? `[${testTitle}] ` : '';
      const context =
        severity === 'error' && testSource ? `Skipped ${title}(${position(testSource)}) — ` : title;
      err(`${context}${origin}${severity} ${code} ${message}`);
      for (const location of callStack?.slice().reverse() ?? [])
        err(`  called from ${position(location)}`);
      if (severity === 'error') status = 1;
    }
  }
  function totals(
    summary: NonNullable<CheckResult['summary']>,
    diagnostics: Diagnostic[],
    action: 'Valid' | 'Generated',
  ) {
    const { found, skipped } = summary;
    const warnings = diagnostics.filter((d) => d.severity === 'warning').length;
    out(
      `Found ${found} | ${action} ${found - skipped} | Skipped ${skipped} | Warnings ${warnings}`,
    );
  }
  const program = new Command()
    .name('spec2docs')
    .description('Discover Playwright tests and generate JSON test cases');
  discoveryOptions(program.command('check'))
    .description('Validate test cases without writing documentation.')
    .action(async (options: Config) => {
      const result = await check(cwd, options);
      report(result.diagnostics);
      if (!result.summary) return;
      for (const file of result.files) out(file);
      totals(result.summary, result.diagnostics, 'Valid');
    });
  discoveryOptions(program.command('generate'))
    .description('Validate test cases and write valid cases as JSON.')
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
      if (!result.summary) return;
      out(`Generated ${result.count} case(s) in ${output}.`);
      totals(result.summary, result.diagnostics, 'Generated');
    });
  await program.parseAsync(args, { from: 'user' });
  return status;
}
