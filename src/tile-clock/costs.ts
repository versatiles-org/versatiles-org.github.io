/**
 * What the tiles of tiles.versatiles.org would cost at commercial providers, and how many
 * there are by now. Pure functions: they run in the browser (see clock.ts) and in the tests.
 *
 * To add a provider or update a price, edit {@link PROVIDERS} and {@link PRICES_CHECKED}.
 */

export type TileType = 'osm' | 'satellite' | 'elevation';
export type Tiles = Record<TileType, number>;

/** https://tiles.versatiles.org/tile-stats.json, written once a day by that server. */
export interface TileStats {
	/** The midnight (UTC) that all numbers end at. */
	until: string;
	/** Tiles per month, such as `2026-12`. The last month is usually incomplete. */
	months: Record<string, Tiles>;
	/** The 30 full days before `until`. */
	last30Days: Tiles;
	/** The average of the last 7 days, for each hour of the day (UTC). */
	tilesPerSecond: Record<TileType, number[]>;
}

/** Tiles that a provider adds up and bills together, by month. */
interface Meter {
	types: TileType[];
	/** How many tiles make one billed request. Default: 1. */
	tilesPerRequest?: number;
	/** `[up to this many requests a month, USD per 1,000]`, in ascending order. */
	tiers: [number, number][];
}

export interface Provider {
	name: string;
	/** Where the prices are published. */
	source: string;
	/** USD per month, whatever the traffic. */
	monthlyFee?: number;
	/** A tile type that no meter names isn't offered, and costs nothing here. */
	meters: Meter[];
}

/** The day all prices below were last checked. */
export const PRICES_CHECKED = '2026-12-27';

export const PROVIDERS: Provider[] = [
	{
		name: 'Azure Maps',
		// The page has no prices; https://prices.azure.com/api/retail/prices does.
		source: 'https://azure.microsoft.com/en-us/pricing/details/azure-maps/',
		meters: [
			{
				types: ['osm'],
				tilesPerRequest: 15,
				tiers: [
					[5_000, 0],
					[Infinity, 4.5],
				],
			},
			{
				types: ['satellite'],
				tilesPerRequest: 15,
				tiers: [
					[1_000, 0],
					[Infinity, 4.5],
				],
			},
		],
	},
	{
		name: 'Google Maps',
		source: 'https://developers.google.com/maps/billing-and-pricing/pricing',
		meters: [
			{
				types: ['osm', 'satellite'],
				tiers: [
					[100_000, 0],
					[1_000_000, 0.6],
					[5_000_000, 0.48],
					[10_000_000, 0.36],
					[50_000_000, 0.18],
					[Infinity, 0.045],
				],
			},
		],
	},
	{
		name: 'Mapbox',
		// Above 20 million requests the price is negotiated; the last public one is used.
		source: 'https://www.mapbox.com/pricing',
		meters: [
			{
				types: ['osm'],
				tiers: [
					[200_000, 0],
					[2_000_000, 0.25],
					[4_000_000, 0.2],
					[Infinity, 0.15],
				],
			},
			{
				types: ['satellite', 'elevation'],
				tiers: [
					[750_000, 0],
					[2_000_000, 0.25],
					[4_000_000, 0.2],
					[Infinity, 0.15],
				],
			},
		],
	},
	{
		name: 'MapTiler',
		// The Flex plan.
		source: 'https://www.maptiler.com/cloud/pricing/',
		monthlyFee: 30,
		meters: [
			{
				types: ['osm', 'satellite', 'elevation'],
				tiers: [
					[500_000, 0],
					[Infinity, 0.15],
				],
			},
		],
	},
];

const TILE_TYPES: TileType[] = ['osm', 'satellite', 'elevation'];
const HOUR = 3_600_000;

/** All tiles, whatever their type. */
export function sumTiles(tiles: Tiles): number {
	return TILE_TYPES.reduce((sum, type) => sum + tiles[type], 0);
}

/** What a provider would charge a single customer for one month, in USD. */
export function monthlyCost(provider: Provider, tiles: Tiles): number {
	let cost = provider.monthlyFee ?? 0;
	for (const { types, tilesPerRequest = 1, tiers } of provider.meters) {
		const requests = types.reduce((sum, type) => sum + tiles[type], 0) / tilesPerRequest;
		let from = 0;
		for (const [to, pricePerThousand] of tiers) {
			if (requests <= from) break;
			cost += ((Math.min(requests, to) - from) * pricePerThousand) / 1000;
			from = to;
		}
	}
	return cost;
}

/** What a provider would have charged for all months, in USD. */
export function totalCost(provider: Provider, months: Record<string, Tiles>): number {
	return Object.values(months).reduce((sum, tiles) => sum + monthlyCost(provider, tiles), 0);
}

/** Whether a provider offers tiles of a type. */
export function offers(provider: Provider, type: TileType): boolean {
	return provider.meters.some((meter) => meter.types.includes(type));
}

/**
 * The tiles per month up to `now`: the counted ones, plus the usual number for each hour
 * that has passed since.
 *
 * @param now - Milliseconds since 1970, as from `Date.now()`
 */
export function estimateMonths(stats: TileStats, now: number): Record<string, Tiles> {
	const months = { ...stats.months };
	let time = Date.parse(stats.until);
	while (time < now) {
		const hourEnd = Math.min(now, (Math.floor(time / HOUR) + 1) * HOUR);
		const seconds = (hourEnd - time) / 1000;
		const date = new Date(time);
		const hour = date.getUTCHours();
		const month = date.toISOString().slice(0, 7);
		const tiles = { ...(months[month] ?? { osm: 0, satellite: 0, elevation: 0 }) };
		for (const type of TILE_TYPES)
			tiles[type] += (stats.tilesPerSecond[type][hour] ?? 0) * seconds;
		months[month] = tiles;
		time = hourEnd;
	}
	return months;
}
