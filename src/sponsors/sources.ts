/**
 * Turns what GitHub and Open Collective report, plus the direct sponsors in
 * `./direct.ts`, into one clean entry per sponsor, which is all SponsorKit gets
 * to see (versatiles-org.github.io#57).
 *
 * Why not SponsorKit's own providers:
 *   - GitHub's `sponsorshipsAsMaintainer` keeps only a sponsor's latest
 *     sponsorship, so an earlier one-time gift is gone once they give again or
 *     start a monthly pledge. The activity log (`sponsorsActivities`) keeps every
 *     gift as its own event.
 *   - SponsorKit's Open Collective provider keeps only the latest transaction per
 *     account, so it loses earlier gifts too.
 *
 * Pure: the network calls live in `./provider.ts`, so all of this is unit-tested.
 */
import { type Gift, giftStatus } from './gifts.ts';

/** A sponsor's profile, shaped like SponsorKit's `Sponsor`. */
export interface SponsorProfile {
	type: 'User' | 'Organization';
	login: string;
	/** The name under the logo in the graphic. */
	name: string;
	/** A longer name for the list on /sponsors/, when the graphic shows a short one. */
	fullName?: string;
	avatarUrl: string;
	websiteUrl?: string;
	linkUrl?: string;
	socialLogins?: Record<string, string>;
}

/** One platform's view of one sponsor. `direct` is paid by invoice; see `./direct.ts`. */
export interface PlatformSponsor {
	platform: 'github' | 'opencollective' | 'direct';
	profile: SponsorProfile;
	/** Active recurring pledges, USD per month. */
	pledgeDollars: number;
	gifts: Gift[];
	isPrivate: boolean;
	/** ISO date of the sponsor's first contribution on this platform. */
	createdAt?: string;
}

/**
 * One sponsor across platforms, shaped like SponsorKit's `Sponsorship`.
 *
 * `monthlyDollars` is the tier the sponsor is shown at: the higher of their
 * monthly pledges and what their one-time gifts pay for this month. `raw` keeps
 * the money apart again for the income figures.
 */
export interface CombinedSponsorship {
	sponsor: SponsorProfile;
	monthlyDollars: number;
	/** True when the shown tier comes from one-time gifts rather than a pledge. */
	isOneTime: boolean;
	privacyLevel: 'PUBLIC' | 'PRIVATE';
	createdAt?: string;
	/** ISO date the gift listing ends, when the shown tier comes from gifts. */
	expireAt?: string;
	raw: {
		/**
		 * Where the sponsor gives. Kept here because SponsorKit overwrites
		 * `provider` with the name of our provider.
		 */
		platforms: PlatformSponsor['platform'][];
		/** Monthly pledges, USD per month. */
		pledgeDollars: number;
		/** One-time money behind the listing that is still running, USD. */
		giftDollars: number;
	};
}

// --- GitHub ---------------------------------------------------------------

/** The fields of a SponsorKit GitHub sponsorship this module reads. */
export interface GitHubSponsorship {
	sponsor: SponsorProfile;
	monthlyDollars: number;
	isOneTime?: boolean;
	privacyLevel?: string;
	createdAt?: string;
}

/** One node of GitHub's `sponsorsActivities`, as `./provider.ts` queries it. */
export interface GitHubActivity {
	action: string;
	timestamp: string;
	sponsor: { login: string } | null;
	sponsorsTier: { monthlyPriceInDollars: number; isOneTime: boolean } | null;
}

/**
 * Collect every one-time gift from GitHub's activity log, by sponsor login.
 *
 * GitHub returns `null` in place of events the token may not see (it needs
 * `read:user`), without any error. Dropping those silently would hide gifts, so
 * this throws instead and the deploy keeps the last good sponsor assets.
 *
 * Refunds: no refund has happened yet, so the shape of a `REFUND` event is
 * unknown. A refund removes the sponsor's latest earlier gift, of the same
 * amount if the event names one, and adds a warning so the case gets looked at.
 */
export function githubGifts(activities: (GitHubActivity | null)[]): {
	gifts: Map<string, Gift[]>;
	warnings: string[];
} {
	const hidden = activities.filter((a) => a === null).length;
	if (hidden > 0) {
		throw new Error(
			`GitHub hid ${hidden} sponsor activity events. The token needs the read:user scope.`,
		);
	}

	const gifts = new Map<string, Gift[]>();
	const warnings: string[] = [];
	const sorted = (activities as GitHubActivity[])
		.filter((a) => a.sponsor)
		.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

	for (const activity of sorted) {
		const login = (activity.sponsor as { login: string }).login;
		const tier = activity.sponsorsTier;
		if (activity.action === 'NEW_SPONSORSHIP' && tier?.isOneTime) {
			const list = gifts.get(login) ?? [];
			list.push({ dollars: tier.monthlyPriceInDollars, date: new Date(activity.timestamp) });
			gifts.set(login, list);
		} else if (activity.action === 'REFUND') {
			const list = gifts.get(login) ?? [];
			const index = list.findLastIndex((g) => !tier || g.dollars === tier.monthlyPriceInDollars);
			if (index >= 0) list.splice(index, 1);
			warnings.push(
				`GitHub refund for ${login} on ${activity.timestamp}: ${
					index >= 0 ? 'removed a gift' : 'no matching gift found'
				}. Check that refunds are handled right.`,
			);
		}
	}
	return { gifts, warnings };
}

/**
 * GitHub sponsors: profiles and monthly pledges from SponsorKit's sponsorships,
 * one-time gifts from the activity log.
 *
 * SponsorKit must be asked for past sponsorships too, without proration, so that
 * a sponsor whose one-time gift has expired still comes with a profile.
 */
export function githubSponsors(
	sponsorships: GitHubSponsorship[],
	gifts: Map<string, Gift[]>,
): { sponsors: PlatformSponsor[]; warnings: string[] } {
	const sponsors = sponsorships.map((s) => ({
		platform: 'github' as const,
		profile: s.sponsor,
		pledgeDollars: !s.isOneTime && s.monthlyDollars > 0 ? s.monthlyDollars : 0,
		gifts: gifts.get(s.sponsor.login) ?? [],
		isPrivate: s.privacyLevel === 'PRIVATE',
		createdAt: s.createdAt,
	}));
	const known = new Set(sponsorships.map((s) => s.sponsor.login));
	const warnings = [...gifts.keys()]
		.filter((login) => !known.has(login))
		.map((login) => `GitHub gift from ${login} has no sponsorship with a profile; skipped.`);
	return { sponsors, warnings };
}

// --- Open Collective -------------------------------------------------------

/** One contribution transaction, as `./provider.ts` queries it. */
export interface OpenCollectiveTransaction {
	createdAt: string;
	isRefunded: boolean;
	amount: { value: number; currency: string };
	order: {
		id: string;
		frequency: 'ONETIME' | 'MONTHLY' | 'YEARLY';
		status: string;
		amount: { value: number; currency: string };
	} | null;
	fromAccount: {
		id: string;
		slug: string;
		name: string | null;
		type: string;
		imageUrl: string | null;
		isIncognito: boolean;
		socialLinks: { type: string; url: string }[];
	};
}

/** Link types used as a sponsor's website, best first. */
const WEBSITE_LINK_TYPES = ['WEBSITE', 'GITHUB', 'GITLAB', 'LINKEDIN'];

function bestWebsite(links: { type: string; url: string }[]): string | undefined {
	for (const type of WEBSITE_LINK_TYPES) {
		const url = links.find((l) => l.type === type)?.url;
		if (url) return /^https?:\/\//i.test(url) ? url : `https://${url}`;
	}
	return undefined;
}

function githubLogin(links: { type: string; url: string }[]): string | undefined {
	for (const link of links) {
		if (link.type !== 'GITHUB') continue;
		const login = /github\.com\/([^/?#]+)/i.exec(link.url)?.[1];
		if (login) return login;
	}
	return undefined;
}

/**
 * Open Collective sponsors, from the collective's contribution transactions.
 *
 * A transaction of a one-time order is a gift. An active monthly or yearly
 * order is a pledge (a yearly one counts as a twelfth per month), however many
 * payments it has made. Refunded transactions count for nothing.
 *
 * Throws on any currency but USD: everything downstream assumes dollars.
 */
export function openCollectiveSponsors(
	transactions: OpenCollectiveTransaction[],
): PlatformSponsor[] {
	interface Account {
		latest: OpenCollectiveTransaction;
		first: string;
		gifts: Gift[];
		pledges: Map<string, number>;
	}
	const accounts = new Map<string, Account>();

	for (const tx of transactions) {
		// GitHub Sponsors payouts routed through Open Collective: already counted on GitHub.
		if (tx.fromAccount.slug === 'github-sponsors') continue;
		if (tx.amount.currency !== 'USD') {
			throw new Error(
				`Open Collective transaction in ${tx.amount.currency}; only USD is supported.`,
			);
		}

		const id = tx.fromAccount.id;
		const account: Account = accounts.get(id) ?? {
			latest: tx,
			first: tx.createdAt,
			gifts: [],
			pledges: new Map(),
		};
		accounts.set(id, account);
		if (tx.createdAt > account.latest.createdAt) account.latest = tx;
		if (tx.createdAt < account.first) account.first = tx.createdAt;
		if (tx.isRefunded) continue;

		const order = tx.order;
		if (!order || order.frequency === 'ONETIME') {
			account.gifts.push({ dollars: tx.amount.value, date: new Date(tx.createdAt) });
		} else if (order.status === 'ACTIVE') {
			const perMonth =
				order.frequency === 'YEARLY' ? order.amount.value / 12 : order.amount.value;
			account.pledges.set(order.id, perMonth);
		}
	}

	return [...accounts.values()].map(({ latest, first, gifts, pledges }) => {
		const from = latest.fromAccount;
		const github = githubLogin(from.socialLinks);
		return {
			platform: 'opencollective' as const,
			profile: {
				type: from.type === 'INDIVIDUAL' ? 'User' : 'Organization',
				login: from.slug,
				name: from.name || from.slug,
				avatarUrl: from.imageUrl ?? '',
				websiteUrl: bestWebsite(from.socialLinks),
				linkUrl: `https://opencollective.com/${from.slug}`,
				socialLogins: { opencollective: from.slug, ...(github ? { github } : {}) },
			},
			pledgeDollars: [...pledges.values()].reduce((sum, d) => sum + d, 0),
			gifts,
			isPrivate: from.isIncognito,
			createdAt: first,
		};
	});
}

// --- Merging ---------------------------------------------------------------

/**
 * Accounts that belong together share this key: an Open Collective account or
 * a direct sponsor that names a GitHub login joins that GitHub account.
 */
function mergeKey(s: PlatformSponsor): string {
	const github = s.platform === 'github' ? s.profile.login : s.profile.socialLogins?.github;
	return github ? `github:${github.toLowerCase()}` : `${s.platform}:${s.profile.login}`;
}

/**
 * Merge the platforms into one entry per sponsor and apply the gift rule.
 *
 * A sponsor's Open Collective account joins their GitHub entry when it links to
 * that GitHub account. Pledges on both platforms add up; gifts on both share one
 * balance; the shown tier is the higher of the two. The GitHub profile wins,
 * and asking for privacy on either platform makes the sponsor private.
 *
 * Sponsors with nothing running (an ended pledge, used-up gifts) are dropped.
 */
export function combineSponsors(sponsors: PlatformSponsor[], now: Date): CombinedSponsorship[] {
	const groups = new Map<string, PlatformSponsor[]>();
	for (const s of sponsors) {
		const key = mergeKey(s);
		groups.set(key, [...(groups.get(key) ?? []), s]);
	}

	const result: CombinedSponsorship[] = [];
	for (const group of groups.values()) {
		const main = group.find((s) => s.platform === 'github') ?? group[0];
		if (!main) continue;
		const pledgeDollars = group.reduce((sum, s) => sum + s.pledgeDollars, 0);
		const gifts = group.flatMap((s) => s.gifts);
		const status = giftStatus(gifts, now);
		const monthlyDollars = Math.max(pledgeDollars, status.monthlyDollars);
		if (monthlyDollars <= 0) continue;

		const isOneTime = status.monthlyDollars > pledgeDollars;
		const created = group
			.map((s) => s.createdAt)
			.filter((c): c is string => !!c)
			.sort()[0];
		result.push({
			sponsor: main.profile,
			monthlyDollars,
			isOneTime,
			privacyLevel: group.some((s) => s.isPrivate) ? 'PRIVATE' : 'PUBLIC',
			createdAt: created,
			expireAt: isOneTime ? status.expiresAt?.toISOString() : undefined,
			raw: {
				platforms: [...new Set(group.map((s) => s.platform))],
				pledgeDollars,
				giftDollars: status.giftDollars,
			},
		});
	}
	return result;
}
