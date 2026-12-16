import { HttpException } from '@nestjs/common';
import {
	addDifference,
	automationOrdinalBase,
	contributionFields,
	currentFinances,
	eventOrdinalBase,
	type FinanceFilter,
	type FinanceView,
	finishTotals,
	localFinance,
	operationRows,
	pageSize,
	searchTerms,
	sumOperations,
	supplyOrdinalBase,
} from '@retail-tycoon/game-core';
import { sql } from 'kysely';

import type { Database } from '../../platform/database/database.js';
import { DatabaseUnavailableError } from '../../platform/errors/transport-error.js';
import { readHistory } from './ledger.js';

export async function readFinance(
	db: Database,
	owner: string,
	expected: string,
	filter: FinanceFilter
): Promise<FinanceView> {
	try {
		return await db
			.transaction()
			.setIsolationLevel('repeatable read')
			.setAccessMode('read only')
			.execute(async (trx) => {
				const replay = await readHistory(trx, owner, expected);
				const { game } = replay;
				if (replay.audit.status === 'mismatch')
					return localFinance(game, replay.commands, replay.audit, filter);
				const source = sql`from retail_tycoon.ledger where owner_id = ${owner} and game_id = ${game.id}`;
				// The verified history and this SQL projection share the repeatable-read snapshot.
				// Do not expand delivery JSON for a run without any purchased delivery.
				const supplierLines = replay.commands.some(
					({ result }) =>
						result.kind === 'advance' &&
						result.deliveries?.some(({ reason }) => reason === 'purchased')
				)
					? sql`
	union all
	select revision, command_id, day, (delivery->>'outletId')::integer, delivery,
		idx + ${supplyOrdinalBase}::integer, null::text, delivery->>'contractId', delivery->>'supplierId'
	from ledger cross join lateral jsonb_array_elements(case when kind = 'advance' then result->'deliveries' end)
		with ordinality as deliveries(delivery, idx)
	where delivery->>'reason' = 'purchased'`
					: sql``;
				// Use ordinality over all occurrences before filtering to preserve history links.
				const eventLossLines = replay.commands.some(
					({ result }) =>
						result.kind === 'advance' &&
						result.events?.some(
							(event) => event.cashLossCents > 0 || (event.stockLoss?.quantity ?? 0) > 0
						)
				)
					? sql`
	union all
	select revision, command_id, day, (entry->>'outletId')::integer,
		null::text, null::text, null::text, null::text, null::text, entry->>'kind',
		'event-loss', idx + ${eventOrdinalBase}::integer, entry #>> '{stockLoss,productId}',
		lost_units, null::numeric, null::numeric, -lost_units, -lost_value, null::numeric, null::numeric,
		0, 0, cash_loss + coalesce(lost_value, 0), 0, cash_loss, 0, 0, 0, 0, 0
	from ledger cross join lateral jsonb_array_elements(case when kind = 'advance' then result->'events' end)
		with ordinality as occurrences(entry, idx)
	cross join lateral (
		select (entry->>'cashLossCents')::numeric as cash_loss,
			(entry #>> '{stockLoss,quantity}')::integer as lost_units,
			(entry #>> '{stockLoss,costCents}')::numeric as lost_value
	) loss
	where cash_loss > 0 or lost_units > 0`
					: sql``;
				const { term, products, types, exactId } = searchTerms(filter.query);
				const scope =
					filter.scope === 'all'
						? sql`true`
						: filter.scope === 'business'
							? sql`outlet_id is null`
							: sql`outlet_id = ${filter.scope}`;
				const type = filter.type === 'all' ? sql`true` : sql`type = ${filter.type}`;
				const search = exactId
					? sql`id = ${term}`
					: term
						? sql`(strpos(id, ${term}) > 0 or type = any(${types}::text[])
					or product_id = any(${products}::text[]))`
						: sql`true`;
				const order =
					filter.order === 'oldest'
						? sql`revision asc, ordinal asc`
						: sql`revision desc, ordinal desc`;
				const {
					rows: [result],
				} = await sql<
					Pick<FinanceView, 'count' | 'operations'> & {
						total: Parameters<typeof finishTotals>[0];
						period: Parameters<typeof finishTotals>[0];
						filtered: Parameters<typeof finishTotals>[0];
					}
				>`
with ledger as materialized (select revision, command_id, day, outlet_id, kind, intent, result ${source}),
day_parts as (
	select l.revision, l.command_id, l.day, l.kind, l.intent,
		coalesce((part #>> '{report,outletId}')::integer, l.outlet_id, 1) as outlet_id,
		part as result, idx,
		coalesce(sum(jsonb_array_length(part->'lines')) over (
			partition by revision order by idx rows between unbounded preceding and 1 preceding
		), 0) as line_offset,
		sum(jsonb_array_length(part->'lines')) over (partition by revision) as line_count
	from ledger l cross join lateral jsonb_array_elements(
		case when l.kind = 'advance' then coalesce(l.result->'outlets', jsonb_build_array(l.result))
		else '[]'::jsonb end
	) with ordinality as parts(part, idx)
), purchase_lines as (
	select revision, command_id, day, outlet_id, line, idx as ordinal,
		null::text as rule_id, null::text as contract_id, null::text as supplier_id
	from ledger cross join lateral jsonb_array_elements(case when kind = 'buy' then intent->'lines' end)
		with ordinality as lines(line, idx)
	union all
	-- Checks belong to the whole day, not to each day_part. Skips reserve their positions.
	select revision, command_id, day, (entry->>'outletId')::integer, entry,
		idx + ${automationOrdinalBase}::integer, entry->>'ruleId', null::text, null::text
	from ledger cross join lateral jsonb_array_elements(case when kind = 'advance' then result->'automation' end)
		with ordinality as checks(entry, idx)
	where entry->>'reason' = 'purchased'${supplierLines}
), inputs as (
	select revision, command_id, day, kind, intent, outlet_id, result, idx, line_offset, line_count
	from day_parts
	union all
	select revision, command_id, day, kind, intent, outlet_id, result, 0, 0, 0
	from ledger where kind in ('price', 'withdraw', 'upgrade', 'open', 'advertise')
), effects as (
	select revision, command_id, day, outlet_id, rule_id, contract_id, supplier_id,
		null::text as campaign_id, null::text as offer_id, null::text as event_kind, 'buy'::text as type, ordinal,
		line->>'productId' as product_id, (line->>'quantity')::integer as quantity,
		(line->>'unitCents')::numeric as unit_cents, null::numeric as previous_cents,
		(line->>'quantity')::integer as inventory_quantity,
		(line->>'quantity')::numeric * (line->>'unitCents')::numeric as inventory_cents,
		null::numeric as required_cents, null::numeric as balance_cents,
		0::numeric as revenue, 0::numeric as "costOfGoods", 0::numeric as operating,
		0::numeric as inflow, (line->>'quantity')::numeric * (line->>'unitCents')::numeric as outflow,
		(line->>'quantity')::numeric * (line->>'unitCents')::numeric as purchased,
		0::numeric as rent, 0::numeric as withdrawn, 0::numeric as purchases, 0::numeric as expansion
	from purchase_lines
	union all
	select l.revision, l.command_id, l.day, l.outlet_id, null::text, null::text, null::text,
		case when kind = 'advertise' then result #>> '{campaign,campaignId}' end,
		case when kind = 'advertise' then result #>> '{campaign,offerId}' end, null::text, item.*,
		case when kind in ('upgrade','open') then (result->>'amountCents')::numeric else 0 end
	from inputs l cross join lateral (
		select 'sale', l.line_offset + idx, line->>0, (line->>2)::integer, (line->>3)::numeric, null::numeric,
			-(line->>2)::integer, -(line->>4)::numeric, null::numeric, null::numeric,
			(line->>2)::numeric * (line->>3)::numeric, (line->>4)::numeric, 0,
			(line->>2)::numeric * (line->>3)::numeric, 0, 0, 0, 0, 0
		from jsonb_array_elements(case when kind = 'advance' then result->'lines' else '[]'::jsonb end)
			with ordinality as lines(line, idx)
		where (line->>2)::integer > 0
		union all
		select 'price', 1, intent->>'productId', null, (intent->>'retailCents')::numeric,
			(result->>'previousCents')::numeric, null, null, null, null, 0, 0, 0, 0, 0, 0, 0, 0, 0
		where kind = 'price'
		union all
		select 'withdraw', 1, null, null, null, null, null, null, null, null, 0, 0, 0, 0,
			(result->>'amountCents')::numeric, 0, 0, (result->>'amountCents')::numeric, 0
		where kind = 'withdraw'
		union all
		select case when kind = 'advertise' then 'marketing' else kind end,
			1, null, null, null, null, null, null, null, null, 0, 0,
			case when kind = 'advertise' then ${advertiseCost} else 0 end, 0,
			case when kind = 'advertise' then ${advertiseCost} else (result->>'amountCents')::numeric end,
			0, 0, 0, 0
		where kind in ('upgrade', 'open', 'advertise')
		union all
		select case when result #>> '{report,rent,status}' = 'paid' then 'rent' else 'unpaid' end,
			l.line_count + (l.idx - 1) * 2 + 1, null, null, null, null, null, null,
			(result #>> '{report,rent,amountCents}')::numeric, (result #>> '{report,rent,balanceCents}')::numeric,
			0, 0, ${paidRent}, 0, ${paidRent}, 0, ${paidRent}, 0, 0
		where kind = 'advance' and result->'report' ? 'rent'
		union all
		select 'advance', l.line_count + (l.idx - 1) * 2 + 2, null, null, null, null, null, null,
			null, null, 0, 0, 0, 0, 0, 0, 0, 0, (result #>> '{report,purchases}')::numeric
		where kind = 'advance'
	) item${eventLossLines}
), journal as (
	select *, command_id::text || ':' || ordinal::text as id from effects
), period as (
	select * from journal where day between ${filter.from} and ${filter.to} and ${scope}
), filtered as (
	select * from period where ${type} and ${search}
), page as (
	select revision, ordinal, jsonb_strip_nulls(jsonb_build_object(
		'id', id, 'commandId', command_id, 'day', day, 'revision', revision, 'order', ordinal,
		'source', case when type = 'marketing' then 'marketing' when type = 'event-loss' then 'event'
			when contract_id is not null then 'contract' when rule_id is not null then 'automation' end,
		'ruleId', rule_id, 'contractId', contract_id, 'supplierId', supplier_id,
		'campaignId', campaign_id, 'offerId', offer_id, 'eventKind', event_kind,
		'type', type, 'productId', product_id, 'quantity', quantity, 'unitCents', unit_cents,
		'previousCents', previous_cents, 'inventoryQuantity', inventory_quantity, 'inventoryCents', inventory_cents,
		'requiredCents', required_cents, 'balanceCents', balance_cents,
		'revenue', revenue, 'costOfGoods', "costOfGoods", 'operating', operating, 'expansion', expansion, 'inflow', inflow,
		'outflow', outflow, 'purchased', purchased, 'rent', rent, 'withdrawn', withdrawn, 'purchases', purchases
	)) || jsonb_build_object('outletId', outlet_id) as operation
	from filtered order by ${order} limit ${pageSize} offset ${(filter.page - 1) * pageSize}
)
select (select ${aggregate} from journal) as total,
	(select ${aggregate} from period) as period,
	(select ${aggregate} from filtered) as filtered,
	(select count(*)::integer from filtered) as count,
	(select coalesce(jsonb_agg(operation order by ${order}), '[]'::jsonb) from page) as operations
				`.execute(trx);
				if (!result) throw new Error('Missing finance result');
				const recomputed = sumOperations(replay.commands.flatMap(operationRows));
				for (const field of contributionFields) {
					addDifference(replay.audit, field, recomputed[field], result.total[field]);
				}
				if (replay.audit.differences.length)
					return localFinance(game, replay.commands, replay.audit, filter);
				return {
					version: expected,
					current: currentFinances(game),
					audit: replay.audit,
					total: finishTotals(result.total),
					period: finishTotals(result.period),
					filtered: finishTotals(result.filtered),
					count: result.count,
					operations: result.operations,
				};
			});
	} catch (cause) {
		if (cause instanceof HttpException) throw cause;
		throw new DatabaseUnavailableError('Cannot read finances', { cause });
	}
}
const advertiseCost = sql`(result #>> '{campaign,costCents}')::numeric`;
// Report operating costs also include event losses. A rent row contains only real rent paid.
const paidRent = sql`case when result #>> '{report,rent,status}' = 'paid'
	then (result #>> '{report,rent,amountCents}')::numeric else 0 end`;
const aggregate = sql`jsonb_build_object(${sql.join(
	contributionFields.map((field) => sql`${field}::text, coalesce(sum(${sql.ref(field)}), 0)::text`)
)})`;
