import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../cms/markdown.ts';
import { giftStatus, monthsBetween } from './gifts.ts';
import {
	groupByTier,
	isLinkable,
	isNameable,
	MIN_INVOICE,
	MIN_LINK_DOLLARS,
	MIN_SPONSOR_DOLLARS,
	ONE_TIME_RULE,
	meetsMinimum,
	PAYMENT_METHODS,
	renderDonatePage,
	renderFundingGoal,
	renderIncomeSummary,
	renderSponsorLinks,
	renderSponsorWall,
	renderSponsorsPage,
	renderTierLines,
	SPONSOR_TIERS,
	type SponsorEntry,
	summarizeIncome,
	toSponsorEntry,
} from './render.ts';

/** A sponsor with a monthly pledge. */
const entry = (name: string, monthlyDollars: number, link = ''): SponsorEntry => ({
	name,
	link,
	monthlyDollars,
	recurringDollars: monthlyDollars,
	oneTimeDollars: 0,
});

/** A sponsor shown for one-time gifts: `paid` in total, shown at `monthlyDollars`. */
const oneTime = (name: string, paid: number, monthlyDollars = 5): SponsorEntry => ({
	name,
	link: '',
	monthlyDollars,
	recurringDollars: 0,
	oneTimeDollars: paid,
});

describe('renderSponsorWall', () => {
	const sponsor = (login: string, monthlyDollars: number, more = {}) => ({
		sponsor: { login, linkUrl: `https://${login}.test`, avatarBuffer: { data: [1, 2, 3] } },
		monthlyDollars,
		...more,
	});

	it('groups by tier, highest first, and links only from the Backer tier on', () => {
		const html = renderSponsorWall([
			sponsor('small', 5),
			sponsor('mid', 25),
			sponsor('big', 100),
		]);
		expect(html.match(/aria-label="\w+"/g)).toEqual([
			'aria-label="Sustainer"',
			'aria-label="Backer"',
			'aria-label="Supporter"',
		]);
		expect(html).toContain('<a class="sponsor" href="https://mid.test" rel="sponsored">');
		expect(html).toContain('<div class="sponsor">');
		expect(html).not.toContain('small.test');
	});

	it('embeds the avatars, so nothing is loaded from elsewhere', () => {
		const html = renderSponsorWall([sponsor('a', 5)]);
		expect(html).toContain('src="data:image/webp;base64,AQID"');
		expect(renderSponsorWall([{ sponsor: { login: 'a' }, monthlyDollars: 5 }])).not.toContain(
			'<img',
		);
	});

	it('leaves out private sponsors and those below the minimum', () => {
		expect(
			renderSponsorWall([sponsor('shy', 50, { privacyLevel: 'PRIVATE' }), sponsor('x', 1)]),
		).toBe('');
	});

	it('escapes names', () => {
		const html = renderSponsorWall([{ sponsor: { name: '<b>"x"' }, monthlyDollars: 5 }]);
		expect(html).toContain('<span>&lt;b&gt;&quot;x&quot;</span>');
	});
});

describe('groupByTier', () => {
	it('returns no groups when no tiers are configured', () => {
		expect(groupByTier([entry('someone', 50)], [])).toEqual([]);
	});

	it('returns tiers highest-first regardless of input order', () => {
		const groups = groupByTier([], SPONSOR_TIERS);
		expect(groups.map((g) => g.tier.title)).toEqual([
			'Partner',
			'Sustainer',
			'Backer',
			'Supporter',
		]);
	});

	it('places each sponsor in the highest tier they meet', () => {
		const sponsors = [
			entry('base', 5),
			entry('edge-backer', 25),
			entry('just-under-sponsor', 99),
			entry('sustainer', 100),
			entry('partner', 500),
			entry('whale', 5000),
		];
		const byTitle = Object.fromEntries(
			groupByTier(sponsors, SPONSOR_TIERS).map((g) => [
				g.tier.title,
				g.sponsors.map((s) => s.name),
			]),
		);
		expect(byTitle.Supporter).toEqual(['base']);
		expect(byTitle.Backer).toEqual(['edge-backer', 'just-under-sponsor']);
		expect(byTitle.Sustainer).toEqual(['sustainer']);
		expect(byTitle.Partner).toEqual(['partner', 'whale']);
	});

	it('drops non-positive amounts (past / expired sponsors)', () => {
		const groups = groupByTier(
			[entry('past', -1), entry('zero', 0), entry('live', 10)],
			SPONSOR_TIERS,
		);
		const all = groups.flatMap((g) => g.sponsors.map((s) => s.name));
		expect(all).toEqual(['live']);
	});
});

describe('toSponsorEntry / meetsMinimum / isNameable', () => {
	it('prefers the display name and the sponsor’s own link', () => {
		expect(
			toSponsorEntry({
				sponsor: { login: 'acme', name: 'Acme Inc', linkUrl: 'https://acme.test' },
				monthlyDollars: 25,
			}),
		).toEqual({
			name: 'Acme Inc',
			link: 'https://acme.test',
			monthlyDollars: 25,
			recurringDollars: 25,
			oneTimeDollars: 0,
			isAnonymous: false,
		});
	});

	it('lists the full name when the graphic shows a short one', () => {
		expect(
			toSponsorEntry({
				sponsor: { login: 'acme', name: 'Acme', fullName: 'Acme Holding GmbH' },
				monthlyDollars: 100,
			}).name,
		).toBe('Acme Holding GmbH');
	});

	it('leaves Open Collective guest profiles unlinked', () => {
		// opencollective.com/guest-0a1b2c3d is an empty page, not a profile.
		expect(
			toSponsorEntry({
				sponsor: {
					login: 'guest-0a1b2c3d',
					name: 'Guest',
					linkUrl: 'https://opencollective.com/guest-0a1b2c3d',
				},
				monthlyDollars: 25,
			}),
		).toMatchObject({ name: 'Guest', link: '' });

		expect(
			toSponsorEntry({
				sponsor: { login: 'incognito-4d5e6f70', name: 'Incognito' },
				monthlyDollars: 25,
			}).link,
		).toBe('');
	});

	it('still links real accounts whose name merely starts with guest', () => {
		expect(
			toSponsorEntry({
				sponsor: { login: 'guest-house', linkUrl: 'https://guest.test' },
				monthlyDollars: 25,
			}).link,
		).toBe('https://guest.test');
	});

	it('flags private sponsors as anonymous', () => {
		expect(
			toSponsorEntry({
				sponsor: { login: 'shy' },
				monthlyDollars: 5,
				privacyLevel: 'PRIVATE',
			}).isAnonymous,
		).toBe(true);
		expect(toSponsorEntry({ sponsor: { login: 'open' }, monthlyDollars: 5 }).isAnonymous).toBe(
			false,
		);
	});

	it('falls back to the login and a GitHub profile URL', () => {
		expect(toSponsorEntry({ sponsor: { login: 'ghost' }, monthlyDollars: 25 })).toMatchObject({
			name: 'ghost',
			link: 'https://github.com/ghost',
		});
	});

	it('prefers the website over the profile page, like the graphic', () => {
		expect(
			toSponsorEntry({
				sponsor: { login: 'a', linkUrl: 'https://link.test', websiteUrl: 'https://site.test' },
				monthlyDollars: 25,
			}).link,
		).toBe('https://site.test');
	});

	it('links nobody below $25 a month, recurring or one-time', () => {
		const sponsor = { login: 'small-shop', websiteUrl: 'https://shop.test' };
		expect(MIN_LINK_DOLLARS).toBe(25);
		expect(toSponsorEntry({ sponsor, monthlyDollars: 5 }).link).toBe('');
		expect(toSponsorEntry({ sponsor, monthlyDollars: 24.99 }).link).toBe('');
		expect(toSponsorEntry({ sponsor, monthlyDollars: 10, isOneTime: true }).link).toBe('');
		expect(toSponsorEntry({ sponsor, monthlyDollars: 25 }).link).toBe('https://shop.test');
		expect(toSponsorEntry({ sponsor, monthlyDollars: 50, isOneTime: true }).link).toBe(
			'https://shop.test',
		);
	});

	it('decides links for the graphic by the same rule', () => {
		const s = { sponsor: { login: 'a' } };
		expect(isLinkable({ ...s, monthlyDollars: 5 })).toBe(false);
		expect(isLinkable({ ...s, monthlyDollars: 25 })).toBe(true);
		expect(isLinkable({ sponsor: { login: 'guest-0a1b2c3d' }, monthlyDollars: 500 })).toBe(false);
	});

	it('takes the money from raw, which the provider writes', () => {
		expect(
			toSponsorEntry({
				sponsor: { login: 'a' },
				monthlyDollars: 200,
				raw: { pledgeDollars: 200, giftDollars: 150 },
			}),
		).toMatchObject({ monthlyDollars: 200, recurringDollars: 200, oneTimeDollars: 150 });
	});

	it('falls back to the one-time flag for data without raw', () => {
		const s = { sponsor: { login: 'a' }, monthlyDollars: 50 };
		expect(toSponsorEntry({ ...s, isOneTime: true })).toMatchObject({
			recurringDollars: 0,
			oneTimeDollars: 50,
		});
		expect(toSponsorEntry(s)).toMatchObject({ recurringDollars: 50, oneTimeDollars: 0 });
	});

	it('drops expired records', () => {
		expect(meetsMinimum({ sponsor: { login: 'a' }, monthlyDollars: -1 })).toBe(false);
		expect(meetsMinimum({ sponsor: { login: 'a' }, monthlyDollars: 0 })).toBe(false);
	});

	it('drops contributions below the $5 minimum, recurring or one-time', () => {
		const s = { sponsor: { login: 'small-shop' } };
		expect(MIN_SPONSOR_DOLLARS).toBe(5);
		expect(meetsMinimum({ ...s, monthlyDollars: 1 })).toBe(false);
		expect(meetsMinimum({ ...s, monthlyDollars: 1, isOneTime: true })).toBe(false);
		expect(meetsMinimum({ ...s, monthlyDollars: 4.99 })).toBe(false);
		expect(meetsMinimum({ ...s, monthlyDollars: -1 })).toBe(false);
		expect(meetsMinimum({ ...s, monthlyDollars: 5 })).toBe(true);
		expect(meetsMinimum({ ...s, monthlyDollars: 25, isOneTime: true })).toBe(true);
	});

	it('treats only PRIVATE sponsors as unnameable', () => {
		const s = { sponsor: { login: 'a' }, monthlyDollars: 5 };
		expect(isNameable({ ...s, privacyLevel: 'PRIVATE' })).toBe(false);
		expect(isNameable({ ...s, privacyLevel: 'PUBLIC' })).toBe(true);
		expect(isNameable(s)).toBe(true); // absent means public
	});
});

describe('summarizeIncome', () => {
	it('keeps recurring pledges and one-time money apart', () => {
		// A naive sum over all amounts would report $235/month, almost four times
		// the recurring income.
		const income = summarizeIncome([
			oneTime('gift-a', 40),
			oneTime('gift-b', 75),
			entry('pledge-a', 10),
			oneTime('gift-c', 60),
			entry('pledge-b', 50),
		]);
		expect(income).toEqual({
			recurringMonthlyDollars: 60,
			recurringCount: 2,
			oneTimeDollars: 175,
			oneTimeCount: 3,
		});
	});

	it('counts a sponsor with a pledge and a gift towards both figures', () => {
		expect(
			summarizeIncome([
				{
					name: 'both',
					link: '',
					monthlyDollars: 200,
					recurringDollars: 200,
					oneTimeDollars: 150,
				},
			]),
		).toEqual({
			recurringMonthlyDollars: 200,
			recurringCount: 1,
			oneTimeDollars: 150,
			oneTimeCount: 1,
		});
	});

	it('drops non-positive amounts, like the tier lists do', () => {
		const income = summarizeIncome([
			entry('past', -1),
			entry('zero', 0),
			oneTime('expired', 100, 0),
			entry('live', 10),
		]);
		expect(income).toEqual({
			recurringMonthlyDollars: 10,
			recurringCount: 1,
			oneTimeDollars: 0,
			oneTimeCount: 0,
		});
	});

	it('reports zeroes for an empty list', () => {
		expect(summarizeIncome([])).toEqual({
			recurringMonthlyDollars: 0,
			recurringCount: 0,
			oneTimeDollars: 0,
			oneTimeCount: 0,
		});
	});
});

describe('renderIncomeSummary', () => {
	it('measures recurring income against the infrastructure target', () => {
		expect(renderIncomeSummary(summarizeIncome([entry('a', 30), oneTime('b', 180)]))).toBe(
			'VersaTiles currently receives **$30/month** from 1 recurring sponsor — ' +
				'**6%** of the **$500/month** our infrastructure costs. ' +
				'Another **$180** arrived as 1 one-time contribution.',
		);
	});

	it('advances to the maintenance target once infrastructure is covered', () => {
		// Not "120% of $500" — the page should show the milestone still ahead.
		expect(renderIncomeSummary(summarizeIncome([entry('a', 600)]))).toBe(
			'VersaTiles currently receives **$600/month** from 1 recurring sponsor — ' +
				'**40%** of the **$1,500/month** that would also pay for one dedicated maintenance day per week.',
		);
	});

	it('stops quoting a percentage once both targets are met', () => {
		const md = renderIncomeSummary(summarizeIncome([entry('a', 1500)]));
		expect(md).toBe(
			'VersaTiles currently receives **$1,500/month** from 1 recurring sponsor, ' +
				'covering infrastructure and one dedicated maintenance day per week — thank you!',
		);
		expect(md).not.toContain('%');
	});

	it('never counts one-time money towards the target', () => {
		// $1,000 of one-time gifts must not read as 200% of the $500/month level.
		const md = renderIncomeSummary(summarizeIncome([oneTime('whale', 1000)]));
		expect(md).toContain('no recurring sponsors yet');
		expect(md).toContain('Another **$1,000** arrived as 1 one-time contribution.');
		expect(md).not.toContain('%');
	});

	it('asks for the first target when there is nothing at all', () => {
		expect(renderIncomeSummary(summarizeIncome([]))).toBe(
			'VersaTiles has no recurring sponsors yet — help us reach the **$500/month** ' +
				'our infrastructure costs.',
		);
	});
});

describe('renderFundingGoal', () => {
	const meter = (recurringMonthlyDollars: number) =>
		renderFundingGoal({ recurringMonthlyDollars });

	it('measures against the server goal first', () => {
		const html = meter(42);
		expect(html).toContain('<strong>$42</strong> of $500 a month');
		expect(html).toContain('aria-valuemax="500"');
		expect(html).toContain('aria-valuenow="42"');
		expect(html).toContain('style="width:8.40%"');
		expect(html).toContain('8% of our infrastructure costs.');
		expect(html).toContain('$1,500/month would also pay for one dedicated maintenance day');
	});

	it('moves on to the full goal once the servers are covered', () => {
		const html = meter(600);
		expect(html).toContain('<strong>$600</strong> of $1,500 a month');
		expect(html).toContain('aria-valuemax="1500"');
		expect(html).toContain('style="width:40.00%"');
		expect(html).toContain('40% of what infrastructure and one dedicated maintenance day');
	});

	it('draws no fill and claims nothing without income', () => {
		const html = meter(0);
		expect(html).not.toContain('funding-goal__fill');
		expect(html).toContain('<strong>$0</strong> of $500 a month');
		expect(html).toContain('0% of our infrastructure costs');
	});

	it('never rounds to a goal not yet reached, or down to nothing', () => {
		expect(meter(499)).toContain('99% of our infrastructure costs');
		expect(meter(1499)).toContain('99% of what infrastructure and one');
		expect(meter(1)).toContain('1% of our infrastructure costs');
	});

	it('caps the fill and says thank you once everything is covered', () => {
		const html = meter(2000);
		expect(html).toContain('style="width:100.00%"');
		expect(html).toContain('aria-valuenow="1500"');
		expect(html).toContain('<strong>$2,000</strong> of $1,500 a month');
		expect(html).toContain('are covered. Thank you!');
	});
});

describe('renderSponsorLinks', () => {
	it('joins names with commas, linking those that have a link as sponsored', () => {
		expect(renderSponsorLinks([entry('Acme', 25, 'https://acme.test'), entry('Nobody', 5)])).toBe(
			'<a href="https://acme.test" rel="sponsored">Acme</a>, Nobody',
		);
	});

	it('escapes names and links', () => {
		expect(renderSponsorLinks([entry('A & <B>', 25, 'https://x.test/?a=1&b="2"')])).toBe(
			'<a href="https://x.test/?a=1&amp;b=&quot;2&quot;" rel="sponsored">A &amp; &lt;B&gt;</a>',
		);
		expect(renderSponsorLinks([entry('<script>', 5)])).toBe('&lt;script&gt;');
	});

	it('renders a single sponsor without a trailing comma', () => {
		expect(renderSponsorLinks([entry('Solo', 5)])).toBe('Solo');
	});
});

describe('renderTierLines', () => {
	it('emits one bold-led line per non-empty tier, highest first', () => {
		const md = renderTierLines(
			[entry('Big', 500, 'https://big.test'), entry('Small', 5), entry('Other', 5)],
			SPONSOR_TIERS,
		);
		expect(md).toBe(
			'**Partner:** <a href="https://big.test" rel="sponsored">Big</a>\n\n**Supporter:** Small, Other',
		);
	});

	it('places one-time givers in the tier their gift pays for this month', () => {
		const md = renderTierLines(
			[oneTime('Gift', 700, 100), entry('Pledge', 25), oneTime('Small gift', 5, 5)],
			SPONSOR_TIERS,
		);
		expect(md).toBe('**Sustainer:** Gift\n\n**Backer:** Pledge\n\n**Supporter:** Small gift');
	});

	it('tallies anonymous sponsors instead of naming them', () => {
		const md = renderTierLines(
			[
				entry('Public', 25),
				{
					name: 'Secret Corp',
					link: 'https://secret.test',
					monthlyDollars: 5,
					recurringDollars: 5,
					oneTimeDollars: 0,
					isAnonymous: true,
				},
			],
			SPONSOR_TIERS,
		);
		expect(md).toBe('**Backer:** Public\n\n**Anonymous:** 1 sponsor who asked not to be named');
		expect(md).not.toContain('Secret Corp');
		expect(md).not.toContain('secret.test');
	});

	it('pluralises the anonymous tally and counts one-time givers too', () => {
		const md = renderTierLines(
			[
				{ ...entry('a', 5), isAnonymous: true },
				{ ...oneTime('b', 1000, 100), isAnonymous: true },
			],
			SPONSOR_TIERS,
		);
		expect(md).toBe('**Anonymous:** 2 sponsors who asked not to be named');
	});

	it('omits the anonymous line when everyone is named', () => {
		expect(renderTierLines([entry('Public', 25)], SPONSOR_TIERS)).not.toContain('Anonymous');
	});

	it('falls back to an empty-state line when there are no sponsors', () => {
		expect(renderTierLines([], SPONSOR_TIERS)).toContain('No sponsors yet');
	});

	it('falls back to the empty state when every sponsor has expired', () => {
		expect(
			renderTierLines([entry('past', -1), oneTime('gone', 100, 0)], SPONSOR_TIERS),
		).toContain('No sponsors yet');
	});
});

describe('renderSponsorsPage', () => {
	it('produces a page the CMS can parse, with the required front matter', () => {
		const page = renderSponsorsPage([entry('Acme', 100, 'https://acme.test')]);
		const { attrs, html } = parseMarkdown(page);
		expect(attrs.title).toBe('VersaTiles - Sponsors');
		expect(attrs.menuEntry).toBe('Sponsors');
		expect(typeof attrs.description).toBe('string');
		// Leaves the placeholder the CMS swaps the inlined SVG into, and lists
		// the sponsor under its tier.
		expect(html).toContain('<!-- sponsors-svg -->');
		expect(html).not.toContain('<img'); // inlined, never embedded
		expect(html).toContain('Acme');
		expect(html).toContain('<strong>Sustainer:</strong>'); // tier line, not a heading
		expect(html).toContain('$100/month'); // income summary
	});

	it('can report income wider than the names it lists', () => {
		// Private sponsors are counted but never named, so the headline figure
		// must be able to exceed the sum of the listed sponsors.
		const { html } = parseMarkdown(
			renderSponsorsPage(
				[entry('Public', 25)],
				SPONSOR_TIERS,
				summarizeIncome([entry('Public', 25), entry('Private', 75)]),
			),
		);
		expect(html).toContain('$100/month');
		expect(html).toContain('2 recurring sponsors');
		expect(html).not.toContain('Private');
	});

	it('lists one-time givers in their tier but counts their money apart', () => {
		const { html } = parseMarkdown(
			renderSponsorsPage([entry('Pledger', 25), oneTime('Gifter', 700, 100)]),
		);
		expect(html).toContain('<strong>Sustainer:</strong> Gifter');
		expect(html).toContain('<strong>Backer:</strong> Pledger');
		// $25/month recurring is the only income measured against the goal.
		expect(html).toContain('$25/month');
		expect(html).toContain('Another <strong>$700</strong>');
	});

	it('keeps the sponsored rel on name links through the Markdown renderer', () => {
		const { html } = parseMarkdown(renderSponsorsPage([entry('Acme', 100, 'https://acme.test')]));
		expect(html).toContain('<a href="https://acme.test" rel="sponsored">Acme</a>');
	});

	it('thanks the sponsors above the graphic', () => {
		const { html } = parseMarkdown(renderSponsorsPage([entry('Acme', 25)]));
		expect(html).toContain('thank you!');
		// Introduces the showcase rather than trailing it.
		expect(html.indexOf('thank you!')).toBeLessThan(html.indexOf('sponsors-svg'));
	});

	it('renders a valid page even with zero sponsors (bootstrap state)', () => {
		const { html } = parseMarkdown(renderSponsorsPage([]));
		expect(html).toContain('No sponsors yet');
		// Nobody to thank yet.
		expect(html).not.toContain('thank you!');
	});

	it('does not thank anyone when every sponsor has expired', () => {
		const { html } = parseMarkdown(renderSponsorsPage([entry('past', -1)]));
		expect(html).not.toContain('thank you!');
	});
});

describe('renderDonatePage', () => {
	it('offers both sponsorships and the one-off donation', () => {
		const html = renderDonatePage();
		expect(html).toContain('https://github.com/sponsors/versatiles-org');
		expect(html).toContain('https://opencollective.com/versatiles');
		expect(html).toContain('client_reference_id=versatiles-donate');
	});

	it('labels the Stripe button "Donate" and shows how to pay', () => {
		const html = renderDonatePage();
		expect(html).toContain(`Donate${PAYMENT_METHODS}</a>`);
		expect(html).not.toContain('Donate once');
	});

	it('shows the same payment marks as the start page, which has its own copy of the buttons', () => {
		const startPage = readFileSync(new URL('../../docs/index.html', import.meta.url), 'utf8');
		expect(startPage).toContain(PAYMENT_METHODS);
		expect(startPage).not.toContain('Donate once');
	});

	it('states the funding goals and has a slot for the meter', () => {
		const html = renderDonatePage();
		expect(html).toContain('$500/month');
		expect(html).toContain('$1,500/month');
		expect(html).toContain('<!-- funding-goal -->');
	});
});

describe('renderTierTable', () => {
	const { html } = parseMarkdown(renderSponsorsPage([], SPONSOR_TIERS));

	it('lists every tier, cheapest first, with where it starts and what it gives', () => {
		const rows = [...html.matchAll(/<tr><th scope="row">(\w+)<\/th><td>([^<]*)<\/td>/g)].map(
			(m) => `${m[1]} ${m[2]}`,
		);
		expect(rows).toEqual([
			'Supporter $5/month',
			'Backer $25/month',
			'Sustainer $100/month',
			'Partner $500/month',
		]);
		for (const tier of SPONSOR_TIERS) expect(html).toContain(tier.perks);
	});

	it('promises links and the README image exactly where the code gives them', () => {
		const perks = Object.fromEntries(SPONSOR_TIERS.map((t) => [t.title, t]));
		expect(perks.Backer?.minMonthlyDollars).toBe(MIN_LINK_DOLLARS);
		expect(perks.Backer?.perks).toContain('link to your website');
		expect(perks.Supporter?.perks).not.toContain('link');
		expect(perks.Sustainer?.perks).toContain('READMEs');
		expect(perks.Backer?.perks).not.toContain('README');
	});

	it('carries an anchor the donate page links to', () => {
		expect(html).toContain('<h2 id="tiers">');
		expect(renderDonatePage()).toContain('href="/sponsors/#tiers"');
	});

	it('explains one-time gifts and Stripe donations', () => {
		expect(html).toContain('One-time gifts:');
		// This page has no Donate button, so the note links to the page that does.
		expect(html).toContain('<a href="/donate/">Donate button</a> (Stripe) are anonymous');
	});
});

describe('ONE_TIME_RULE', () => {
	it('names the prices with their tiers, without Partner', () => {
		expect(ONE_TIME_RULE).toContain(
			'$100 for a month as Sustainer, then $25 for a month as Backer, then $5 for a month as Supporter',
		);
	});

	it('gives an example that matches the rule in the code', () => {
		const date = new Date('2026-01-01T00:00:00Z');
		const status = giftStatus([{ dollars: 1000, date }], date);
		expect(status.monthlyDollars).toBe(100);
		expect(monthsBetween(date, status.expiresAt as Date)).toBe(10);
		expect(ONE_TIME_RULE).toContain(
			'A $1,000 gift, for example, is shown for 10 months as Sustainer.',
		);
	});
});

describe('sponsoring by invoice', () => {
	const { html } = parseMarkdown(renderSponsorsPage([]));

	it('is offered below the buttons of both pages, with a link to the details', () => {
		for (const page of [html, renderDonatePage()]) {
			expect(page).toContain(
				'<a href="/sponsors/#invoice">sponsor by bank transfer</a>, from €1,000 or $1,000',
			);
		}
		expect(html).toContain('<h2 id="invoice">');
		expect(html).toContain('href="mailto:mail@versatiles.org?subject=Sponsoring%20by%20invoice"');
	});

	it('promises the months the gift rule gives for the minimum', () => {
		const date = new Date('2026-01-01T00:00:00Z');
		const status = giftStatus([{ dollars: MIN_INVOICE, date }], date);
		const months = monthsBetween(date, status.expiresAt as Date);
		expect(status.monthlyDollars).toBe(100);
		expect(html).toContain(`€1,000 or $1,000 is ${months} months as Sustainer`);
	});

	it('is linked from the donate page as a way to be listed', () => {
		expect(renderDonatePage()).toContain('<a href="/sponsors/#invoice">by invoice</a>');
	});
});

describe('sponsors and donate pages', () => {
	it('state both goals in the same words', () => {
		const sponsors = parseMarkdown(renderSponsorsPage([])).html;
		for (const html of [sponsors, renderDonatePage()]) {
			expect(html).toContain('costs <strong>$500/month</strong>');
			expect(html).toContain(
				'<strong>$1,500/month</strong> would also pay for one dedicated maintenance day per week',
			);
		}
	});

	it('include the tier table on the sponsors page', () => {
		expect(parseMarkdown(renderSponsorsPage([])).html).toContain('How we thank sponsors');
	});

	it('summarise the tiers on the donate page from the same thresholds', () => {
		const html = renderDonatePage();
		expect(html).toContain('from $5 a month by name, from $25 with a link to their website');
		expect(html).toContain('from $100 also in the READMEs');
		expect(html).toContain('Donate button (Stripe) are anonymous');
	});
});
