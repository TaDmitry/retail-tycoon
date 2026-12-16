# Аудит переиспользования

Источник – текущий инженерный baseline ZIVQOR. Пакеты, lockfile, локальные инструкции и исходники
сверены по рабочей копии. Target – самостоятельный workspace `retail-tycoon`.

| Источник                                                                                 | Решение и назначение                                                                                               | Зависимости, риски и проверка                                                                                                                                             |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`                                  | Adapt – два приложения и собственный lockfile.                                                                     | Node 24.22.2, pnpm 12.29.0, TypeScript 6.0.3. Строгие peers, ограничения install scripts и релизов. Проверка frozen install. Workspace packages старого домена исключены. |
| `eslint.config.ts`, web architecture ESLint rule, TS configs                             | Adapt – flat ESLint, строгий TS, FSD public API и направление зависимостей, API domain/application boundaries.     | Убраны ссылки на старый server transport и release gates. Проверка lint и typecheck.                                                                                      |
| `prettier.config.ts`, `stylelint.config.ts`, `.husky`, Commitlint                        | Reuse/adapt – общие правила форматирования, SCSS и Conventional Commits.                                           | Оригинальный PRODUCT сохранён побайтово. Проверки format, Stylelint, staged checks и commit hooks.                                                                        |
| `apps/web/src/shared/config/i18n`, Next config и proxy                                   | Adapt – Next.js 16.5.1, React 19.3.1, next-intl 4.17.2, RU/EN, новые сообщения и locale links.                     | Сохранены App Router и locale routing. Проверки SSR, валидности locale и переходов.                                                                                       |
| `apps/web/src/shared/ui/Button`, `Card`, reset, surface и focus rules                    | Reuse/adapt – полный публичный набор UI-примитивов, системная типографика и новые значения базовых tokens.         | clsx 2.1.1, Sass 1.109.0. Перенесены нейтральные SVG для UI-kit с лицензиями. Брендовые темы и шрифты исключены. Проверка keyboard/focus, 300 px и reduced motion.        |
| `apps/web/vitest.config.ts`, web E2E config, API test scripts                            | Adapt – Vitest 5.1.2, RTL, Playwright 1.66.0 и API Node test runner.                                               | Новые fixtures. Zustand, RHF, Zod и MSW есть в исходнике, в foundation у них пока нет потребителей.                                                                       |
| `apps/api/src/bootstrap.ts`, `src/platform`, `scripts/migrate.ts`                        | Adapt – NestJS 12.6.3, Express 5.3.0, Helmet, JSON logs, request IDs, bounded readiness, Kysely 0.29.9, pg 8.23.1. | PostgreSQL 18.6 в отдельном Compose project. Проверки HTTP, миграций и отказа при потере БД. История миграций начинается с независимой инфраструктуры.                    |
| `apps/api/src/platform/identity`, `apps/api/src/modules/identity`, web auth и API client | Defer – регистрация и сессия на вертикальный срез.                                                                 | Better Auth 1.7.12 в источнике связан с PostgreSQL, consent evidence, профилем, guards, cookies и email. См. контракт будущего переноса в [архитектуре](ARCHITECTURE.md). |
| `infra/compose.dev.yaml`, workflow platform-security                                     | Adapt – отдельная БД, pinned Actions, read-only workflow и CI без доступа к source workspace.                      | Garage, Mailpit, deployment, старые схемы/данные и внешние каналы исключены.                                                                                              |
| История, продуктовые модули, assets и release configs                                    | Exclude.                                                                                                           | Проверка Git index и зависимостей. Сторонние runtime-библиотеки устанавливаются из публичного реестра. Локальные SVG UI-kit сопровождаются лицензиями.                    |

## Версии и аудит зависимостей

Next.js и соответствующий ESLint plugin обновлены с 16.4.3 до 16.4.5 в целевом проекте. Это patch
release с исправлениями advisories, обнаруженных при первой установке.
[Релиз Next.js 16.4.5](https://github.com/vercel/next.js/releases/tag/v16.4.5).

После миграции на Next.js 16.5.1 production audit проходит на уровне low. Полный CI проверяет
workspace на уровне high. Полный аудит на уровне low отдельно выявляет advisories в dev-цепочках
minimatch, css-what и KaTeX. В этих цепочках исправление затрагивает major-версии части
зависимостей. Консервативная политика свежести pnpm остаётся активной. Для выбранных пользователем
версий Playwright, jsdom и baseline-browser-mapping добавлены точные исключения на время выхода за
24-часовое окно. Граф зависимостей перепроверен штатной установкой pnpm. Лицензии основных
runtime-пакетов проверены по установленным манифестам. Next.js, React, next-intl, clsx, Sass, Nest,
Kysely и pg используют MIT.

В разделе переиспользования выше описан исторический снимок Foundation, не перечень текущих версий.
В RC Next.js, next-intl, Nest и Better Auth обновлены в Retail Tycoon, но TypeScript остаётся 6.0.3.
Полный аудит уровня low не выявил прежние dev advisories. Точные изменения, ограничения и
результаты: [RC-отчёт](../release/rc-hardening.md).

## Адаптация Auth (STAGE-02)

| Область              | Что использовано в Retail Tycoon                                                                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Better Auth          | Та же версия и встроенный адаптер Kysely для PostgreSQL. Перенесены схема базовых таблиц с UUID и конфигурация Argon2id. Миграция и разрешения независимы.                                                                            |
| Сессии               | Адаптированы серверное чтение без cookie cache, фиксированный срок и host-only cookie с `__Host-` для HTTPS. Nest отзывает текущую сессию с подтверждением записи в БД.                                                               |
| BFF и защита         | Адаптирован шаблон allowlist маршрутов, фильтрации заголовков, одинакового origin и безопасных DTO. Реализован отдельный локальный секрет BFF–Nest. Строгий Origin и обязательный JSON закрывают CSRF на узкой границе Retail Tycoon. |
| Регистрация и ошибки | Написаны правила для P0 без почтовой доставки, ограничения PostgreSQL по адресу и операции, сериализация конкурирующей регистрации и единый ответ ошибочного входа.                                                                   |
| Формы и локали       | Адаптирован шаблон ZIVQOR с React Hook Form, Zod, общими `Field`/`Input`, переключателем видимости пароля, inline-ошибками и RU/EN. Использованы примитивы, уже перенесённые в Foundation.                                            |
| Тесты                | Адаптированы сценарии владельца, отзыва и истечения. Добавлены HTTP и браузерные тесты на отдельной PostgreSQL Retail Tycoon.                                                                                                         |

Компоненты Staff, Owner, Identity Bootstrap, RBAC, административный доступ, MFA, почта, политики
безопасности ZIVQOR и история его базы находятся за пределами этой адаптации.
