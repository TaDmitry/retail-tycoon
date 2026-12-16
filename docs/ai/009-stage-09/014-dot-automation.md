# 014. Автоматизация закупок с Dot и шестью агентами

[STAGE-09](../../../PLAN.md#stage-09-автоматизация) · AUTO-001–003 ·
[PRODUCT §10.1](../../../PRODUCT.md#101-настраиваемое-правило-пополнения-p0) · Dot, GPT-6.3 Astra ·
`feature/stage-09-automation-dot` · 2026-12-16.

Запись выборочная. В ней есть исходное задание и выдержки из фактической переписки, а не полный
экспорт всех параллельных диалогов. Дословные фрагменты приведены на языке оригинала. Пояснения и
пересказы отделены от них. Внутренние служебные ссылки и локальные пути не публикуются.

## Запрос пользователя

[Исходное вложение для Dot](014-prompt.txt), 1 029 строк. Вместо локального пути и ссылки с именем
владельца стоят пометки `[фрагмент удалён]`. Сохранены условия эксперимента, техническое задание,
контрольные примеры, разрешения и границы публикации.

## Ответ инструмента

### Постановка задачи

Dot → оркестратор, дословные выдержки с изъятиями (имя и путь):

> Principal Engineer and orchestrator requested by [фрагмент удалён] for real six-agent experiment
> implementing Retail Tycoon STAGE-09 only. Windows attached parent checkout [фрагмент удалён],
> clean develop b5e6ea5257b6ad78cbe013a045aede31fb0c8299 (locally checked).
>
> Start by confirming actual local terminal/read and orchestration capabilities. DO NOT edit until
> all six launch gates confirmed by me.
>
> After gate opens you coordinate contracts, own Git/worktree isolation and integration, commits and
> Draft PR in scope, never merge; protect existing checkout, user commits/branches and all other
> projects.

Оркестратор → агенты, дословные выдержки из начальных поручений:

- 02, игровое ядро:

  > Propose concrete shared game-core model, replay, API contract and domain test strategy for
  > STAGE-09 only. Once gates open own packages/game-core (incl tests); coordinate types before
  > edits; no remote/commit/branch mutations, no shared DB/servers.

- 03, сервер:

  > Propose backend game API, PostgreSQL ledger projection/migration, validation, BFF integration &
  > contract for STAGE-09; coordinate with domain/frontend and me before edits.

- 04, интерфейс:

  > Propose and coordinate STAGE-09 frontend (GameWorkspace, forms, rule history, financial UI,
  > RU/EN, keyboard, FSD), web guest/server transport and BFF contracts with backend/domain.

- 05, проверки:

  > Prepare STAGE-09 acceptance matrix, deterministic fixtures plan. Once gates open own HTTP +
  > PostgreSQL tests, production E2E, dedicated performance & guest save measurements, concurrency
  > and rollback, historical compatibility coverage.

- 06, независимая проверка и документация:

  > Independent routine defensive code review, review invariants/ownership/transaction
  > boundaries/SQL/history/no secrets, docs and genuine AI history.
  >
  > Report findings to me for other workers to address then re-review. Do not author implementation.

### Согласование реализации

Агент 06 → оркестратор, дословная выдержка из предварительного разбора:

> Day SQL already expands per outlet; union automation effects once per day rather than repeating
> across day_parts, ordinal offsets must be zero for old days and identical to guest. Replay must
> start empty (including V2 opening), compare reconstructed rules, recompute outcome using
> historical price even for skips, and compare both compact checks and full result.

Оркестратор → агент 06, дословная выдержка из согласования перед реализацией:

> Contract: V6 Game.rules[], intent kind:'rule' upsert pair, ruleId=outletId:productId,
> enabled,threshold,quantity,maxUnitCents/maxBudgetCents nullable positive cents. Active ASCII
> productId within outlet ascending, gameId:day:ruleId. One advance, composite
> result.automation?:AutomationCheck[], reason
> purchased|threshold|price|budget|capacity|funds|reserve; successful buys order 1-based check
> index−41 (-40..-1), old orders untouched; immutable unit price/stock/effects, config replay; GET
> /api/v1/game/automation?version&scope&result&page audited page 25; 006 sufficient.

Агент 02 → агент 06, дословная выдержка из контракта ядра:

> Compact guest history uses dedicated configuration command tuples + per-advance input quotes and
> outputs; replay rebuilds checks and compares.

Агенты → оркестратор, дословные выдержки из ответов о проектировании и проверках:

- 02, выбор проекции:

  > Backend proposed an improvement which I support: switch to
  > localAutomation(game,commands,audit,filter) AutomationView {version,audit,count,entries}, filter
  > {scope:'all'|number,result:'all'|'purchased'|'skipped',page:number}, order successful checks
  > idx−41 (1-based idx ⇒ -40..-1) to avoid shifting existing effects.

- 03, совместимость схемы:

  > 006 already admits non-null outlet_id for config, advance null, kind text/JSONB unrestricted: no
  > 007 migration necessary.

- 04, поиск операции:

  > Found potential ambiguity in operation query: commandId:-1 substring matches commandId:-10, etc.

- 05, план измерений:

  > Last 300 median day, 11 restore + full replay runs after two warmups.

Агент 06 → оркестратор, дословная выдержка о переходе в финансовый журнал:

> Review caveat for linked finance search: current guest+SQL substring query matches full `uuid:-4`
> and `uuid:-40` together on 37+ checks. Ensure exact operation ID lookup or explicit
> selection/expansion when following links; verify the intended operation, not the first partial
> match.

## Пояснения редактора

Оркестратор разделил модули между пятью агентами в одной изолированной рабочей копии. Правки
продуктовых правил и
[архитектурные решения](../../foundation/ARCHITECTURE.md#автоматические-закупки-stage-09)
зафиксировали до начала реализации. Задачу ограничили фиксированной закупкой. Поставщики и прогноз
спроса остаются отдельными этапами. Приёмка владельцем, внешнее ревью и решение о слиянии не входят
в поручение.

Для перехода к закупке договорились искать полный идентификатор эффекта точно и раскрывать найденную
запись. Поиск по части UUID по-прежнему допустим. Миграция 006 уже поддерживает обе области команд,
поэтому создавать новую таблицу или менять права не потребовалось.

### Независимая проверка агента 06

Дословная выдержка из ответа агента 06 оркестратору:

> Independent in-memory Node 24.22.2 smoke passed: README guests 32/32 deterministic seeds (seed 1:
> 100 bread, sold 14, left 86, cash −8250 cents; edit budget→skip, disable, reload). Independently
> continued a V5 chain guest + server snapshot at day 17, preserved 482 older effects, correctly
> linked all signed ordinals −40…−1 across pages 25+15. Rejected 11 malformed/mismatched guest
> samples, flagged 5 damaged full-ledger result variants with verified prefix.

Пояснение: агент проверял ядро в памяти, без браузера и PostgreSQL. Перезагрузку имитировали чтением
гостевой записи из JSON. Для отдельной проверки связей в первый день сети все 40 правил заказывали
по одной единице. Это не сценарий измерений производительности.

Дополнительная сверка с ручным BUY-001 (пересказ): 24 seed по 31 дню в ларьке, 14 активных правил.
Из 10 416 проверок 890 завершились покупкой. После каждого из 744 дней, включая аренду на 30-й день,
совпали касса, склад, причины решений и накопленная чистая прибыль.

### Замечание P2 и повторная проверка

Агент 06 → оркестратор, дословная выдержка:

> Confirmed P2 in mismatch diagnostics: core/history.ts correction() stringifies whole arrays when
> lengths differ, and replay compares rebuilt.reports to saved.reports after a damaged check. In my
> 365-day/40-rule simulation with first automated day's quantity mismatched, localAutomation
> returned 0 entries but audit alone was 1,615,474 bytes, including a 1,597,873-character `reports`
> difference.

Агент 02 → агент 06, дословная выдержка:

> P2 bounded audit fix landed in history.ts. Please independently recheck now. correction() compares
> unequal lengths/key counts numerically; arrays, records and long scalar strings use bounded
> diagnostic summaries for type changes.

Повторная проверка агента 06 (пересказ): в той же партии на 365 дней после изменения количества в
первой проверке дня 17 размер JSON диагностики сократился с 1 615 474 до 17 672 байт. Сверка
по-прежнему показала `mismatch`, сохранила проверенную часть истории и скрыла финансовые итоги.
Вместо полных отчётов в ответе есть разница `reports.length`. Агент 02 добавил регрессию на 120
дней. Исправление не меняет формулы или сохранённые операции.

### Ответы по назначенным задачам

Дословные выдержки из итогов исполнителей, сгруппированы по роли. Проверки каждого исполнителя
относятся к его части задачи. Общие проверки оркестратора учитываются отдельно.

- Агент 02:

  > Реализованы V6 с чтением V1–V5, конфигурация правил, общая операция закупки, исполнение до
  > продаж, дневные отчёты, гостевые финансовые эффекты и постраничная история. Сверка
  > восстанавливает настройки и перепроверяет результаты по историческим ценам.

- Агент 03:

  > Аккаунтная история возвращает по 25 проверок через авторизованный GET, со сверкой версии и
  > журнала в одной read-only транзакции. SQL проецирует только успешные автозакупки, сохраняет
  > старые ID эффектов, точно ищет полные ID и учитывает покупки в оттоке, а не в расходах прибыли.

- Агент 04:

  > Agent 04: реализовал раздел «Автоматизация», редактор и переключение правил, историю с фильтрами
  > и пагинацией, переход к конкретной финансовой операции и детализацию дневных отчётов. Оба режима
  > используют game-core и общую логику проверки версии.

- Агент 05:

  > Agent 05 завершил QA для STAGE-09. PostgreSQL/HTTP прошли 9/9, новые production E2E 4/4 с первой
  > попытки. Проверены гонки команд, откат закупок, продаж и аренды, восстановление V5, сверка SQL и
  > истории, точные ссылки на движения, desktop и 300 px в обоих режимах.

### Проверки и ограничения

Сводка редактора: результаты агента 05 получены до исправления P2. Тест неподдерживаемой версии
раньше подставлял формат 6, который теперь поддерживается. Вместо него проверяется следующий за
текущим формат. Для проверки старых версий используются снимки без нового поля `rules`.

Отдельно агент 06 проверил чтение V1–V5 в ядре обоих режимов и первую автозакупку после перехода на
V6. Прежние отчёты и ID эффектов сохранились. Для V2 с входящим остатком сверка ожидаемо ограничена
(`limited`), для остальных проверенных сохранений результат `balanced`. В четырёх сценариях дня
оплаты аренды отдельно проверены отказы из-за нехватки денег и резерва, отсутствие фиктивных
списаний при банкротстве и покупка ровно на доступную сумму.

[Измерения V6](../../foundation/ARCHITECTURE.md#измерения-v6) отделены от выборочных проверок
агента 06. В реестре остаются открытыми TD-001, TD-002, TD-004 и TD-005. Итоги проверки ветки
фиксируются у [этапа в PLAN](../../../PLAN.md#stage-09-автоматизация). Итоговый ответ Dot владельцу
и полные журналы остальных диалогов в эту запись не входят.
