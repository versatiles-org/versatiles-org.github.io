/**
 * The rule for one-time gifts (versatiles-org.github.io#57): each month, a gift
 * pays for the highest tier it still covers.
 *
 *   amount ÷ $100 = months as Sustainer
 *   leftover ÷ $25 = months as Backer
 *   leftover ÷ $5  = months as Supporter
 *
 * Leftovers under $5 are dropped. Partner ($500) is never bought with one-time
 * gifts: it is for monthly sponsors only.
 *
 * Several gifts from one sponsor share one balance. A new gift restarts the count
 * on its own date, with whatever the earlier gifts have left, including the
 * month in progress. So a sponsor who gives again is shown at the new level at
 * once, rather than from the next monthly boundary of an earlier gift.
 *
 * Pure: no network, no SponsorKit, and "now" is a parameter.
 */

/** One one-time payment, in USD. */
export interface Gift {
	dollars: number;
	date: Date;
}

/** What a sponsor's one-time gifts are worth right now. */
export interface GiftStatus {
	/** The monthly tier the gifts pay for this month, or 0 if they are used up. */
	monthlyDollars: number;
	/**
	 * What the sponsor actually paid for the listing that is still running: the
	 * gifts since their balance last ran out. 0 when nothing is running.
	 */
	giftDollars: number;
	/** When the listing ends, if it is running. */
	expiresAt?: Date;
}

/**
 * The monthly prices a gift can pay, highest first. Partner is left out on
 * purpose; see the module comment.
 */
export const ONE_TIME_PRICES = [100, 25, 5] as const;

/** The highest price the balance still covers, or 0. */
function priceFor(balance: number): number {
	return ONE_TIME_PRICES.find((price) => balance >= price) ?? 0;
}

/** Pay for `months` months, highest affordable tier each month. */
function spend(balance: number, months: number): number {
	let left = balance;
	for (let i = 0; i < months; i++) {
		const price = priceFor(left);
		if (price === 0) break;
		left -= price;
	}
	return left;
}

/**
 * `date` plus `months` calendar months, in UTC. A day that does not exist in the
 * target month is clamped to its last day, so Jan 31 + 1 month is Feb 28 (or 29).
 */
export function addMonths(date: Date, months: number): Date {
	const year = date.getUTCFullYear();
	const month = date.getUTCMonth() + months;
	const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	const result = new Date(date);
	result.setUTCFullYear(year, month, Math.min(date.getUTCDate(), lastDay));
	return result;
}

/** Whole months from `from` to `to`: 0 within the first month, 1 within the second, and so on. */
export function monthsBetween(from: Date, to: Date): number {
	let months =
		(to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
	if (addMonths(from, months) > to) months--;
	return Math.max(months, 0);
}

/**
 * Work out what a sponsor's one-time gifts pay for at `now`.
 *
 * Gifts dated after `now` are ignored, as are non-positive amounts.
 */
export function giftStatus(gifts: Gift[], now: Date): GiftStatus {
	const sorted = gifts
		.filter((g) => g.dollars > 0 && g.date <= now)
		.sort((a, b) => a.date.getTime() - b.date.getTime());

	let start: Date | undefined;
	let balance = 0;
	let paid = 0;

	for (const gift of sorted) {
		if (start) {
			// Pay for the months that have fully passed. The month in progress goes
			// back into the balance: the new gift restarts the count today.
			balance = spend(balance, monthsBetween(start, gift.date));
			if (priceFor(balance) === 0) {
				// The earlier gifts ran out before this one: a fresh listing.
				balance = 0;
				paid = 0;
			}
		}
		start = gift.date;
		balance += gift.dollars;
		paid += gift.dollars;
	}

	if (!start) return { monthlyDollars: 0, giftDollars: 0 };

	const elapsed = monthsBetween(start, now);
	const left = spend(balance, elapsed);
	const monthlyDollars = priceFor(left);
	if (monthlyDollars === 0) return { monthlyDollars: 0, giftDollars: 0 };

	// Keep paying until the money runs out to find the month the listing ends.
	let months = elapsed;
	let rest = left;
	for (let price = priceFor(rest); price > 0; price = priceFor(rest)) {
		rest -= price;
		months++;
	}

	return { monthlyDollars, giftDollars: paid, expiresAt: addMonths(start, months) };
}
