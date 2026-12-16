// Captured from clean V6 game-core (0b75efb), seed ending in 0001, fixed bread order on day 1.
// The test chooses its own UUIDs to avoid interfering with other isolated test sessions.
export function adaptationV6(gameId: string, ruleCommandId: string, dayCommandId: string) {
	const seed = '00000000-0000-4000-8000-000000000001';
	const settings = {
		productId: 'bread',
		threshold: 30,
		quantity: 10,
		maxUnitCents: 100,
		maxBudgetCents: 1000,
		enabled: true,
	};
	const rule = { ...settings, ruleId: '1:bread', outletId: 1 };
	const lines = [
		['bread', 14, 10, 125, 1000],
		['bun', 11, 0, 75, 0],
		['milk', 7, 0, 160, 0],
		['cheese', 5, 0, 400, 0],
		['sausage', 4, 0, 475, 0],
		['frankfurters', 3, 0, 340, 0],
		['rice', 6, 0, 200, 0],
		['pasta', 5, 0, 140, 0],
		['water', 9, 0, 65, 0],
		['juice', 7, 0, 150, 0],
		['chocolate', 7, 0, 120, 0],
		['cookies', 10, 0, 130, 0],
		['soap', 10, 0, 110, 0],
		['detergent', 4, 0, 420, 0],
	] as const;
	const report = {
		day: 1,
		visitors: 86,
		buyers: 10,
		purchases: 10,
		demand: 102,
		sold: 10,
		unmet: 92,
		revenueCents: 1250,
		costCents: 1000,
		grossCents: 250,
		cashCents: 250,
		endingUnits: 0,
		automation: {
			checked: 1,
			purchased: 1,
			skipped: 0,
			totalCents: 1000,
			items: [[1, 'bread', 10, 'purchased']],
		},
	};
	const state = {
		id: gameId,
		seed,
		format: 6,
		revision: 3,
		start: { campaignDays: 365, capitalCents: 1_000_000, personalCents: 0, day: 1 },
		day: 2,
		status: 'active',
		rules: [rule],
		stage: 'kiosk',
		businessCents: 1_000_250,
		personalCents: 0,
		outlets: [
			{
				id: 1,
				type: 'kiosk',
				tenure: 'rented',
				capacity: 500,
				openedDay: 1,
				stock: lines.map(([productId, , , retailCents]) => ({
					productId,
					quantity: 0,
					totalCostCents: 0,
					retailCents,
				})),
				rent: { amountCents: 30_000, period: 30, firstDay: 30, nextDay: 30 },
			},
		],
		expansionCents: 0,
		rentFromRevision: 1,
		opening: null,
	};
	const ledger = [
		{
			intent: {
				...settings,
				kind: 'rule',
				outletId: 1,
				gameId,
				revision: 1,
				commandId: ruleCommandId,
			},
			result: { kind: 'rule', rule },
			revision: 2,
		},
		{
			intent: {
				kind: 'advance',
				day: 1,
				outletId: null,
				gameId,
				revision: 2,
				commandId: dayCommandId,
			},
			result: {
				kind: 'advance',
				quotes: [100],
				automation: [
					{ ...rule, stockBefore: 0, unitCents: 100, totalCents: 1000, reason: 'purchased' },
				],
				report,
				lines,
			},
			revision: 3,
		},
	];
	return { state, ledger, report, operationId: dayCommandId + ':-40' };
}
