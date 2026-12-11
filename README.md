# От ларька до торговой сети

Пошаговый симулятор розничного бизнеса для тестового задания CashFactories, кейс № 5. Текущий этап –
foundation. Доступны стартовый экран RU/EN, Nest API с проверками состояния и локальный PostgreSQL с
миграциями. Симулятор, сохранения и авторизация запланированы.

## Запуск

Нужны Node.js 24.22.2, pnpm 12.16.1 и Docker с Compose для PostgreSQL. Из корня:

```sh
pnpm install --frozen-lockfile
```

Скопируйте `infra/.env.example` в `infra/.env.local` и `apps/api/.env.example` в
`apps/api/.env.local`. В PowerShell подойдут команды:

```powershell
Copy-Item infra/.env.example infra/.env.local
Copy-Item apps/api/.env.example apps/api/.env.local
```

При первом запуске выполните:

```sh
pnpm infra:up
pnpm db:migrate
```

Запустите `pnpm dev:api` и `pnpm dev:web` в отдельных терминалах. Web слушает
`http://127.0.0.1:3100`, API – `http://127.0.0.1:4100`. Пути API `/health/live` и `/health/ready`
показывают соответственно доступность процесса и PostgreSQL. При недоступной БД readiness возвращает
HTTP 503. Compose публикует PostgreSQL на `127.0.0.1:55432`. Если один из портов занят, освободите
его перед запуском. `pnpm infra:down` останавливает Compose и сохраняет локальный volume.

Значения в примерах подходят только для отдельного локального экземпляра. Настройки API и мигратора
проверяют имя БД, роль, адрес и порт. При смене локальных паролей согласуйте переменные в обоих
файлах. PostgreSQL инициализирует роли и пароли при создании пустого volume.

## Проверки

| Команда                                                             | Что проверяет                                                                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm verify`                                                       | Prettier, TypeScript, ESLint и границы импортов, Stylelint, ссылки и известные форматы секретов, unit и HTTP smoke, production build. |
| `pnpm test:db`                                                      | Историю и повтор миграций, права runtime-роли, readiness с PostgreSQL. Требует `pnpm infra:up`.                                       |
| `pnpm --filter @retail-tycoon/web exec playwright install chromium` | Установка браузера для E2E.                                                                                                           |
| `pnpm test:e2e`                                                     | Production web на свободном порту 3100. Локали, клавиатура и 320 px. Сначала `pnpm build`.                                            |
| `pnpm audit --audit-level low`                                      | Проверка дерева зависимостей по advisory базы реестра.                                                                                |

## Структура

- `apps/web` – Next App Router, FSD, локализация и базовые UI-примитивы.
- `apps/api` – Nest, health endpoints, локальная конфигурация и PostgreSQL.
- `infra` – изолированное локальное окружение.
- [PRODUCT.md](PRODUCT.md) – исходная продуктовая спецификация.
- [Архитектура](docs/foundation/ARCHITECTURE.md) и [аудит](docs/foundation/REUSE-AUDIT.md).
- [Правила для агентов](AGENTS.md) и [история AI](docs/ai/README.md).

Следующий этап – согласование игровой экономики и архитектуры перед вертикальным срезом.
