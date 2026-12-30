/**
 * Sponsors who pay us directly, by invoice and bank transfer, rather than
 * through GitHub Sponsors or Open Collective.
 *
 * A direct sponsorship is listed like a one-time gift of the same amount: the
 * gift rule in `./gifts.ts` turns the dollars into months, starting on the day
 * the payment arrived. So $700 is 7 months as Sustainer, the same as on
 * GitHub. `./direct.test.ts` checks that each entry still gets what was agreed.
 *
 * Adding one:
 *   1. Add an entry below, without `paidOn`. It shows nowhere yet.
 *   2. Put a square SVG logo into `./logos/`. SponsorKit crops every avatar to
 *      a square, so a wide wordmark does not work. Ask the sponsor for a square
 *      logo they already use rather than rearranging theirs. It needs a
 *      background: the graphics are shown on light and dark pages.
 *   3. When the money has arrived, set `paidOn`. The listing starts then.
 *
 * Pure: reading the logo files is left to the caller.
 */
import type { PlatformSponsor } from './sources.ts';

export interface DirectSponsor {
	/** A stable handle, also the SVG element id in the graphic. */
	login: string;
	/** Shown in the list on /sponsors/. */
	name: string;
	/**
	 * The name under the logo in the graphic, if `name` is too long for it. The
	 * graphic cuts a name over 16 characters to its first word.
	 */
	label?: string;
	type: 'User' | 'Organization';
	/** Where their logo and name link to. */
	websiteUrl: string;
	/** File name of the logo in `./logos/`. */
	logo: string;
	/**
	 * Their GitHub account, if they have one: a later GitHub sponsorship then
	 * merges with this entry, and its gifts share one balance.
	 */
	github?: string;
	/** What the agreement is worth, in USD. */
	dollars: number;
	/** The day the payment arrived (YYYY-MM-DD). Leave out until then. */
	paidOn?: string;
	/** Agreed terms, so the tests can check the gift rule still grants them. */
	agreed: { tier: 'Supporter' | 'Backer' | 'Sustainer'; months: number };
}

export const DIRECT_SPONSORS: DirectSponsor[] = [];

/**
 * Turn direct sponsors into platform sponsors for `combineSponsors`.
 *
 * `logoUrl` maps a logo file name to the URL SponsorKit fetches the avatar
 * from; the provider passes a data URL of the file.
 */
export function directSponsors(
	entries: DirectSponsor[],
	logoUrl: (file: string) => string,
): PlatformSponsor[] {
	return entries.map((entry) => {
		const paidOn = entry.paidOn ? new Date(`${entry.paidOn}T00:00:00Z`) : undefined;
		if (paidOn && Number.isNaN(paidOn.getTime())) {
			throw new Error(`Direct sponsor ${entry.login}: paidOn "${entry.paidOn}" is not a date`);
		}
		return {
			platform: 'direct' as const,
			profile: {
				type: entry.type,
				login: entry.login,
				name: entry.label ?? entry.name,
				fullName: entry.label ? entry.name : undefined,
				avatarUrl: logoUrl(entry.logo),
				websiteUrl: entry.websiteUrl,
				linkUrl: entry.websiteUrl,
				socialLogins: entry.github ? { github: entry.github } : undefined,
			},
			pledgeDollars: 0,
			gifts: paidOn ? [{ dollars: entry.dollars, date: paidOn }] : [],
			isPrivate: false,
			createdAt: paidOn?.toISOString(),
		};
	});
}
