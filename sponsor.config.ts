/**
 * SponsorKit configuration for VersaTiles — the single source of truth for
 * sponsor assets. Every consumer (this website, the core repositories' READMEs,
 * the GitHub organization page) reads from the files generated here.
 *
 * Providers:
 *   - GitHub Sponsors  → https://github.com/sponsors/versatiles-org
 *   - Open Collective  → https://opencollective.com/versatiles
 *   - Direct sponsors, paid by invoice → src/sponsors/direct.ts
 *
 * Generated fresh on every deploy and never committed to git — the CI build
 * runs SponsorKit before `npm run build` so the assets are baked into the
 * GitHub Pages artifact (see `.github/workflows/gh-release.yml`). Outputs, all
 * served under https://versatiles.org/sponsors/:
 *   - docs/sponsors/sponsors.svg   → every sponsor; inlined on /donate/
 *   - docs/sponsors/sponsors.png   → the same as PNG
 *   - docs/sponsors/sponsors-readme.png → only sponsors from README_MIN_DOLLARS
 *                                     a month, for the core repositories' READMEs
 *                                     and the GitHub organization page. PNG
 *                                     because GitHub's camo image proxy renders
 *                                     it reliably, inline SVG often not. The
 *                                     matching .svg is written too.
 *   - docs/sponsors/sponsors.json  → machine-readable list; the start page draws
 *                                     its sponsors from it
 *   - docs/sponsors/section.fragment → thanks and names; the CMS renders them
 *                                     into /donate/
 *   - docs/sponsors/income.json    → recurring vs one-time totals, gross
 *
 * Links — only sponsors from MIN_LINK_DOLLARS a month are linked, in the
 * graphics and in the name list alike (see `isLinkable` in render.ts).
 *
 * Tiers — higher tier ⇒ larger logo ⇒ more prominent placement:
 *   Supporter  $5    (entry / catch-all base tier)
 *   Backer     $25
 *   Sustainer  $100
 *   Partner    $500
 *
 * The tier thresholds and all Markdown rendering live in the unit-tested
 * `src/sponsors/render.ts`; this file only wires SponsorKit to them.
 *
 * Data — our own provider (`src/sponsors/provider.ts`) fetches GitHub and Open
 * Collective, adds the direct sponsors, merges each sponsor across all of them
 * and applies the one-time gift
 * rule (`src/sponsors/gifts.ts`). SponsorKit gets one clean entry per sponsor,
 * whose `monthlyDollars` is the tier to show, and only draws. So none of
 * SponsorKit's own proration, past-sponsor or merge options are used here.
 *
 * Currency — everything downstream assumes USD. GitHub reports dollars by
 * construction; the provider refuses Open Collective amounts in any other
 * currency rather than mislabel them.
 *
 * Credentials come from the environment (never commit them). See the workflow:
 *   SPONSORKIT_GITHUB_TOKEN, SPONSORKIT_OPENCOLLECTIVE_KEY
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { defineConfig, partitionTiers, tierPresets } from 'sponsorkit';
import type { SponsorkitConfig, Sponsorship, SvgComposer, Tier } from 'sponsorkit';
import {
	isLinkable,
	isNameable,
	meetsMinimum,
	README_MIN_DOLLARS,
	renderSponsorsSection,
	SPONSOR_TIERS,
	summarizeIncome,
	toSponsorEntry,
} from './src/sponsors/render.ts';
import { versatilesProvider } from './src/sponsors/provider.ts';

/**
 * How many characters of a sponsor's name the graphic shows.
 *
 * SponsorKit's stock presets clip hard: `small` renders no name at all, and
 * `medium` cuts at 10 characters — which turned "mapforge-org" into "mapforg..."
 * and "simon-jonathan" into "simon-j...". A name containing a space is cut to
 * its first word instead, so "Roman Plessl" rendered as "Roman".
 *
 * 16 fits every name we currently have; the longest, "Guido Gallenkamp", is
 * exactly 16. Longer names still get an ellipsis — that is unavoidable in a
 * fixed grid — but no one is mangled at today's sizes.
 */
const NAME = { maxLength: 16 };

/**
 * Pair each tier with a render preset. Avatar size is the whole prominence
 * signal, so it descends strictly with the tier:
 *
 *   Partner 90 › Sustainer 70 › Backer 50 › Supporter 35
 *
 * One-time gifts are drawn in the tier they pay for this month. Partner stays
 * out of their reach (see `src/sponsors/gifts.ts`).
 *
 * Box widths are about names, not prominence: names render at 12px (see
 * `svgInlineCSS`), averaging roughly 6.6px per character, so a 16-character name
 * needs about 105px whatever the avatar size. The two smallest presets also need
 * an explicit `boxHeight` — their stock values leave no room under the avatar for
 * a name line, which sits at `avatarSize + 18`.
 *
 * SponsorKit requires exactly one tier without `monthlyDollars` (the base tier);
 * our "Supporter" tier at threshold 0 fills that role.
 */
const PRESET_BY_TITLE: Record<string, Tier['preset']> = {
	Partner: { ...tierPresets.xl, boxWidth: 130, name: NAME },
	Sustainer: { ...tierPresets.large, boxWidth: 115, name: NAME },
	Backer: { ...tierPresets.medium, boxWidth: 110, name: NAME },
	Supporter: { ...tierPresets.small, boxWidth: 110, boxHeight: 64, name: NAME },
};

/** The canonical tiers, each with its render preset. */
const tiers: Tier[] = SPONSOR_TIERS.map((tier) => {
	// `PRESET_BY_TITLE` is keyed by tier title, so renaming a tier in
	// `SPONSOR_TIERS` without renaming the key here would leave the preset
	// undefined — and SponsorKit quietly falls back to `tierPresets.base`,
	// which has no `name`, dropping that tier's names from the graphic. Fail
	// loudly instead of shipping a silently degraded image.
	const preset = PRESET_BY_TITLE[tier.title];
	if (!preset) throw new Error(`No render preset for tier "${tier.title}"`);
	return {
		title: tier.title,
		monthlyDollars: tier.minMonthlyDollars === 0 ? undefined : tier.minMonthlyDollars,
		preset,
	};
});

/**
 * Draws the README graphic: SponsorKit's own tier layout, plus an invitation
 * when nobody reaches README_MIN_DOLLARS. Without it the image would be an
 * empty strip under the "Sponsors" heading of five READMEs.
 *
 * SponsorKit does not export its tier composer, so the loop below repeats it:
 * the same spans, titles and grids as `tiersComposer` in SponsorKit's
 * `renders/tiers.ts`.
 */
async function composeReadmeGraphic(
	composer: SvgComposer,
	sponsors: Sponsorship[],
	config: SponsorkitConfig,
): Promise<void> {
	composer.addSpan(config.padding?.top ?? 20);
	if (sponsors.length === 0) {
		composer
			.addSpan(20)
			.addTitle('Become a sponsor')
			.addSpan(5)
			.addText('versatiles.org/donate')
			.addSpan(10);
	} else {
		for (const { tier, sponsors: group } of partitionTiers(
			sponsors,
			config.tiers ?? [],
			config.includePastSponsors,
		)) {
			if (!group.length || !tier.preset?.avatar.size) continue;
			composer.addSpan(tier.padding?.top ?? 20);
			if (tier.title) composer.addTitle(tier.title).addSpan(5);
			await composer.addSponsorGrid(group, tier.preset);
			composer.addSpan(tier.padding?.bottom ?? 10);
		}
	}
	composer.addSpan(config.padding?.bottom ?? 20);
}

export default defineConfig({
	// --- Data (tokens/keys are read from the environment) ---
	// Our provider reads these accounts; SponsorKit's own providers are not used.
	providers: [versatilesProvider],
	github: {
		login: 'versatiles-org',
		type: 'organization',
	},
	opencollective: {
		slug: 'versatiles',
	},

	// --- Output ---
	// Written under `docs/` so the build publishes them to versatiles.org/sponsors/.
	outputDir: 'docs/sponsors',
	// No 'json': `onSponsorsReady` writes sponsors.json itself, from the list
	// before `onBeforeRenderer` strips links.
	formats: ['svg', 'png'],

	// Two graphics from the same data. Each render inherits every option below
	// (tiers, width, onBeforeRenderer, CSS) and overrides only what it lists.
	renders: [
		{ name: 'sponsors' },
		{
			name: 'sponsors-readme',
			// One-time gifts count too, at the tier they pay for this month.
			filter: (s) => s.monthlyDollars >= README_MIN_DOLLARS,
			customComposer: composeReadmeGraphic,
		},
	],

	// --- Rendering ---
	renderer: 'tiers',
	width: 800,
	tiers,

	/**
	 * Drop the link of everyone below MIN_LINK_DOLLARS a month and of Open
	 * Collective's throwaway guest slugs. SponsorKit omits the `href` entirely
	 * when neither URL is set, so the avatar is no link at all.
	 *
	 * Returns new objects rather than mutating: the array SponsorKit hands us is
	 * a shallow copy, so editing a sponsor in place would change it everywhere.
	 */
	onBeforeRenderer: (sponsors: Sponsorship[]) =>
		sponsors.map((s) =>
			isLinkable(s)
				? s
				: { ...s, sponsor: { ...s.sponsor, websiteUrl: undefined, linkUrl: undefined } },
		),

	// SponsorKit's default stylesheet, with names dropped to 12px so a
	// 16-character name fits the box widths above. Everything else is its
	// default verbatim. The website strips this block when it inlines the SVG
	// and restyles it from `sponsor.less`; this is what the READMEs get.
	svgInlineCSS: `
text {
  font-weight: 300;
  font-size: 14px;
  fill: #777777;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, 'Open Sans', 'Helvetica Neue', sans-serif;
}
.sponsorkit-link {
  cursor: pointer;
}
.sponsorkit-name {
  font-size: 12px;
}
.sponsorkit-tier-title {
  font-weight: 500;
  font-size: 20px;
}
`,

	/**
	 * After all sponsors are fetched and merged, write the Markdown and income
	 * outputs, then hand back the list SponsorKit should render.
	 *
	 * Runs before the SVG/PNG/JSON are produced, so returning the filtered list
	 * is what keeps every output of a run describing the same sponsors.
	 */
	onSponsorsReady(sponsors: Sponsorship[]) {
		// `meetsMinimum` drops pledges under $5, mostly SEO spam — see render.ts.
		const active = sponsors.filter(meetsMinimum);
		const listed = active.filter(isNameable);

		// Every live sponsor, private ones flagged `isAnonymous` rather than
		// dropped: they are counted in the income totals and tallied at the foot
		// of the lists, but never named. See `summarizeIncome` for what the
		// figures do and don't cover.
		const entries = active.map(toSponsorEntry);
		const income = summarizeIncome(entries);
		writeFileSync(
			resolve(process.cwd(), 'docs/sponsors/section.fragment'),
			renderSponsorsSection(entries, SPONSOR_TIERS, income),
		);

		// Written here rather than via `formats`, so it lists sponsors as the
		// provider made them, with `raw` (pledge and gift amounts) and before
		// `onBeforeRenderer` drops links. Avatars are already resolved by this
		// point, and the 2-space indent matches what SponsorKit used to emit.
		writeFileSync(
			resolve(process.cwd(), 'docs/sponsors/sponsors.json'),
			JSON.stringify(listed, null, 2),
		);

		writeFileSync(
			resolve(process.cwd(), 'docs/sponsors/income.json'),
			`${JSON.stringify(income, null, '\t')}\n`,
		);
		console.log(
			`[sponsors] ${listed.length} listed of ${sponsors.length} fetched — ` +
				`$${income.recurringMonthlyDollars}/month recurring (${income.recurringCount}), ` +
				`$${income.oneTimeDollars} one-time (${income.oneTimeCount})`,
		);

		// Returning the filtered list replaces the one SponsorKit renders, so the
		// SVG, PNG, JSON and Markdown all describe exactly the same sponsors.
		return listed;
	},
});
