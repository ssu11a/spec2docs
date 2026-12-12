# Spec2Docs

**v0.1.0** discovers Playwright test files in TypeScript projects. [Русская версия](README.ru.md)

`check` lists matching paths without executing tests or configuration files. It does not check case completeness or write documentation. An error produces a nonzero exit code.

## Try the local package

Use Node.js 22.14 or later with Corepack. In the Spec2Docs repository, run

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm build
npm pack
```

From your Playwright project, install the archive using its actual path and run

```sh
npm install --save-dev /path/to/spec2docs-0.1.0.tgz
npx spec2docs check --help
npx spec2docs check
npx spec2docs check --test-dir e2e --test-match "**/*.spec.ts"
```

By default, `check` finds `tests/cart.spec.ts` and `tests/api/user.test.ts` and skips `tests/helpers.ts`.

## Configuration

Each field uses the first available value from CLI options, `spec2docs.config.ts`, top-level settings in `playwright.config.ts`, then defaults. Run the command from the directory containing the configs. Use a default export with an object literal or a `defineConfig` call.

```ts
import { defineConfig } from 'spec2docs';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.{spec,test}.ts',
  testIgnore: ['**/drafts/**'],
});
```

Use string globs relative to `testDir`. Avoid `..` segments in `testMatch`. Quote globs on the command line. The CLI accepts `--test-dir`, `--test-match`, `--test-ignore` and `--tsconfig`. The `tsconfig` path defaults to `./tsconfig.json` and is reserved for later analysis. Project-specific settings are outside this release. A006 warns when a Playwright setting cannot be read statically.

Playwright string globs such as `*.test.ts` also match nested files. Use `**/*.test.ts` for recursive matching in Spec2Docs or the CLI. Set `testIgnore: []` to clear inherited exclusions. Matching uses tinyglobby with case-sensitive paths and skips hidden entries by default. Regular expressions and dynamic values are unsupported.

The package exports `defineConfig` for ESM and CommonJS. See the [development guide](docs/development/setup.md) for checks and versions.

## Planned test case generation

Spec2Docs will follow Page Objects and fixtures and turn named steps and assertion messages into manual test cases. For example,

```ts
test('Open cart', async ({ cartPage }) => {
  await test.step('Open the shopping cart', async () => {
    await cartPage.open();
    await expect(cartPage.items, 'The cart contains two items').toHaveCount(2);
  });
});
```

**Open cart**

| Step | Expected result |
| --- | --- |
| Open the shopping cart | The cart contains two items |

A future `generate` command will export Markdown, JSON, CSV or XLSX files for manual import into a test management system.

## Design documents in Russian

- [Vision](docs/product/vision.md) · [Requirements](docs/product/requirements.md) · [Authoring conventions](docs/product/conventions.md) · [Use cases](docs/product/use-cases.md)
- [Architecture](docs/architecture/overview.md) · [Static analysis](docs/architecture/static-analysis.md) · [Data model](docs/architecture/data-model.md) · [Diagnostics](docs/architecture/diagnostics.md) · [Exporters](docs/architecture/exporters.md)
- [Roadmap](docs/development/roadmap.md) · [Backlog](docs/development/backlog.md) · [Testing strategy](docs/development/testing-strategy.md) · [First milestone](docs/development/v0.1.0.md)
- [Architecture decisions](docs/decisions/README.md) · [Contributor instructions](AGENTS.md)
- [Agent workflow](docs/development/agent-workflow.md)
