import { describe, expect, it } from 'vitest';
import {
	combineSponsors,
	type GitHubActivity,
	type GitHubSponsorship,
	githubGifts,
	githubSponsors,
	type OpenCollectiveTransaction,
	openCollectiveSponsors,
	type PlatformSponsor,
} from './sources.ts';

/**
 * Records shaped like the real responses (GitHub's `sponsorsActivities` and
 * SponsorKit's GitHub sponsorships, Open Collective's `transactions`), with
 * made-up sponsors and amounts.
 */
const activity = (
	login: string,
	timestamp: string,
	dollars: number,
	isOneTime: boolean,
	action = 'NEW_SPONSORSHIP',
): GitHubActivity => ({
	action,
	timestamp,
	sponsor: { login },
	sponsorsTier: { monthlyPriceInDollars: dollars, isOneTime },
});

const ghSponsorship = (
	login: string,
	monthlyDollars: number,
	isOneTime = false,
	extra: Partial<GitHubSponsorship> = {},
): GitHubSponsorship => ({
	sponsor: {
		type: 'User',
		login,
		name: login,
		avatarUrl: `https://avatars.test/${login}`,
		linkUrl: `https://github.com/${login}`,
	},
	monthlyDollars,
	isOneTime,
	privacyLevel: 'PUBLIC',
	createdAt: '2026-01-01T00:00:00Z',
	...extra,
});

const ocTx = (
	slug: string,
	createdAt: string,
	dollars: number,
	frequency: 'ONETIME' | 'MONTHLY' | 'YEARLY',
	extra: {
		status?: string;
		orderId?: string;
		isRefunded?: boolean;
		currency?: string;
		socialLinks?: { type: string; url: string }[];
		isIncognito?: boolean;
	} = {},
): OpenCollectiveTransaction => ({
	createdAt,
	isRefunded: extra.isRefunded ?? false,
	amount: { value: dollars, currency: extra.currency ?? 'USD' },
	order: {
		id: extra.orderId ?? `${slug}-${frequency}-${createdAt}`,
		frequency,
		status: extra.status ?? (frequency === 'ONETIME' ? 'PAID' : 'ACTIVE'),
		amount: { value: dollars, currency: extra.currency ?? 'USD' },
	},
	fromAccount: {
		id: `id-${slug}`,
		slug,
		name: slug.toUpperCase(),
		type: 'ORGANIZATION',
		imageUrl: `https://images.test/${slug}`,
		isIncognito: extra.isIncognito ?? false,
		socialLinks: extra.socialLinks ?? [],
	},
});

const NOW = new Date('2026-12-16T12:00:00Z');

/** The one element of a list, failing the test if there is not exactly one. */
function only<T>(list: T[]): T {
	expect(list).toHaveLength(1);
	return list[0] as T;
}

describe('githubGifts', () => {
	it('collects one-time gifts by sponsor, ignoring monthly sponsorships', () => {
		const { gifts, warnings } = githubGifts([
			activity('alice', '2026-11-02T10:00:00Z', 101, true),
			activity('alice', '2026-12-05T10:00:00Z', 200, false),
			activity('bob', '2026-07-20T10:00:00Z', 25, true),
			activity('bob', '2026-09-01T10:00:00Z', 50, true),
			{
				action: 'PENDING_CHANGE',
				timestamp: '2026-09-21T00:00:00Z',
				sponsor: { login: 'bob' },
				sponsorsTier: null,
			},
		]);
		expect(warnings).toEqual([]);
		expect(gifts.get('alice')).toEqual([
			{ dollars: 101, date: new Date('2026-11-02T10:00:00Z') },
		]);
		expect(gifts.get('bob')?.map((g) => g.dollars)).toEqual([25, 50]);
	});

	it('fails when GitHub hides events instead of dropping gifts silently', () => {
		expect(() =>
			githubGifts([activity('alice', '2026-11-02T10:00:00Z', 101, true), null]),
		).toThrow(/read:user/);
	});

	it('removes a refunded gift and warns, because refunds are untested', () => {
		const { gifts, warnings } = githubGifts([
			activity('bob', '2026-07-20T10:00:00Z', 25, true),
			activity('bob', '2026-09-01T10:00:00Z', 50, true),
			activity('bob', '2026-09-03T10:00:00Z', 50, true, 'REFUND'),
		]);
		expect(gifts.get('bob')?.map((g) => g.dollars)).toEqual([25]);
		expect(warnings).toHaveLength(1);
	});
});

describe('githubSponsors', () => {
	it('takes pledges from active monthly sponsorships only', () => {
		const { sponsors } = githubSponsors(
			[
				ghSponsorship('monthly', 25),
				ghSponsorship('ended', -1), // inactive, as SponsorKit reports it without proration
				ghSponsorship('gifter', 50, true), // a one-time gift, still marked active
			],
			new Map(),
		);
		expect(sponsors.map((s) => [s.profile.login, s.pledgeDollars])).toEqual([
			['monthly', 25],
			['ended', 0],
			['gifter', 0],
		]);
	});

	it('attaches gifts by login and reports gifts without a profile', () => {
		const gifts = new Map([
			['gifter', [{ dollars: 50, date: new Date('2026-12-01T00:00:00Z') }]],
			['stranger', [{ dollars: 5, date: new Date('2026-12-01T00:00:00Z') }]],
		]);
		const { sponsors, warnings } = githubSponsors([ghSponsorship('gifter', -1, true)], gifts);
		expect(only(sponsors).gifts).toHaveLength(1);
		expect(warnings).toEqual([expect.stringContaining('stranger')]);
	});

	it('carries privacy through', () => {
		const { sponsors } = githubSponsors(
			[ghSponsorship('shy', 5, false, { privacyLevel: 'PRIVATE' })],
			new Map(),
		);
		expect(only(sponsors).isPrivate).toBe(true);
	});
});

describe('openCollectiveSponsors', () => {
	it('keeps every one-time gift of an account, not just the latest', () => {
		const s = only(
			openCollectiveSponsors([
				ocTx('acme', '2026-09-02T00:00:00Z', 20, 'ONETIME'),
				ocTx('acme', '2026-11-02T00:00:00Z', 30, 'ONETIME'),
			]),
		);
		expect(s.gifts.map((g) => g.dollars)).toEqual([20, 30]);
		expect(s.pledgeDollars).toBe(0);
		expect(s.createdAt).toBe('2026-09-02T00:00:00Z');
	});

	it('counts an active order once, however many payments it made', () => {
		const s = only(
			openCollectiveSponsors([
				ocTx('pege', '2026-10-26T00:00:00Z', 5, 'MONTHLY', { orderId: 'o1' }),
				ocTx('pege', '2026-11-26T00:00:00Z', 5, 'MONTHLY', { orderId: 'o1' }),
			]),
		);
		expect(s.pledgeDollars).toBe(5);
	});

	it('counts a yearly order as a twelfth per month', () => {
		const s = only(
			openCollectiveSponsors([ocTx('corp', '2026-12-01T00:00:00Z', 1500, 'YEARLY')]),
		);
		expect(s.pledgeDollars).toBe(125);
	});

	it('ignores cancelled orders, refunded payments and GitHub Sponsors payouts', () => {
		const sponsors = openCollectiveSponsors([
			ocTx('gone', '2026-10-11T00:00:00Z', 5, 'MONTHLY', { status: 'CANCELLED' }),
			ocTx('refunded', '2026-11-01T00:00:00Z', 100, 'ONETIME', { isRefunded: true }),
			ocTx('github-sponsors', '2026-11-01T00:00:00Z', 500, 'ONETIME'),
		]);
		expect(sponsors.map((s) => s.profile.login)).toEqual(['gone', 'refunded']);
		expect(sponsors.every((s) => s.pledgeDollars === 0 && s.gifts.length === 0)).toBe(true);
	});

	it('builds the profile from the latest transaction, with website and GitHub login', () => {
		const s = only(
			openCollectiveSponsors([
				ocTx('acme', '2026-11-02T00:00:00Z', 30, 'ONETIME', {
					socialLinks: [
						{ type: 'TWITTER', url: 'https://twitter.test/acme' },
						{ type: 'GITHUB', url: 'https://github.com/acme-gh' },
						{ type: 'WEBSITE', url: 'acme.test' },
					],
					isIncognito: true,
				}),
			]),
		);
		expect(s.profile).toEqual({
			type: 'Organization',
			login: 'acme',
			name: 'ACME',
			avatarUrl: 'https://images.test/acme',
			websiteUrl: 'https://acme.test',
			linkUrl: 'https://opencollective.com/acme',
			socialLogins: { opencollective: 'acme', github: 'acme-gh' },
		});
		expect(s.isPrivate).toBe(true);
	});

	it('refuses currencies other than USD', () => {
		expect(() =>
			openCollectiveSponsors([
				ocTx('eu', '2026-11-02T00:00:00Z', 30, 'ONETIME', { currency: 'EUR' }),
			]),
		).toThrow(/USD/);
	});
});

describe('combineSponsors', () => {
	const sponsor = (
		platform: PlatformSponsor['platform'],
		login: string,
		pledgeDollars: number,
		gifts: [number, string][] = [],
		extra: Partial<PlatformSponsor> = {},
	): PlatformSponsor => ({
		platform,
		profile: { type: 'User', login, name: login, avatarUrl: '' },
		pledgeDollars,
		gifts: gifts.map(([dollars, iso]) => ({ dollars, date: new Date(iso) })),
		isPrivate: false,
		createdAt: '2026-01-01T00:00:00Z',
		...extra,
	});

	it('shows a $1,500 one-time gift as Sustainer, with what was paid', () => {
		const s = only(
			combineSponsors([sponsor('github', 'anexia', 0, [[1500, '2026-12-16T09:00:00Z']])], NOW),
		);
		expect(s).toMatchObject({
			monthlyDollars: 100,
			isOneTime: true,
			expireAt: '2028-03-16T09:00:00.000Z',
			raw: { pledgeDollars: 0, giftDollars: 1500 },
		});
	});

	it('shows the higher of pledge and gift tier, keeping both amounts', () => {
		const s = only(
			combineSponsors([sponsor('github', 'mixed', 200, [[150, '2026-11-02T00:00:00Z']])], NOW),
		);
		// The $150 gift pays $25 in its second month; the $200 pledge is higher.
		expect(s).toMatchObject({
			monthlyDollars: 200,
			isOneTime: false,
			expireAt: undefined,
			raw: { pledgeDollars: 200, giftDollars: 150 },
		});
	});

	it('merges an Open Collective account into the GitHub account it links to', () => {
		const result = combineSponsors(
			[
				sponsor('github', 'Dual', 25),
				sponsor('opencollective', 'dual-oc', 5, [[100, '2026-12-10T00:00:00Z']], {
					profile: {
						type: 'User',
						login: 'dual-oc',
						name: 'Dual on OC',
						avatarUrl: '',
						socialLogins: { github: 'dual' },
					},
					isPrivate: true,
					createdAt: '2025-06-01T00:00:00Z',
				}),
			],
			NOW,
		);
		expect(result).toHaveLength(1);
		expect(result[0]).toMatchObject({
			sponsor: { login: 'Dual' }, // the GitHub profile wins
			monthlyDollars: 100, // the gift tier beats $25 + $5 in pledges
			isOneTime: true,
			privacyLevel: 'PRIVATE',
			createdAt: '2025-06-01T00:00:00Z',
			raw: { platforms: ['github', 'opencollective'], pledgeDollars: 30, giftDollars: 100 },
		});
	});

	it('keeps unlinked accounts apart', () => {
		const result = combineSponsors(
			[sponsor('github', 'same', 5), sponsor('opencollective', 'same', 5)],
			NOW,
		);
		expect(result).toHaveLength(2);
	});

	it('drops sponsors with nothing running', () => {
		expect(
			combineSponsors(
				[
					sponsor('github', 'ended', 0),
					sponsor('opencollective', 'used-up', 0, [[25, '2026-01-01T00:00:00Z']]),
					sponsor('opencollective', 'spam', 0, [[1, '2026-12-01T00:00:00Z']]),
				],
				NOW,
			),
		).toEqual([]);
	});
});
