/**
 * Pure presentation helpers for the generated sponsor lists.
 *
 * This module is intentionally free of any `sponsorkit` import, so the Markdown
 * generation can be unit-tested without pulling in SponsorKit and its native
 * rendering dependencies. The root `sponsor.config.ts` adapts SponsorKit's
 * fetched data into these types and writes the output in its `onSponsorsReady`
 * hook.
 *
 * The tier bucketing here mirrors SponsorKit's own `partitionTiers`, so the
 * name lists always match the rendered SVG/PNG: every sponsor lands in the
 * highest tier whose monthly threshold they meet, and non-positive amounts
 * (e.g. past/expired sponsors) are dropped.
 */

import { ONE_TIME_PRICES } from './gifts.ts';

/** A tier bucket: sponsors at `minMonthlyDollars` and above (until the next tier). */
export interface SponsorTier {
	/** Display label, also used as the bold lead-in on the tier's line. */
	title: string;
	/** Inclusive lower bound in USD/month. The catch-all base tier uses 0. */
	minMonthlyDollars: number;
	/**
	 * What sponsors in this tier get, as plain text. The single wording for every
	 * page here; GitHub Sponsors and Open Collective carry copies of it.
	 */
	perks: string;
}

/** The minimal sponsor shape the name lists need. */
export interface SponsorEntry {
	/** Display name (falls back to the login handle upstream). */
	name: string;
	/** Best link for the sponsor, or an empty string for none. */
	link: string;
	/** The tier amount the sponsor is shown at, USD/month. */
	monthlyDollars: number;
	/** Monthly pledges, USD/month: the income {@link summarizeIncome} counts as recurring. */
	recurringDollars: number;
	/** One-time money behind a listing that is still running, USD. */
	oneTimeDollars: number;
	/**
	 * True for a sponsor who asked not to be named. They are counted — in the
	 * income totals and in the tally at the foot of the list — but never named.
	 */
	isAnonymous?: boolean;
}

/**
 * The parts of a provider sponsorship this module reads.
 *
 * Structurally compatible with SponsorKit's `Sponsorship`, but declared here so
 * the adapter below can be unit-tested — and reused by the dev fixture script —
 * without importing SponsorKit's native dependencies.
 */
export interface RawSponsorship {
	sponsor: {
		login?: string;
		name?: string;
		/** Preferred over `name` in the list; the graphic shows `name`. */
		fullName?: string;
		websiteUrl?: string;
		linkUrl?: string;
	};
	monthlyDollars: number;
	isOneTime?: boolean;
	privacyLevel?: string;
	/**
	 * The money behind `monthlyDollars`, as `./sources.ts` writes it. Missing in
	 * data from before it existed; see {@link toSponsorEntry}.
	 */
	raw?: { pledgeDollars?: number; giftDollars?: number };
}

/**
 * The smallest contribution, in USD, that counts as a sponsorship: the $5 entry
 * tier, whose sponsors are named on versatiles.org/sponsors.
 */
export const MIN_SPONSOR_DOLLARS = 5;

/**
 * The smallest amount, in USD/month, that earns a link to the sponsor's website:
 * the Backer tier. Below it a sponsor is named and shown, but not linked.
 *
 * A link is a perk of the Backer tier. It also keeps the entry tier useless for
 * buying backlinks: SEO spammers sponsored at $5/month to get one.
 */
export const MIN_LINK_DOLLARS = 25;

/**
 * The smallest amount, in USD/month, that puts a sponsor into the graphic in the
 * READMEs of the core repositories and on the GitHub organization page: the
 * Sustainer tier. The website graphic shows everyone.
 */
export const README_MIN_DOLLARS = 100;

/**
 * The `rel` of every link to a sponsor. Sponsor links are paid links, and
 * search engines expect those to be marked as such.
 */
export const SPONSOR_LINK_REL = 'sponsored';

/**
 * Whether a sponsorship reaches {@link MIN_SPONSOR_DOLLARS}.
 *
 * Open Collective accepts custom amounts down to $1, and SEO spammers use that.
 * A one-time gift under $5 already buys no month (see `./gifts.ts`); this drops
 * monthly pledges under $5 too, from every output — names, graphic, and income
 * totals alike, since a $1 backlink purchase is not support the project can plan
 * around. It also guards against a non-positive amount ever reaching
 * SponsorKit's `partitionTiers`, which would draw it in the *first* tier.
 */
export function meetsMinimum(s: RawSponsorship): boolean {
	return s.monthlyDollars >= MIN_SPONSOR_DOLLARS;
}

/**
 * Whether a sponsor consented to being named.
 *
 * SponsorKit strips private sponsors from the SVG/PNG/JSON, but only after
 * `onSponsorsReady` has run — so without this the Markdown lists someone who
 * asked not to be shown. Their money still counts towards the income totals: an
 * aggregate reveals no identity, and excluding it would understate what the
 * project receives.
 */
export function isNameable(s: RawSponsorship): boolean {
	return s.privacyLevel !== 'PRIVATE';
}

/**
 * Open Collective handles for contributors without an account.
 *
 * A one-off gift made without signing in mints a throwaway slug —
 * `guest-fcdc0bca`, `incognito-38f4031f` — whose profile page is empty. Linking
 * a sponsor's name to a blank page is worse than not linking it, so these are
 * listed as plain text.
 */
const PLACEHOLDER_PROFILE = /^(?:guest|incognito)-[0-9a-f]+$/i;

/** Whether a handle is one of those throwaway Open Collective slugs. */
export function isPlaceholderProfile(login?: string): boolean {
	return !!login && PLACEHOLDER_PROFILE.test(login);
}

/**
 * Whether a sponsor gets a link: from {@link MIN_LINK_DOLLARS} a month, and
 * never to a throwaway Open Collective profile.
 *
 * Exported because the graphic needs the same judgement: `sponsor.config.ts`
 * strips the links of everyone else before rendering.
 */
export function isLinkable(s: RawSponsorship): boolean {
	return s.monthlyDollars >= MIN_LINK_DOLLARS && !isPlaceholderProfile(s.sponsor.login);
}

/**
 * Adapt a provider sponsorship into the minimal shape the name lists need.
 *
 * The link prefers the sponsor's website over their profile page, as
 * SponsorKit's graphic does, so the list and the graphic agree.
 */
export function toSponsorEntry(s: RawSponsorship): SponsorEntry {
	const { login, name, fullName, websiteUrl, linkUrl } = s.sponsor;
	return {
		name: fullName || name || login || '',
		link: isLinkable(s)
			? websiteUrl || linkUrl || (login ? `https://github.com/${login}` : '')
			: '',
		monthlyDollars: s.monthlyDollars,
		// Data from before `raw` existed (an old sponsors.json in the dev fixture)
		// falls back to the shown amount, split by the one-time flag.
		recurringDollars: s.raw?.pledgeDollars ?? (s.isOneTime ? 0 : s.monthlyDollars),
		oneTimeDollars: s.raw?.giftDollars ?? (s.isOneTime ? s.monthlyDollars : 0),
		isAnonymous: !isNameable(s),
	};
}

/** A tier paired with the sponsors that fell into it. */
export interface SponsorTierGroup {
	tier: SponsorTier;
	sponsors: SponsorEntry[];
}

/**
 * Canonical tier definitions — the single source of truth shared by
 * `sponsor.config.ts` (which pairs each with a render preset). Higher tiers use
 * larger logos in the image, fulfilling the "prominent placement" promise.
 *
 * "Supporter" is the base tier (threshold 0), so every public sponsor — the
 * GitHub $5 entry tier and up — is listed.
 */
export const SPONSOR_TIERS: SponsorTier[] = [
	{
		title: 'Supporter',
		minMonthlyDollars: 0,
		perks: 'Your name and avatar on versatiles.org. On GitHub also the Sponsor badge.',
	},
	{
		title: 'Backer',
		minMonthlyDollars: MIN_LINK_DOLLARS,
		perks: 'Everything above, a larger avatar, and a link to your website.',
	},
	{
		title: 'Sustainer',
		minMonthlyDollars: README_MIN_DOLLARS,
		perks: 'Everything above, plus your logo in the sponsors image in the READMEs of our core repositories and on our GitHub organization page.',
	},
	{
		title: 'Partner',
		minMonthlyDollars: 500,
		perks: 'Everything above, the largest placement, and our thanks in release notes.',
	},
];

/**
 * What the project needs per month, in dollars: the page text and the meter read
 * these. `servers` covers the infrastructure costs (servers, storage, services);
 * `maintenance` covers those plus one dedicated maintenance day per week.
 */
export const FUNDING_GOALS = { servers: 500, maintenance: 1500 };

/**
 * The two goals in words, as GitHub Sponsors and Open Collective state them too.
 * HTML rather than Markdown, so the Markdown sponsors page and the HTML donate
 * page can both use it.
 */
const GOAL_TEXT = `Our infrastructure (servers, storage and services) costs <strong>${usd(
	FUNDING_GOALS.servers,
)}/month</strong>. <strong>${usd(
	FUNDING_GOALS.maintenance,
)}/month</strong> would also pay for one dedicated maintenance day per week, so VersaTiles no longer depends on volunteer time alone.`;

/** The tier a monthly amount falls into: the highest whose threshold it meets. */
function tierFor(dollars: number, tiers = SPONSOR_TIERS): SponsorTier | undefined {
	return [...tiers]
		.sort((a, b) => b.minMonthlyDollars - a.minMonthlyDollars)
		.find((t) => dollars >= t.minMonthlyDollars);
}

/** `$5/month`: where a tier starts. The base tier starts at the $5 minimum. */
function tierStart(tier: SponsorTier): string {
	return `${usd(Math.max(tier.minMonthlyDollars, MIN_SPONSOR_DOLLARS))}/month`;
}

/**
 * The one-time gift rule of `./gifts.ts` in words. The prices and tier names come
 * from the code; the $1,500 example is checked against `giftStatus` in a test.
 */
export const ONE_TIME_RULE = `Each month, a one-time gift pays for the highest tier it still covers: ${ONE_TIME_PRICES.map(
	(price) => `${usd(price)} for a month as ${tierFor(price)?.title}`,
).join(', then ')}. A $1,000 gift, for example, is shown for 10 months as Sustainer.`;

/**
 * Why Stripe donors are missing from the lists, and what to do instead. Only the
 * donate page has the Donate button, so the sponsors page links to it there.
 */
const stripeNote = (button: string) =>
	`Donations with the ${button} (Stripe) are anonymous and not listed. To be listed, sponsor on GitHub, on Open Collective or <a href="/sponsors/#invoice">by invoice</a>.`;

/**
 * The smallest sponsorship by invoice, the same number in dollars and euros.
 * Below it, writing the invoice is too much work.
 */
export const MIN_INVOICE = 1000;

/** `€1,000 or $1,000`: the invoice minimum in both currencies. */
const INVOICE_START = `€${MIN_INVOICE.toLocaleString('en-US')} or ${usd(MIN_INVOICE)}`;

/** Points companies from the buttons on both pages to {@link INVOICE_SECTION}. */
const INVOICE_HINT = `<p class="sponsor-invoice">Prefer an invoice? Companies can <a href="/sponsors/#invoice">sponsor by bank transfer</a>, from ${INVOICE_START}.</p>`;

/**
 * How companies sponsor by invoice; `./direct.ts` lists those who paid. The
 * months are checked against `giftStatus` in a test. HTML heading for the `id`.
 */
const INVOICE_SECTION = `<h2 id="invoice">Sponsor by invoice</h2>

Companies can also sponsor VersaTiles with a single payment by bank transfer, from ${INVOICE_START}. You get a proper invoice, and almost nothing is lost to platform fees.

Your payment counts as a one-time gift: ${INVOICE_START} is 10 months as Sustainer, with your logo and a link to your website. The listing starts on the day the payment arrives.

Write to [mail@versatiles.org](mailto:mail@versatiles.org?subject=Sponsoring%20by%20invoice) with:

- the amount you have in mind, in euros or dollars
- your company's name and billing address, and your VAT ID if you have one
- a square logo, ideally as SVG, and the page it should link to

Prices are net. VAT is added where it applies.`;

/** `$1,500` — thousands separated, no cents. */
function usd(dollars: number): string {
	return `$${dollars.toLocaleString('en-US')}`;
}

/** Label for the tally of sponsors who asked not to be named. */
const ANONYMOUS_TITLE = 'Anonymous';

/**
 * Provider marks for the call-to-action buttons, sized by the `.icon` rule in
 * `docs/assets/style/sponsor.less`. `currentColor` so they follow the button
 * text, and `aria-hidden` because the adjacent label already names the target.
 */
const GITHUB_ICON = `<svg class="icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 012-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8Z"/></svg>`;

const OPEN_COLLECTIVE_ICON = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M16.75 3.77a9.5 9.5 0 1 0 0 16.46"/><path d="M20.23 7.25a9.5 9.5 0 0 1 0 9.5"/></svg>`;

const HEART_ICON = `<svg class="icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="m8 14.25.345.666a.75.75 0 0 1-.69 0l-.008-.004-.018-.01a7.152 7.152 0 0 1-.31-.17 22.055 22.055 0 0 1-3.434-2.414C2.045 10.731 0 8.35 0 5.5 0 2.836 2.086 1 4.25 1 5.797 1 7.153 1.802 8 3.02 8.847 1.802 10.203 1 11.75 1 13.914 1 16 2.836 16 5.5c0 2.85-2.045 5.231-3.885 6.818a22.066 22.066 0 0 1-3.744 2.584l-.018.01-.006.003h-.002Z"/></svg>`;

const RECURRING_BUTTONS = `<a class="sponsor-btn sponsor-btn--github" href="https://github.com/sponsors/versatiles-org" rel="noopener" target="_blank">${GITHUB_ICON}Sponsor on GitHub</a>
	<a class="sponsor-btn sponsor-btn--oc" href="https://opencollective.com/versatiles" rel="noopener" target="_blank">${OPEN_COLLECTIVE_ICON}Sponsor on Open Collective</a>`;

/** Sponsor call-to-action buttons, styled by `docs/assets/style/sponsor.less`. */
const SPONSOR_BUTTONS = `<div id="sponsor-buttons">
	${RECURRING_BUTTONS}
</div>`;

/**
 * The payment marks on the Stripe button, drawn by `docs/assets/payment-methods.svg`
 * as a mask so they take the button's text colour. Only methods the Stripe
 * checkout actually offers belong here. Exported so the start page, which has
 * its own copy of the buttons, can be tested against the same markup.
 */
export const PAYMENT_METHODS = `<span class="sponsor-btn__methods" role="img" aria-label="Apple Pay, Google Pay, PayPal, Visa, Mastercard, SEPA"></span>`;

/**
 * The sponsorships plus the one-off donation. `client_reference_id` tells this
 * page's Stripe donations apart from the start page's `versatiles-startpage`.
 */
const DONATE_BUTTONS = `<div id="sponsor-buttons">
	${RECURRING_BUTTONS}
	<a class="sponsor-btn sponsor-btn--donate" href="https://donate.stripe.com/00w6oJ3EMfca6J35Jb1ck00?client_reference_id=versatiles-donate" rel="noopener" target="_blank">${HEART_ICON}Donate${PAYMENT_METHODS}</a>
</div>`;

/**
 * Shown above the graphic and the name lists, but only when somebody is
 * actually listed — on the bootstrap page it would be thanking nobody.
 */
const THANK_YOU =
	'These wonderful people and organizations keep VersaTiles going — **thank you!** 💚';

const GENERATED_NOTICE =
	'<sub>Generated automatically with [SponsorKit](https://github.com/antfu-collective/sponsorkit).</sub>';

const EMPTY_STATE =
	'_No sponsors yet — [become the first](https://github.com/sponsors/versatiles-org)!_';

/**
 * Bucket sponsors into tiers, highest tier first. Each sponsor lands in the
 * highest tier whose threshold they meet; non-positive amounts are dropped.
 */
export function groupByTier(sponsors: SponsorEntry[], tiers: SponsorTier[]): SponsorTierGroup[] {
	const groups: SponsorTierGroup[] = [...tiers]
		.sort((a, b) => b.minMonthlyDollars - a.minMonthlyDollars)
		.map((tier) => ({ tier, sponsors: [] as SponsorEntry[] }));

	// Sponsors below every threshold fall back to the lowest tier. With no tiers
	// configured there is no such fallback, and nowhere to put anyone.
	const lowest = groups.at(-1);
	if (!lowest) return groups;

	for (const sponsor of sponsors) {
		if (sponsor.monthlyDollars <= 0) continue;
		const group =
			groups.find((g) => sponsor.monthlyDollars >= g.tier.minMonthlyDollars) ?? lowest;
		group.sponsors.push(sponsor);
	}

	return groups;
}

/**
 * Aggregate income figures derived from the sponsor list.
 *
 * Deliberately keeps recurring and one-time money apart: a one-time gift is
 * shown at a monthly tier, but it is not a monthly rate the project can plan on.
 */
export interface SponsorIncome {
	/** Sum of the recurring pledges, USD/month — the only genuine per-month rate. */
	recurringMonthlyDollars: number;
	/** How many sponsors make up `recurringMonthlyDollars`. */
	recurringCount: number;
	/** One-time money behind the listings still running, USD — a total, not a rate. */
	oneTimeDollars: number;
	/** How many sponsors make up `oneTimeDollars`. */
	oneTimeCount: number;
}

/**
 * Split the sponsor list into recurring monthly income and one-time money.
 *
 * Sponsors not shown (non-positive `monthlyDollars`) are dropped, matching
 * {@link groupByTier}, so the figures always describe the sponsors on the page.
 * A sponsor with both a pledge and a gift counts towards both figures.
 *
 * Caveats worth remembering before quoting these numbers:
 *   - They are gross. Payment and fiscal-host fees are not deducted.
 *   - `oneTimeDollars` covers only gifts whose listing is still running, not
 *     everything ever received.
 */
export function summarizeIncome(sponsors: SponsorEntry[]): SponsorIncome {
	const income: SponsorIncome = {
		recurringMonthlyDollars: 0,
		recurringCount: 0,
		oneTimeDollars: 0,
		oneTimeCount: 0,
	};

	for (const sponsor of sponsors) {
		if (sponsor.monthlyDollars <= 0) continue;
		if (sponsor.recurringDollars > 0) {
			income.recurringMonthlyDollars += sponsor.recurringDollars;
			income.recurringCount++;
		}
		if (sponsor.oneTimeDollars > 0) {
			income.oneTimeDollars += sponsor.oneTimeDollars;
			income.oneTimeCount++;
		}
	}

	return income;
}

/** `1 sponsor` / `3 sponsors`. */
function plural(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Markdown summary of {@link summarizeIncome}, or an empty string when there is
 * nothing to report (so callers can drop the line entirely).
 *
 * Progress is shown against the nearest target still ahead, so the page reports
 * the next milestone rather than a discouraging fraction of the final one. Only
 * recurring income counts towards it — one-time money is not a monthly rate, so
 * folding it in would overstate what the project can rely on.
 */
export function renderIncomeSummary(income: SponsorIncome): string {
	const servers = usd(FUNDING_GOALS.servers);
	const maintenance = usd(FUNDING_GOALS.maintenance);
	const sentences: string[] = [];
	const recurring = income.recurringMonthlyDollars;
	const received = `VersaTiles currently receives **${usd(recurring)}/month** from ${plural(
		income.recurringCount,
		'recurring sponsor',
	)}`;

	if (recurring <= 0) {
		sentences.push(
			`VersaTiles has no recurring sponsors yet — help us reach the **${servers}/month** our infrastructure costs.`,
		);
	} else if (recurring < FUNDING_GOALS.servers) {
		sentences.push(
			`${received} — **${Math.round(
				(recurring / FUNDING_GOALS.servers) * 100,
			)}%** of the **${servers}/month** our infrastructure costs.`,
		);
	} else if (recurring < FUNDING_GOALS.maintenance) {
		sentences.push(
			`${received} — **${Math.round(
				(recurring / FUNDING_GOALS.maintenance) * 100,
			)}%** of the **${maintenance}/month** that would also pay for one dedicated maintenance day per week.`,
		);
	} else {
		sentences.push(
			`${received}, covering infrastructure and one dedicated maintenance day per week — thank you!`,
		);
	}

	if (income.oneTimeDollars > 0) {
		sentences.push(
			`Another **${usd(income.oneTimeDollars)}** arrived as ${plural(
				income.oneTimeCount,
				'one-time contribution',
			)}.`,
		);
	}

	return sentences.join(' ');
}

/**
 * The funding meter: recurring income against the next goal, as HTML. Like
 * {@link renderIncomeSummary}, it measures against the nearest goal still ahead
 * and leaves one-time money out.
 */
export function renderFundingGoal(income: Pick<SponsorIncome, 'recurringMonthlyDollars'>): string {
	const recurring = Math.max(0, income.recurringMonthlyDollars);
	const { servers, maintenance } = FUNDING_GOALS;
	const goal = recurring < servers ? servers : maintenance;
	const reached = recurring >= goal;
	const share = Math.min(recurring / goal, 1);
	// Never round up to a goal not yet reached, or down to nothing when there is income.
	const percent = reached
		? 100
		: recurring > 0
			? Math.min(Math.max(Math.round(share * 100), 1), 99)
			: 0;

	let note: string;
	if (reached) {
		note = 'Infrastructure and one dedicated maintenance day per week are covered. Thank you!';
	} else if (goal === servers) {
		note = `${percent}% of our infrastructure costs. After that, ${usd(maintenance)}/month would also pay for one dedicated maintenance day per week.`;
	} else {
		note = `${percent}% of what infrastructure and one dedicated maintenance day per week cost.`;
	}

	const fill =
		recurring > 0
			? `<div class="funding-goal__fill" style="width:${(share * 100).toFixed(2)}%"></div>`
			: '';
	const amounts = `${usd(recurring)} of ${usd(goal)} a month`;

	return `<figure class="funding-goal">
	<figcaption class="funding-goal__headline"><strong>${usd(recurring)}</strong> of ${usd(goal)} a month</figcaption>
	<div class="funding-goal__track" role="meter" aria-label="Monthly sponsorship income" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${Math.min(recurring, goal)}" aria-valuetext="${amounts}">${fill}</div>
	<div class="funding-goal__note">${note}</div>
</figure>`;
}

/** Escape text for HTML content and double-quoted attributes. */
function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}

/**
 * Render sponsors as one comma-separated run of linked names.
 *
 * Links are HTML rather than Markdown, because Markdown links cannot carry the
 * {@link SPONSOR_LINK_REL} that marks them as paid.
 */
export function renderSponsorLinks(sponsors: SponsorEntry[]): string {
	return sponsors
		.map((s) =>
			s.link
				? `<a href="${escapeHtml(s.link)}" rel="${SPONSOR_LINK_REL}">${escapeHtml(s.name)}</a>`
				: escapeHtml(s.name),
		)
		.join(', ');
}

/** An entry of the generated `sponsors.json`, whose avatars are small WebP images. */
export type ListedSponsorship = RawSponsorship & {
	sponsor: { avatarBuffer?: { data: number[] } };
};

/**
 * Render the sponsors as avatars with names, larger the higher the tier, for the front page.
 * The other pages and the READMEs use SponsorKit's graphic.
 *
 * The avatars are embedded, so that visitors load nothing from GitHub or Open Collective.
 * Names and links follow the same rules as everywhere else, see {@link toSponsorEntry}.
 */
export function renderSponsorWall(sponsorships: ListedSponsorship[]): string {
	const avatars = new Map<SponsorEntry, string>();
	for (const sponsorship of sponsorships) {
		if (!meetsMinimum(sponsorship) || !isNameable(sponsorship)) continue;
		const bytes = sponsorship.sponsor.avatarBuffer?.data;
		const image = bytes
			? `<img src="data:image/webp;base64,${Buffer.from(bytes).toString('base64')}" alt="">`
			: '';
		avatars.set(toSponsorEntry(sponsorship), image);
	}
	const sponsors = [...avatars.keys()].sort((a, b) => b.monthlyDollars - a.monthlyDollars);

	return groupByTier(sponsors, SPONSOR_TIERS)
		.filter((group) => group.sponsors.length > 0)
		.map(({ tier, sponsors }) => {
			const items = sponsors.map((s) => {
				const content = `${avatars.get(s)}<span>${escapeHtml(s.name)}</span>`;
				return s.link
					? `<a class="sponsor" href="${escapeHtml(s.link)}" rel="${SPONSOR_LINK_REL}">${content}</a>`
					: `<div class="sponsor">${content}</div>`;
			});
			return `<div class="sponsor-tier sponsor-tier--${tier.title.toLowerCase()}" role="group" aria-label="${tier.title}">
${items.join('\n')}
</div>`;
		})
		.join('\n');
}

/**
 * Render one line per non-empty tier, highest first, then a tally of anonymous
 * sponsors — each a bold title followed by the sponsors' names.
 *
 * A line per tier rather than a heading and a bullet list: with a handful of
 * names per tier the headings dominated the page, and the graphic above already
 * carries the visual weight.
 *
 * One-time givers sit in the tiers like everyone else: `monthlyDollars` is the
 * tier their gift pays for this month (see `./gifts.ts`).
 *
 * Anonymous sponsors are counted rather than named. Without that tally the page
 * contradicts itself: the income sentence counts everyone, so it would claim
 * more sponsors than the lines below it name.
 */
export function renderTierLines(sponsors: SponsorEntry[], tiers: SponsorTier[]): string {
	const line = (title: string, group: SponsorEntry[]) =>
		`**${title}:** ${renderSponsorLinks(group)}`;

	const lines = groupByTier(
		sponsors.filter((s) => !s.isAnonymous),
		tiers,
	)
		.filter((g) => g.sponsors.length > 0)
		.map((g) => line(g.tier.title, g.sponsors));

	const anonymous = sponsors.filter((s) => s.isAnonymous && s.monthlyDollars > 0).length;
	if (anonymous > 0) {
		lines.push(
			`**${ANONYMOUS_TITLE}:** ${plural(anonymous, 'sponsor')} who asked not to be named`,
		);
	}

	// Blank lines between: each tier becomes its own paragraph, rather than
	// Markdown running them all together into one.
	return lines.length > 0 ? lines.join('\n\n') : EMPTY_STATE;
}

/**
 * The tiers with what each sponsor gets, then the one-time rule and the Stripe
 * note. The table is HTML with its own class, styled in `sponsor.less`; the
 * Markdown table had no room between its columns. The heading carries
 * `id="tiers"` so the donate page can link here; the Markdown renderer gives
 * headings no id of its own.
 */
export function renderTierTable(tiers = SPONSOR_TIERS): string {
	const rows = [...tiers]
		.sort((a, b) => a.minMonthlyDollars - b.minMonthlyDollars)
		.map(
			(t) =>
				`\t\t<tr><th scope="row">${escapeHtml(t.title)}</th><td>${tierStart(t)}</td><td>${escapeHtml(t.perks)}</td></tr>`,
		);
	return `<h2 id="tiers">How we thank sponsors</h2>

<table class="sponsor-tiers">
	<thead><tr><th scope="col">Tier</th><th scope="col">From</th><th scope="col">You get</th></tr></thead>
	<tbody>
${rows.join('\n')}
	</tbody>
</table>

**One-time gifts:** ${ONE_TIME_RULE}

${stripeNote('<a href="/donate/">Donate button</a>')}`;
}

/**
 * Build the full https://versatiles.org/sponsors/ page (with YAML front matter
 * so the CMS renders it with the site template).
 *
 * The `<!-- sponsors-svg -->` placeholder is swapped for the contents of the
 * generated `docs/sponsors/sponsors.svg` at build time. The graphic is inlined
 * rather than referenced with an `img` element so that the per-sponsor links
 * SponsorKit puts inside it are actually clickable — see `./inlineSvg.ts`.
 *
 * @param incomeOf Income figures for the headline sentence. Defaults to the
 * sponsors being listed, but the caller can pass a wider total — the site
 * counts private sponsors' money while leaving them unnamed.
 */
export function renderSponsorsPage(
	sponsors: SponsorEntry[],
	tiers = SPONSOR_TIERS,
	incomeOf = summarizeIncome(sponsors),
): string {
	const sections = renderTierLines(sponsors, tiers);
	const income = renderIncomeSummary(incomeOf);
	const thanks = sponsors.some((s) => s.monthlyDollars > 0) ? THANK_YOU : '';
	return `---
title: VersaTiles - Sponsors
description: The individuals and organizations who support VersaTiles.
menuEntry: Sponsors
githubLink: https://github.com/versatiles-org/versatiles-org.github.io/blob/main/sponsor.config.ts
---

# Sponsors

VersaTiles is free and self-hostable — but not free to run. ${GOAL_TEXT} Every
contribution goes towards those numbers.

${income}

<!-- funding-goal -->

${SPONSOR_BUTTONS}

${INVOICE_HINT}

${thanks}

<div class="sponsor-logos">
	<!-- sponsors-svg -->
</div>

${sections}

${renderTierTable(tiers)}

${INVOICE_SECTION}

${GENERATED_NOTICE}
`;
}

/**
 * The body of https://versatiles.org/donate/, the page the free tools link to.
 *
 * Unlike `/sponsors/`, which SponsorKit generates at deploy time, this page is
 * always built. A checkout without sponsor data just has no funding meter.
 */
export function renderDonatePage(): string {
	return `<h1>Support VersaTiles</h1>

<p>The maps, tools and downloads of VersaTiles are free and open source, but running them isn't free. ${GOAL_TEXT}</p>

<p>If VersaTiles is useful to you, please chip in. Monthly support helps most because we can plan around it, but a one-off donation is welcome too.</p>

<!-- funding-goal -->

${DONATE_BUTTONS}

${INVOICE_HINT}

<p>Thank you! Sponsors on GitHub, on Open Collective or by invoice are thanked on the <a href="/sponsors/">sponsors page</a>: from ${usd(MIN_SPONSOR_DOLLARS)} a month by name, from ${usd(MIN_LINK_DOLLARS)} with a link to their website, and from ${usd(README_MIN_DOLLARS)} also in the READMEs of our core repositories. One-time gifts count too: each month, a gift pays for the highest tier it still covers. <a href="/sponsors/#tiers">All tiers</a></p>

<p>${stripeNote('Donate button')}</p>
`;
}
