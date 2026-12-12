# Spec2Docs

**v0.3.0** turns Playwright Test steps and assertions in TypeScript into JSON test cases. [Русская версия](README.ru.md)

Spec2Docs reads source and configuration files statically without running project code or launching a browser.

## Try the local package

Use Node.js 22.14 or later with Corepack. In the Spec2Docs repository, run

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm build
npm pack
```

From a TypeScript project with `@playwright/test` installed, use the actual path to the archive and run

```sh
npm install --save-dev /path/to/spec2docs-0.3.0.tgz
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

## Assertions in Page Objects

Save this second example as `tests/empty-cart.spec.ts` and run `npx spec2docs generate --output cases.json` again.

```ts
import { expect, test, type Page } from '@playwright/test';

class CartPage {
  constructor(private readonly page: Page) {}

  async expectAbsent(name: string) {
    await expect(this.page.getByText(name), `Product ${name} is absent from the cart`).toHaveCount(0);
  }
}

test('Empty cart', async ({ page }) => {
  const product = { name: 'Blue Top' };
  const cart = new CartPage(page);
  await test.step('Open an empty cart', async () => {
    await page.setContent('<main>Cart is empty</main>');
    await cart.expectAbsent(product.name);
  });
});
```

The step gets the result `Product Blue Top is absent from the cart`. Its `source` points to the assertion in the method. Its `callStack` contains the call from the test. The same rules apply to helper functions and nested components.

Use an explicit message, either a string or `{ message: '...' }`. Spec2Docs recognizes `expect.soft`, `.not`, `expect.poll` and nested assertions in `toPass`. It keeps empty steps and omits assertions without a message. **A matcher alone never supplies the expected result.**

## Imports and scope

You can keep `import { test, expect } from '@fixtures'` when your TypeScript paths resolve that module and its exports lead back to Playwright. Spec2Docs follows import aliases, re-exports, `test.extend` and `mergeTests`. Keep Page Object types available to TypeScript so it can resolve method implementations.

Titles and messages can use constants, arguments, object properties, template strings and arithmetic. Use `for (const item of items)` inside a test with a statically known array. Unresolved names in templates can remain as placeholders such as `{userName}`. The analyzer never reads environment values.

JSON is the only output format. Hook and fixture setup and teardown, metadata, parameterized test declarations and per-project settings are planned for 0.4.0.

## Configuration

Each field uses the first available value from CLI options, `spec2docs.config.ts`, top-level settings in `playwright.config.ts`, then defaults. Run the command from the directory containing the configs. Use a default export with an object literal or a `defineConfig` call.

```ts
import { defineConfig } from 'spec2docs';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.{spec,test}.ts',
  testIgnore: ['**/drafts/**'],
  tsconfig: './tsconfig.json',
  analysis: { maxDepth: 20, maxLoopIterations: 1000 },
});
```

Use string globs relative to `testDir`. Avoid `..` segments in `testMatch`. Quote globs on the command line. The CLI accepts `--test-dir`, `--test-match`, `--test-ignore` and `--tsconfig`. `generate` uses `./tsconfig.json` by default to resolve types and paths. If your aliases are in a separate config, run `npx spec2docs generate --tsconfig tsconfig.tests.json`. A006 warns when a Playwright setting cannot be read statically.

Playwright string globs such as `*.test.ts` also match nested files. Use `**/*.test.ts` for recursive matching in Spec2Docs or the CLI. Set `testIgnore: []` to clear inherited exclusions. Matching uses tinyglobby with case-sensitive paths and skips hidden entries by default. Regular expressions and dynamic values are unsupported.

The package exports `defineConfig` for ESM and CommonJS. Set `analysis.maxDepth` to a positive integer in `spec2docs.config.ts` to limit the number of nested helper calls. The default is 20.

## If cases or results are missing

Run `npx spec2docs check` to verify file selection. Then inspect warnings from `generate`.

| Code | What to check |
| --- | --- |
| A001 | Check the method implementation, title or callback at the reported location. |
| A002 | The analyzer stopped following a recursive call. Check the call chain. |
| A003 | A call exceeded the depth limit. Check the chain before increasing `analysis.maxDepth`. |
| A004 | A loop with an unknown iteration count contains documented actions. Use a static array with for-of. |
| A005 | The loop exceeds `analysis.maxLoopIterations` (default 1000). |
| A008 | A matched file yielded no Playwright tests. Check how it imports `test`, the selected tsconfig and the test declarations. |

## Repository checks

```sh
corepack pnpm format:check
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm coverage
corepack pnpm test:e2e
```
