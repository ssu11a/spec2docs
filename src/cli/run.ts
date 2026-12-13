import { Command } from 'commander';
import { check, generate } from '../core/index.js';
import type { CheckResult, Config, Format, Grouping, Diagnostic, LocationRef } from '../types.js';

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
    .description('Discover Playwright tests and generate test documentation');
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
    .description('Validate test cases and export valid cases.')
    .option(
      '--format <format>',
      'Repeat for markdown, json, csv or xlsx',
      (value: string, previous: string[] = []) => [...previous, value],
    )
    .option('--grouping <grouping>', 'Group by project, file or case')
    .option('--output <path>', 'Output path')
    .action(
      async ({
        format,
        output,
        grouping,
        ...options
      }: Config & { format?: Format[]; output?: string; grouping?: Grouping }) => {
        if (format) options.exporters = format.map((format) => ({ format }));
        const result = await generate(cwd, options, output, grouping);
        report(result.diagnostics);
        if (!result.summary) return;
        for (const { path, count } of result.outputs) out(`Generated ${count} case(s) in ${path}.`);
        totals(result.summary, result.diagnostics, 'Generated');
      },
    );
  await program.parseAsync(args, { from: 'user' });
  return status;
}
