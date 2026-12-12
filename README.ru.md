# Spec2Docs

**Версия 0.2.0** создаёт тест-кейсы в формате JSON по шагам и проверкам Playwright Test на TypeScript. [English](README.md)

Spec2Docs читает исходники и конфигурацию статически. Он не запускает код проекта или браузер.

## Локальная установка

Понадобятся Node.js от 22.14 и Corepack. В репозитории Spec2Docs выполните

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm build
npm pack
```

Перейдите в проект Playwright, подставьте путь к собранному архиву и выполните

```sh
npm install --save-dev /path/to/spec2docs-0.2.0.tgz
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

## Границы версии

Импортируйте `test` и `expect` напрямую из `@playwright/test`. Используйте строковые литералы для названий и сообщений. Размещайте проверки внутри `test.step`. Сообщение можно передать строкой или через `{ message: '...' }`. Поддерживаются `expect.soft`, `.not`, `expect.poll` и вложенные проверки в `toPass`. Проверки без сообщения не попадают в результаты. Пустые шаги сохраняются.

Вызовы Page Object и вспомогательных функций, псевдонимы импортов, вычисляемые строки, хуки, фикстуры и метаданные пока не раскрываются. Доступен только JSON.

## Настройки

Приоритет определяется отдельно для каждого поля. Аргументы CLI имеют приоритет над `spec2docs.config.ts`, а настройки Spec2Docs — над глобальными настройками `playwright.config.ts`. Для отсутствующих полей используются встроенные значения. Запускайте команду из каталога с конфигурацией. Экспортируйте по умолчанию объект с литеральными значениями или результат вызова `defineConfig`.

```ts
import { defineConfig } from 'spec2docs';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.{spec,test}.ts',
  testIgnore: ['**/drafts/**'],
});
```

Задавайте строковые glob-шаблоны относительно `testDir`. Сегменты `..` в `testMatch` запрещены. В командной строке заключайте шаблоны в кавычки. Доступны параметры `--test-dir`, `--test-match`, `--test-ignore` и `--tsconfig`. Путь `tsconfig` по умолчанию равен `./tsconfig.json` и предназначен для будущего анализа. Настройки отдельных проектов пока не учитываются. Предупреждение A006 означает, что значение настройки Playwright не удалось прочитать статически.

Строковые шаблоны Playwright вида `*.test.ts` охватывают и вложенные каталоги. Для рекурсивного поиска в Spec2Docs и CLI используйте `**/*.test.ts`. Значение `testIgnore: []` отменяет унаследованные исключения. Поиск через tinyglobby учитывает регистр и по умолчанию пропускает скрытые файлы и каталоги. Регулярные выражения и динамические значения не поддерживаются.

Пакет экспортирует `defineConfig` для ESM и CommonJS.

## Проверки в репозитории

```sh
corepack pnpm format:check
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test
corepack pnpm coverage
corepack pnpm test:e2e
```
