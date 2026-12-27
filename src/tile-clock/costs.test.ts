import { describe, expect, it } from 'vitest';
import {
	estimateMonths,
	monthlyCost,
	offers,
	PRICES_CHECKED,
	PROVIDERS,
	type Provider,
	sumTiles,
	type TileStats,
	totalCost,
} from './costs.ts';

function provider(name: string): Provider {
	const found = PROVIDERS.find((p) => p.name === name);
	if (!found) throw new Error(`No provider ${name}`);
	return found;
}

const none = { osm: 0, satellite: 0, elevation: 0 };

describe('monthlyCost', () => {
	// 30 million osm, 3 million satellite and 1 million elevation tiles, by hand:
	const tiles = { osm: 30_000_000, satellite: 3_000_000, elevation: 1_000_000 };

	it.each([
		// 2,000,000 transactions, 5,000 free: 8,977.50; 200,000, 1,000 free: 895.50
		['Azure Maps', 9873],
		// 33 million: 540 + 1,920 + 1,800 + 23 million at 0.18 = 4,140
		['Google Maps', 8400],
		// osm: 450 + 400 + 26 million at 0.15 = 3,900; raster, 4 million: 312.50 + 400
		['Mapbox', 5462.5],
		// 30 a month, and 33.5 million at 0.15
		['MapTiler', 5055],
	])('prices a busy month at %s', (name, expected) => {
		expect(monthlyCost(provider(name), tiles)).toBeCloseTo(expected, 6);
	});

	it.each([
		['Azure Maps', 0],
		['Google Maps', 0],
		['Mapbox', 0],
		['MapTiler', 30],
	])('charges only the fee within the free tier at %s', (name, expected) => {
		expect(monthlyCost(provider(name), { ...none, osm: 50_000 })).toBe(expected);
	});

	it('leaves out what a provider does not offer', () => {
		const google = provider('Google Maps');
		expect(offers(google, 'elevation')).toBe(false);
		expect(offers(google, 'satellite')).toBe(true);
		expect(monthlyCost(google, { ...none, elevation: 1e9 })).toBe(0);
	});
});

describe('totalCost', () => {
	it('prices each month on its own, so every month has its free tier', () => {
		const month = { ...none, osm: 200_000 };
		const mapbox = provider('Mapbox');
		expect(totalCost(mapbox, { '2026-11': month, '2026-12': month })).toBe(0);
		expect(monthlyCost(mapbox, { ...none, osm: 400_000 })).toBeCloseTo(50, 6);
	});
});

describe('the price list', () => {
	it('has a date, sources and tiers in order', () => {
		expect(PRICES_CHECKED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		for (const { source, meters } of PROVIDERS) {
			expect(source).toMatch(/^https:/);
			for (const { tiers } of meters) {
				const limits = tiers.map(([limit]) => limit);
				expect(limits).toEqual([...limits].sort((a, b) => a - b));
				expect(limits.at(-1)).toBe(Infinity);
			}
		}
	});
});

describe('estimateMonths', () => {
	const stats: TileStats = {
		until: '2026-12-31T00:00:00Z',
		months: { '2026-12': { osm: 1000, satellite: 100, elevation: 10 } },
		last30Days: none,
		tilesPerSecond: {
			// One tile per second at 0:00, two at 1:00, and so on.
			osm: Array.from({ length: 24 }, (_, hour) => hour + 1),
			satellite: Array(24).fill(0.5),
			elevation: Array(24).fill(0),
		},
	};
	const at = (time: string) => estimateMonths(stats, Date.parse(time));

	it('starts with the counted tiles', () => {
		expect(at('2026-12-31T00:00:00Z')).toEqual(stats.months);
	});

	it('does not subtract anything if the clock of the visitor is slow', () => {
		expect(at('2026-12-30T00:00:00Z')).toEqual(stats.months);
	});

	it('adds the rate of each hour', () => {
		// 3600 s at 1, and 1800 s at 2
		expect(at('2026-12-31T01:30:00Z')['2026-12']).toEqual({
			osm: 1000 + 3600 + 3600,
			satellite: 100 + 2700,
			elevation: 10,
		});
	});

	it('starts a new month at midnight UTC', () => {
		const months = at('2027-01-01T00:00:10Z');
		expect(months['2027-01']).toEqual({ osm: 10, satellite: 5, elevation: 0 });
		expect(months['2026-12']?.osm).toBe(1000 + 3600 * 300);
	});

	it('leaves the counted numbers as they are', () => {
		at('2027-01-05T00:00:00Z');
		expect(sumTiles(stats.months['2026-12'] ?? none)).toBe(1110);
	});
});
