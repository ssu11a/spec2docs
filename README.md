# Spec2Docs

**v0.2.0** turns Playwright Test steps and assertions in TypeScript into JSON test cases. [Русская версия](README.ru.md)

Spec2Docs reads source and configuration files statically without running project code or launching a browser.

## Try the local package

Use Node.js 22.14 or later with Corepack. In the Spec2Docs repository, run

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm build
npm pack
```

From your Playwright project, install the archive using its actual path and run

```sh
npm install --save-dev /path/to/spec2docs-0.2.0.tgz
npx spec2docs generate --help
```

To try the built CLI on the included fixture, run this from the Spec2Docs repository root.

```sh
node dist/cli.js generate --test-dir tests/fixtures/cart/tests
```

Open `docs/test-cases/cases.json` to see the case from the [sample test](tests/fixtures/cart/tests/shop/cart.spec.ts).

## Generate your first case

Save this example as `tests/shop/cart.spec.ts`. The assertions use fixed values to keep the example small.

```ts
import { test, expect } from '@playwright/test';

test.describe('Cart', () => {
  test('Remove a product', async () => {
    await test.step('Remove the item', async () => {
      expect(1, 'The cart contains one item').toBe(1);
      await test.step('Confirm removal', async () => {
        expect.soft(false, { message: 'No error is displayed' }).not.toBeTruthy();
      });
      await expect.poll(() => 0, { message: 'The cart is empty' }).toBe(0);
    });
  });
});
```

```sh
npx spec2docs check
npx spec2docs generate --format json --output cases.json
```

`check` lists matching paths without writing files. Both commands default to `**/*.{spec,test}.ts` under `./tests`. Neither checks case completeness yet. Errors produce a nonzero exit code.

`generate` writes one UTF-8 JSON file, defaulting to `docs/test-cases/cases.json`. Choose an output path ending in `.json`. **Generating again replaces the file contents.**

In the `cases` array, look for `Remove a product` with the suite path `["shop", "Cart"]`. The `Remove the item` step stores nested steps in `steps` and results in `expectedResults`. The zero-based `order` field gives the sequence across both arrays within the same parent.

| order | Field | Value |
| --- | --- | --- |
| 0 | `expectedResults[0].description` | The cart contains one item |
| 1 | `steps[0].title` | Confirm removal |
| 2 | `expectedResults[1].description` | The cart is empty |

The result `No error is displayed` belongs to the nearest enclosing step, `Confirm removal`, with `order: 0` inside that step. The `source` field points to the file, line and column of the original call.

## Scope

Import `test` and `expect` directly from `@playwright/test`. Use string literals for titles and messages. Put assertions inside `test.step`. Pass the message as a string or as `{ message: '...' }`. Spec2Docs recognizes `expect.soft`, `.not`, `expect.poll` and nested assertions in `toPass`. It omits assertions without messages and keeps empty steps.

Page Object and helper calls, import aliases, computed strings, hooks, fixtures and metadata are outside this release. JSON is the only output format.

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

The package exports `defineConfig` for ESM and CommonJS.

## Repository checks

```sh
corepack pnpm format:check
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm coverage
corepack pnpm test:e2e
```
