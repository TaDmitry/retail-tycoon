# Архитектурные соглашения foundation

## Web

Next App Router в `apps/web/src/app/[locale]` владеет маршрутами, layout и metadata. Общие
компоненты и tokens лежат в `src/shared/ui` и `src/shared/styles`. Импорт по `@/` указывает на
`apps/web/src`. Слои FSD идут от `app` к `widgets`, `features`, `entities` и `shared`. Межсрезовые
импорты идут через public API. ESLint проверяет направление импортов и public API.

`next-intl` связывает proxy, locale segment, request config, типизированные RU/EN сообщения и
locale-aware links. `en` – fallback. Оба языка имеют URL, `html lang` и локализованные metadata.
Тема использует системные шрифты и нейтральные токены. Production PostCSS переводит типографические
значения px в rem. SVG UI-kit загружаются локально через Turbopack и SVGR. См.
[правила UI-kit](../../apps/web/src/shared/ui/README.md).

## API и PostgreSQL

`apps/api` – модульный монолит. `platform` владеет конфигурацией, состоянием зависимостей, логами,
HTTP-ошибками и пулом БД. При появлении домена Nest modules будут связывать transport, application,
domain и infrastructure. Application и domain остаются без зависимостей от Nest, PostgreSQL и web.
Бизнес-маршруты зарезервированы под `/api/v1`.

`/health/live` проверяет процесс, `/health/ready` выполняет bounded query к PostgreSQL. Readiness
проверяет доступность соединения. Применение миграций – отдельная команда. Ошибки HTTP используют
`{code, message, requestId}`. В логах есть проверенный UUID и шаблон маршрута. Входные тела
ограничены 64 KiB. CORS закрыт, trust proxy отключён. Контракты валидации payload появятся вместе с
первыми бизнес-маршрутами.

`retail-tycoon-dev` владеет отдельным PostgreSQL, volume и loopback-портом 55432. Роль
`retail_migrator` обслуживает миграции Kysely. Первая миграция создаёт инфраструктурную схему
`retail_tycoon` с `USAGE` для `retail_runtime`. Runtime не управляет схемой и историей миграций.
Локальные env-шаблоны и URL проверки ограничивают целевую БД и роль. Развёртывание за пределами
loopback потребует отдельной конфигурации и проверки.

## Auth на вертикальном срезе

Подготовлены server-side граница API, валидация конфигурации, локальная БД с разделением ролей и
контракт ошибок. Следующий перенос требует независимой auth-схемы и session lifecycle, выбора режима
email verification, локального почтового транспорта, same-origin BFF, защиты мутаций по Origin/CSRF,
HttpOnly cookies и регрессионных тестов изоляции. Применимость Better Auth и его адаптеров стоит
подтвердить вместе с вертикальным срезом. Auth-маршруты и auth schema появятся после определения
этого среза.

Перед реализацией игрового домена нужно согласовать порядок дня, точный денежный учёт, конкурентные
изменения, границы игровых модулей и контракты сохранения согласно PRODUCT.

Открытый вопрос по приоритету регистрации. §1 PRODUCT относит её к собственным идеям P1, а §4.1
описывает авторизацию в обязательном пути к игре и §18 включает её в вертикальный срез. При
согласовании среза нужно уточнить минимальный сценарий доступа для проверяющего.

## Границы проверок

Pre-commit проверяет подготовленные файлы через lint-staged, Markdown и контроль путей. Pre-push
запускает `verify:fast`. Он включает typecheck, FSD, ESLint, Stylelint, Markdown и unit/smoke-тесты.
У ESLint и Stylelint порог предупреждений равен нулю. Для асинхронного кода ESLint проверяет
потерянные Promise, некорректное применение async callbacks и обработку возвращаемых Promise внутри
try/catch. Тестовые пресеты проверяют ожидания и взаимодействие с DOM. CI добавляет
production-сборку, аудит зависимостей, Chromium и интеграцию с PostgreSQL.
