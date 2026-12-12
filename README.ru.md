# Spec2Docs

**Версия 0.3.0** создаёт тест-кейсы в формате JSON по шагам и проверкам Playwright Test на TypeScript. [English](README.md)

Spec2Docs читает исходники и конфигурацию статически. Он не запускает код проекта или браузер.

## Локальная установка

Понадобятся Node.js от 22.14 и Corepack. В репозитории Spec2Docs выполните

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm build
npm pack
```

Перейдите в TypeScript-проект с установленным `@playwright/test`, подставьте путь к собранному архиву и выполните

```sh
npm install --save-dev /path/to/spec2docs-0.3.0.tgz
npx spec2docs generate --help
```

Чтобы сразу попробовать генерацию в репозитории Spec2Docs после сборки, выполните из его корня

```sh
node dist/cli.js generate --test-dir tests/fixtures/cart/tests
```

Откройте `docs/test-cases/cases.json`. В нём будет кейс «Удаление товара» из [примера](tests/fixtures/cart/tests/shop/cart.spec.ts).

## Первый тест-кейс

Сохраните пример в `tests/shop/cart.spec.ts`. Для наглядности значения проверок заданы прямо в тесте.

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

Команда `check` выводит найденные пути без записи файлов. По умолчанию обе команды ищут `**/*.{spec,test}.ts` в `./tests`. Они пока не проверяют полноту кейсов. Ошибки дают ненулевой код завершения.

`generate` записывает один JSON-файл в UTF-8. Без аргументов путь равен `docs/test-cases/cases.json`. Укажите файл с расширением `.json`. **Повторная генерация заменяет содержимое файла.**

В массиве `cases` найдите кейс `Remove a product` с путём набора `["shop", "Cart"]`. У шага `Remove the item` есть вложенные шаги в `steps` и результаты в `expectedResults`. Поле `order` задаёт общий порядок элементов обоих массивов внутри одного шага, начиная с нуля.

| order | Поле | Содержимое |
| --- | --- | --- |
| 0 | `expectedResults[0].description` | The cart contains one item |
| 1 | `steps[0].title` | Confirm removal |
| 2 | `expectedResults[1].description` | The cart is empty |

Результат `No error is displayed` относится к ближайшему шагу `Confirm removal` и имеет `order: 0` внутри него. Поле `source` указывает файл, строку и столбец исходного вызова.

## Проверки в Page Object

Сохраните второй пример в `tests/empty-cart.spec.ts` и повторите команду `npx spec2docs generate --output cases.json`.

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

У шага появится результат `Product Blue Top is absent from the cart`. Поле `source` результата указывает на проверку внутри метода, а `callStack` содержит место вызова из теста. Это работает и для вспомогательных функций и вложенных компонентов.

Передайте явное сообщение строкой или через `{ message: '...' }`. Поддерживаются `expect.soft`, `.not`, `expect.poll` и вложенные проверки в `toPass`. Пустые шаги сохраняются. Проверки без сообщения пропускаются. **Spec2Docs не придумывает ожидаемый результат по названию матчера.**

## Импорты и границы версии

Можно оставить `import { test, expect } from '@fixtures'`, если TypeScript находит этот модуль и его экспорты ведут к Playwright. Spec2Docs прослеживает псевдонимы импортов, реэкспорты, `test.extend` и `mergeTests`. Для поиска реализаций методов TypeScript нужны типы Page Object.

В названиях и сообщениях можно использовать константы, аргументы, свойства объектов, шаблонные строки и арифметику. В теле теста используйте `for (const item of items)` со статически известным массивом. Если значение в шаблоне неизвестно, может остаться плейсхолдер вроде `{userName}`. Анализатор не читает значения переменных окружения.

Доступен только JSON. Подготовка и очистка в хуках и фикстурах, метаданные, параметризация объявлений тестов и настройки отдельных проектов запланированы на 0.4.0.

## Настройки

Приоритет определяется отдельно для каждого поля. Аргументы CLI имеют приоритет над `spec2docs.config.ts`, а настройки Spec2Docs — над глобальными настройками `playwright.config.ts`. Для отсутствующих полей используются встроенные значения. Запускайте команду из каталога с конфигурацией. Экспортируйте по умолчанию объект с литеральными значениями или результат вызова `defineConfig`.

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

Задавайте строковые glob-шаблоны относительно `testDir`. Сегменты `..` в `testMatch` запрещены. В командной строке заключайте шаблоны в кавычки. Доступны параметры `--test-dir`, `--test-match`, `--test-ignore` и `--tsconfig`. Для поиска типов и путей `generate` по умолчанию использует `./tsconfig.json`. Если псевдонимы заданы в отдельном файле, выполните `npx spec2docs generate --tsconfig tsconfig.tests.json`. Предупреждение A006 означает, что значение настройки Playwright не удалось прочитать статически.

Строковые шаблоны Playwright вида `*.test.ts` охватывают и вложенные каталоги. Для рекурсивного поиска в Spec2Docs и CLI используйте `**/*.test.ts`. Значение `testIgnore: []` отменяет унаследованные исключения. Поиск через tinyglobby учитывает регистр и по умолчанию пропускает скрытые файлы и каталоги. Регулярные выражения и динамические значения не поддерживаются.

Пакет экспортирует `defineConfig` для ESM и CommonJS. Параметр `analysis.maxDepth` в `spec2docs.config.ts` ограничивает глубину вложенных вызовов. Укажите целое положительное число. По умолчанию предел равен 20.

## Если кейсы или результаты отсутствуют

Проверьте выбор файлов командой `npx spec2docs check`. Затем изучите предупреждения `generate`.

| Код | Что проверить |
| --- | --- |
| A001 | Проверьте реализацию метода, название или функцию обратного вызова в указанном месте. |
| A002 | Анализатор остановил обход рекурсивного вызова. Проверьте цепочку вызовов. |
| A003 | Превышен предел глубины. Проверьте цепочку перед увеличением `analysis.maxDepth`. |
| A004 | В цикле с неизвестным числом итераций найдены шаги или результаты. Используйте статический массив и for-of. |
| A005 | Число итераций превышает `analysis.maxLoopIterations` (по умолчанию 1000). |
| A008 | В найденном файле не распознано ни одного теста Playwright. Проверьте импорт `test`, выбранный tsconfig и объявления тестов. |

## Проверки в репозитории

```sh
corepack pnpm format:check
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm coverage
corepack pnpm test:e2e
```
