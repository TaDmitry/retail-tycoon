import { catalogV1 as catalog, kioskCatalogV1 as kioskCatalog } from './catalog.ts';

// Profile 1 is the economy shipped with V1–V7. Never update it in place.
// A new set of parameters gets its own profile; every campaign keeps its original profile.
const initial = {
	campaignDays: 365,
	capitalCents: 1_000_000,
	personalCents: 0,
	day: 1,
} as const;
const profile1 = {
	start: initial,
	targetCapitalCents: 10_000_000,
	rentPeriod: 30,
	maxRetailCents: 100_000,
	catalog,
	outlets: {
		kiosk: { capacity: 500, traffic: 80, variation: 12, rent: 30_000, products: kioskCatalog },
		store: { capacity: 1500, traffic: 180, variation: 27, rent: 90_000, products: catalog },
	},
	development: {
		upgrade: { costCents: 300_000, profitCents: 100_000 },
		open: { costCents: 500_000, profitCents: 0 },
	},
	emaZeroCutoff: 0,
} as const;
export const legacyEconomyVersion = 1;
export const v8EconomyVersion = 2;
export const environmentEconomyVersion = 3;
export const marketEconomyVersion = 4;
export const currentEconomyVersion = marketEconomyVersion;
export type EconomyVersion =
	| typeof legacyEconomyVersion
	| typeof v8EconomyVersion
	| typeof environmentEconomyVersion
	| typeof marketEconomyVersion;
export const maxGameDay = 2_147_483_000;
export function isEconomyVersion(value: unknown): value is EconomyVersion {
	return (
		value === legacyEconomyVersion ||
		value === v8EconomyVersion ||
		value === environmentEconomyVersion ||
		value === marketEconomyVersion
	);
}
export function hasEnvironmentEconomy(version: EconomyVersion) {
	return version === environmentEconomyVersion || version === marketEconomyVersion;
}
const profile2 = { ...profile1, emaZeroCutoff: 2 } as const;
export function economy(version: EconomyVersion) {
	return version === legacyEconomyVersion ? profile1 : profile2;
}
export function gameEconomy(game: { economyVersion: EconomyVersion }) {
	return economy(game.economyVersion);
}
