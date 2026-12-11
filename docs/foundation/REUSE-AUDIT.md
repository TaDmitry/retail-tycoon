# Аудит переиспользования

Источник – текущий инженерный baseline ZIVQOR. Пакеты, lockfile, локальные инструкции и исходники
сверены по рабочей копии. Target – самостоятельный workspace `retail-tycoon`.

| Источник                                                                                 | Решение и назначение                                                                                                               | Зависимости, риски и проверка                                                                                                                                             |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`                                  | Adapt – два приложения и собственный lockfile.                                                                                     | Node 24.22.2, pnpm 12.16.1, TypeScript 6.0.3. Строгие peers, ограничения install scripts и релизов. Проверка frozen install. Workspace packages старого домена исключены. |
| `eslint.config.ts`, web architecture ESLint rule, TS configs                             | Adapt – flat ESLint, строгий TS, FSD public API и направление зависимостей, API domain/application boundaries.                     | Убраны ссылки на старый server transport и release gates. Проверка lint и typecheck.                                                                                      |
| `prettier.config.ts`, `stylelint.config.ts`, `.husky`, Commitlint                        | Reuse/adapt – общие правила форматирования, SCSS и Conventional Commits.                                                           | Оригинальный PRODUCT сохранён побайтово. Проверки format, Stylelint, staged checks и commit hooks.                                                                        |
| `apps/web/src/shared/config/i18n`, Next config и proxy                                   | Adapt – Next.js 16.4.5 (security patch к 16.4.3 источника), React 19.3.1, next-intl 4.14.9, RU/EN, новые сообщения и locale links. | Сохранены App Router и locale routing. Проверки SSR, валидности locale и переходов.                                                                                       |
| `apps/web/src/shared/ui/Button`, `Card`, reset, surface и focus rules                    | Reuse/adapt – нейтральные primitives, системная типографика и новые значения базовых tokens.                                       | clsx 2.1.1, Sass 1.106.1. Брендовые темы, локальные шрифты и иконки исключены. Проверка keyboard/focus, 320px и reduced motion.                                           |
| `apps/web/vitest.config.ts`, web E2E config, API test scripts                            | Adapt – Vitest 5.0.5, RTL, Playwright 1.64.1 и API Node test runner.                                                               | Новые fixtures. Zustand, RHF, Zod и MSW есть в исходнике, в foundation у них пока нет потребителей.                                                                       |
| `apps/api/src/bootstrap.ts`, `src/platform`, `scripts/migrate.ts`                        | Adapt – NestJS 12.3.2, Express 5.3.0, Helmet, JSON logs, request IDs, bounded readiness, Kysely 0.29.7, pg 8.23.1.                 | PostgreSQL 18.6 в отдельном Compose project. Проверки HTTP, миграций и отказа при потере БД. История миграций начинается с независимой инфраструктуры.                    |
| `apps/api/src/platform/identity`, `apps/api/src/modules/identity`, web auth и API client | Defer – регистрация и сессия на вертикальный срез.                                                                                 | Better Auth 1.7.12 в источнике связан с PostgreSQL, consent evidence, профилем, guards, cookies и email. См. контракт будущего переноса в [архитектуре](ARCHITECTURE.md). |
| `infra/compose.dev.yaml`, workflow platform-security                                     | Adapt – отдельная БД, pinned Actions, read-only workflow и CI без доступа к source workspace.                                      | Garage, Mailpit, deployment, старые схемы/данные и внешние каналы исключены.                                                                                              |
| История, продуктовые модули, assets и release configs                                    | Exclude.                                                                                                                           | Проверка Git index и зависимостей. Сторонние runtime-библиотеки устанавливаются из публичного реестра. В проекте нет перенесённых шрифтов и графики.                      |

## Версии и аудит зависимостей

Next.js и соответствующий ESLint plugin обновлены с 16.4.3 до 16.4.5 в целевом проекте. Это patch
release с исправлениями advisories, обнаруженных при первой установке.
[Релиз Next.js 16.4.5](https://github.com/vercel/next.js/releases/tag/v16.4.5).

После обновления production audit не выявил известных advisories. В полной проверке остаются два
moderate advisories транзитивного minimatch в инструментах разработки. Исправление затрагивает
major-версию minimatch и потребует проверки совместимости потребителей. CI проверяет production
дерево с уровнем low и весь workspace с уровнем high.
[GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249),
[GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4).

Лицензии основных runtime-пакетов проверены по установленным манифестам. Next.js, React, next-intl,
clsx, Sass, Nest, Kysely и pg используют MIT.
