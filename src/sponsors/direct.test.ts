import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DIRECT_SPONSORS, type DirectSponsor, directSponsors } from './direct.ts';
import { addMonths, giftStatus } from './gifts.ts';
import { SPONSOR_TIERS } from './render.ts';
import { combineSponsors, type PlatformSponsor } from './sources.ts';

const logoUrl = (file: string) => `logo:${file}`;

const entry = (extra: Partial<DirectSponsor> = {}): DirectSponsor => ({
	login: 'example',
	name: 'Example GmbH',
	type: 'Organization',
	websiteUrl: 'https://example.com/',
	logo: 'example.svg',
	dollars: 700,
	agreed: { tier: 'Sustainer', months: 7 },
	...extra,
});

describe('DIRECT_SPONSORS', () => {
	it('has unique logins', () => {
		const logins = DIRECT_SPONSORS.map((s) => s.login);
		expect(new Set(logins).size).toBe(logins.length);
	});

	describe.each(DIRECT_SPONSORS)('$login', (sponsor) => {
		it('gets the agreed tier for the agreed months, and not longer', () => {
			const price = SPONSOR_TIERS.find(
				(t) => t.title === sponsor.agreed.tier,
			)?.minMonthlyDollars;
			expect(price).toBeGreaterThan(0);
			// Before payment, check the agreement against an arbitrary start.
			const paid = new Date(`${sponsor.paidOn ?? '2027-01-15'}T00:00:00Z`);
			const gifts = [{ dollars: sponsor.dollars, date: paid }];
			const last = addMonths(paid, sponsor.agreed.months - 1);
			const end = addMonths(paid, sponsor.agreed.months);

			expect(giftStatus(gifts, paid).monthlyDollars).toBe(price);
			expect(giftStatus(gifts, last).monthlyDollars).toBe(price);
			expect(giftStatus(gifts, paid).expiresAt).toEqual(end);
			expect(giftStatus(gifts, end).monthlyDollars).toBe(0);
		});

		it('has a square, static SVG logo', () => {
			const svg = readFileSync(new URL(`./logos/${sponsor.logo}`, import.meta.url), 'utf8');
			const size = /<svg[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"/.exec(svg);
			expect(size?.[1]).toBeDefined();
			expect(size?.[1]).toBe(size?.[2]);
			expect(svg).not.toMatch(/<script|<foreignObject|<image|\bon\w+=|href=/i);
		});

		it('has a name the graphic shows whole', () => {
			// The graphic cuts longer names to their first word (`NAME` in sponsor.config.ts).
			expect((sponsor.label ?? sponsor.name).length).toBeLessThanOrEqual(16);
		});

		it('links to an https website', () => {
			expect(sponsor.websiteUrl).toMatch(/^https:\/\//);
		});
	});
});

describe('directSponsors', () => {
	const NOW = new Date('2027-03-01T12:00:00Z');

	it('lists nobody before the payment has arrived', () => {
		const [sponsor] = directSponsors([entry()], logoUrl);
		expect(sponsor?.gifts).toEqual([]);
		expect(combineSponsors(directSponsors([entry()], logoUrl), NOW)).toEqual([]);
	});

	it('lists a paid sponsor at the tier the money pays for, until it runs out', () => {
		const sponsors = directSponsors([entry({ paidOn: '2027-01-15' })], logoUrl);
		expect(combineSponsors(sponsors, NOW)).toEqual([
			{
				sponsor: {
					type: 'Organization',
					login: 'example',
					name: 'Example GmbH',
					avatarUrl: 'logo:example.svg',
					websiteUrl: 'https://example.com/',
					linkUrl: 'https://example.com/',
					socialLogins: undefined,
				},
				monthlyDollars: 100,
				isOneTime: true,
				privacyLevel: 'PUBLIC',
				createdAt: '2027-01-15T00:00:00.000Z',
				expireAt: '2027-08-15T00:00:00.000Z',
				raw: { platforms: ['direct'], pledgeDollars: 0, giftDollars: 700 },
			},
		]);
		expect(combineSponsors(sponsors, new Date('2027-08-15T00:00:00Z'))).toEqual([]);
	});

	it('shows the label in the graphic and the full name in the list', () => {
		const [sponsor] = directSponsors([entry({ label: 'Example' })], logoUrl);
		expect(sponsor?.profile).toMatchObject({ name: 'Example', fullName: 'Example GmbH' });
	});

	it('merges with the GitHub account it names', () => {
		const github: PlatformSponsor = {
			platform: 'github',
			profile: { type: 'Organization', login: 'Example', name: 'Example', avatarUrl: 'gh' },
			pledgeDollars: 25,
			gifts: [],
			isPrivate: false,
		};
		const direct = directSponsors([entry({ github: 'example', paidOn: '2027-01-15' })], logoUrl);
		const combined = combineSponsors([github, ...direct], NOW);
		expect(combined).toHaveLength(1);
		expect(combined[0]?.monthlyDollars).toBe(100);
		expect(combined[0]?.raw.platforms).toEqual(['github', 'direct']);
	});

	it('rejects a paidOn that is not a date', () => {
		expect(() => directSponsors([entry({ paidOn: '15.01.2027' })], logoUrl)).toThrow(
			/not a date/,
		);
	});
});
