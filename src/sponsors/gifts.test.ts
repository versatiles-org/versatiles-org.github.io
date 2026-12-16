import { describe, expect, it } from 'vitest';
import { addMonths, type Gift, giftStatus, monthsBetween, ONE_TIME_PRICES } from './gifts.ts';
import { SPONSOR_TIERS } from './render.ts';

const d = (iso: string) => new Date(`${iso}T12:00:00Z`);
const gift = (dollars: number, iso: string): Gift => ({ dollars, date: d(iso) });

/** The tier price shown in each month from `start`, for `months` months. */
function timeline(gifts: Gift[], start: string, months: number): number[] {
	return Array.from(
		{ length: months },
		(_, i) => giftStatus(gifts, addMonths(d(start), i)).monthlyDollars,
	);
}

describe('addMonths / monthsBetween', () => {
	it('clamps to the last day of shorter months', () => {
		expect(addMonths(d('2026-01-31'), 1).toISOString().slice(0, 10)).toBe('2026-02-28');
		expect(addMonths(d('2028-01-31'), 1).toISOString().slice(0, 10)).toBe('2028-02-29');
		expect(addMonths(d('2026-11-15'), 3).toISOString().slice(0, 10)).toBe('2027-02-15');
	});

	it('counts whole months only', () => {
		expect(monthsBetween(d('2026-01-15'), d('2026-01-15'))).toBe(0);
		expect(monthsBetween(d('2026-01-15'), d('2026-02-14'))).toBe(0);
		expect(monthsBetween(d('2026-01-15'), d('2026-02-15'))).toBe(1);
		expect(monthsBetween(d('2026-01-31'), d('2026-02-28'))).toBe(1);
		expect(monthsBetween(d('2026-12-20'), d('2027-03-01'))).toBe(2);
		expect(monthsBetween(d('2026-03-01'), d('2026-01-01'))).toBe(0);
	});
});

describe('giftStatus', () => {
	it('uses the tier prices, without Partner', () => {
		const tierPrices = SPONSOR_TIERS.map((t) => t.minMonthlyDollars).filter((p) => p > 0);
		expect([...ONE_TIME_PRICES]).toEqual([100, 25, 5]);
		// Every price but the $5 entry is a tier threshold, and Partner is not one of them.
		expect(tierPrices).toContain(100);
		expect(tierPrices).toContain(25);
		expect(ONE_TIME_PRICES).not.toContain(500);
	});

	it('$5 gives 1 month as Supporter', () => {
		expect(timeline([gift(5, '2026-01-10')], '2026-01-10', 3)).toEqual([5, 0, 0]);
	});

	it('$60 gives 2 months as Backer, then 2 months as Supporter', () => {
		expect(timeline([gift(60, '2026-01-10')], '2026-01-10', 5)).toEqual([25, 25, 5, 5, 0]);
	});

	it('$1,500 gives 15 months as Sustainer', () => {
		const months = timeline([gift(1500, '2026-12-20')], '2026-12-20', 16);
		expect(months.slice(0, 15).every((m) => m === 100)).toBe(true);
		expect(months[15]).toBe(0);
		expect(giftStatus([gift(1500, '2026-12-20')], d('2026-12-20')).expiresAt).toEqual(
			d('2028-03-20'),
		);
	});

	it('$6,000 one-time gives Sustainer, never Partner', () => {
		const status = giftStatus([gift(6000, '2026-01-01')], d('2026-01-01'));
		expect(status.monthlyDollars).toBe(100);
		expect(status.expiresAt).toEqual(d('2031-01-01')); // 60 months
	});

	it('$150 gives 1 month as Sustainer, then 2 months as Backer', () => {
		expect(timeline([gift(150, '2026-01-10')], '2026-01-10', 4)).toEqual([100, 25, 25, 0]);
	});

	it('drops leftovers under $5, so a $1 gift buys nothing', () => {
		expect(giftStatus([gift(1, '2026-01-10')], d('2026-01-10'))).toEqual({
			monthlyDollars: 0,
			giftDollars: 0,
		});
		// $29: 1 month Backer, $4 left over is dropped.
		expect(timeline([gift(29, '2026-01-10')], '2026-01-10', 2)).toEqual([25, 0]);
	});

	it('switches tier on the monthly anniversary of the gift, not on the 1st', () => {
		const gifts = [gift(125, '2026-01-20')];
		expect(giftStatus(gifts, d('2026-02-19')).monthlyDollars).toBe(100);
		expect(giftStatus(gifts, d('2026-02-20')).monthlyDollars).toBe(25);
	});

	it('reports what was paid and when the listing ends', () => {
		expect(giftStatus([gift(60, '2026-01-10')], d('2026-02-15'))).toEqual({
			monthlyDollars: 25,
			giftDollars: 60,
			expiresAt: d('2026-05-10'),
		});
	});

	it('ignores gifts dated in the future and non-positive amounts', () => {
		expect(
			giftStatus([gift(100, '2026-06-01'), gift(-5, '2026-01-01')], d('2026-01-15')),
		).toEqual({ monthlyDollars: 0, giftDollars: 0 });
	});

	it('adds a second gift to the balance and restarts the count on its date', () => {
		// $100 on Jan 1, then $100 on Jan 15: the month in progress goes back into
		// the balance, so $200 counts from Jan 15, two months as Sustainer.
		const gifts = [gift(100, '2026-01-01'), gift(100, '2026-01-15')];
		const status = giftStatus(gifts, d('2026-01-20'));
		expect(status).toEqual({ monthlyDollars: 100, giftDollars: 200, expiresAt: d('2026-03-15') });
	});

	it('shows a later, larger gift at once', () => {
		// $5 Supporter in January, $100 on Jan 25: Sustainer from Jan 25.
		const gifts = [gift(5, '2026-01-10'), gift(100, '2026-01-25')];
		expect(giftStatus(gifts, d('2026-01-24')).monthlyDollars).toBe(5);
		expect(giftStatus(gifts, d('2026-01-25')).monthlyDollars).toBe(100);
	});

	it('keeps paying for passed months before adding a gift', () => {
		// $60 on Jan 10 pays Jan and Feb as Backer ($50), leaving $10. A $100 gift
		// on Mar 20 adds to the $10: Sustainer, then 2 months Supporter.
		const gifts = [gift(60, '2026-01-10'), gift(100, '2026-03-20')];
		expect(giftStatus(gifts, d('2026-03-25'))).toEqual({
			monthlyDollars: 100,
			giftDollars: 160,
			expiresAt: d('2026-06-20'),
		});
	});

	it('starts a fresh listing when the earlier gifts had run out', () => {
		// $25 in January is used up by February. A $25 gift in June is a new
		// listing: only that gift counts as paid.
		const gifts = [gift(25, '2026-01-10'), gift(25, '2026-06-10')];
		expect(giftStatus(gifts, d('2026-03-01')).monthlyDollars).toBe(0);
		expect(giftStatus(gifts, d('2026-06-15'))).toEqual({
			monthlyDollars: 25,
			giftDollars: 25,
			expiresAt: d('2026-07-10'),
		});
	});

	it('handles gifts in any order', () => {
		const a = giftStatus([gift(100, '2026-01-15'), gift(100, '2026-01-01')], d('2026-01-20'));
		const b = giftStatus([gift(100, '2026-01-01'), gift(100, '2026-01-15')], d('2026-01-20'));
		expect(a).toEqual(b);
	});
});
