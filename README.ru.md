# Spec2Docs

**Версия 0.1.0** находит файлы тестов Playwright в проектах на TypeScript. [English](README.md)

`check` выводит найденные пути без выполнения тестов и файлов конфигурации. Команда пока не проверяет полноту кейсов и не создаёт документацию. При ошибке она возвращает ненулевой код.

## Локальная установка

Понадобятся Node.js от 22.14 и Corepack. В репозитории Spec2Docs выполните

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm build
npm pack
```

Перейдите в проект Playwright, подставьте путь к собранному архиву и выполните

```sh
npm install --save-dev /path/to/spec2docs-0.1.0.tgz
npx spec2docs check --help
npx spec2docs check
npx spec2docs check --test-dir e2e --test-match "**/*.spec.ts"
```

По умолчанию в выборку попадут `tests/cart.spec.ts` и `tests/api/user.test.ts`. Файл `tests/helpers.ts` будет пропущен.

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

Пакет экспортирует `defineConfig` для ESM и CommonJS. Версии и команды проверки приведены в [руководстве разработчика](docs/development/setup.md).

## В планах

1. Автор теста описывает действия в `test.step`, ожидаемые состояния в сообщениях `expect`, тестовые данные в аннотациях.
2. Spec2Docs читает исходники и прослеживает вызовы Page Object и фикстур без запуска тестов.
3. Команда `check` проверяет полноту кейсов. Команда `generate` создаёт файлы и перечисляет пропущенные кейсы с указанием причин.
4. Пользователь импортирует файл в TMS. Хранить файл в репозитории автотестов не требуется.

## Документация

- [Замысел](docs/product/vision.md), [требования](docs/product/requirements.md), [соглашения для авторов тестов](docs/product/conventions.md), [сценарии использования](docs/product/use-cases.md).
- [Архитектура](docs/architecture/overview.md), [анализ исходников](docs/architecture/static-analysis.md), [модель](docs/architecture/data-model.md), [диагностика](docs/architecture/diagnostics.md), [экспорт](docs/architecture/exporters.md).
- [Дорожная карта](docs/development/roadmap.md), [спецификация первого этапа](docs/development/v0.1.0.md), [бэклог](docs/development/backlog.md), [стратегия тестирования](docs/development/testing-strategy.md).
- [Архитектурные решения](docs/decisions/README.md), [инструкции для агентов](AGENTS.md).
- [Работа с агентами](docs/development/agent-workflow.md)
