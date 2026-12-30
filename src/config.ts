import type { MenuEntry } from 'cheerio_cms';

/**
 * Central configuration for the VersaTiles.org static site generator.
 */

export const config: {
	baseUrl: string;
	githubOrg: string;
	githubRepo: string;
	githubBranch: string;
	docsDir: string;
	distDir: string;
	devServerPort: number;
	menu: MenuEntry[];
	assetExtensions: RegExp;
	cssSourceFiles: string[];
	cssOutputFile: string;
	clientScripts: Record<string, string>;
	cardsYamlFile: string;
	cardImagesSrcDir: string;
	cardImagesDstDir: string;
	sponsorsSvgFile: string;
	sponsorsSectionFile: string;
	sponsorsListFile: string;
	sponsorsIncomeFile: string;
} = {
	/** Base URL for the website (used for canonical URLs) */
	baseUrl: 'https://versatiles.org',

	/** GitHub organization URL */
	githubOrg: 'https://github.com/versatiles-org/',

	/** Repository for the main website (used for "Edit on GitHub" links) */
	githubRepo: 'https://github.com/versatiles-org/versatiles-org.github.io',

	/** Branch name for GitHub edit links */
	githubBranch: 'main',

	/** Source directory for documentation/content */
	docsDir: 'docs',

	/** Output directory for built site */
	distDir: 'dist',

	/** Development server port */
	devServerPort: 8080,

	/** Main navigation menu entries */
	menu: [
		{ title: 'Overview', url: 'https://versatiles.org/' },
		{ title: 'Showcase', url: 'https://versatiles.org/showcases/' },
		{ title: 'Playground', url: 'https://versatiles.org/playground/' },
		{ title: 'Tools', url: 'https://versatiles.org/tools/' },
		{ title: 'Download', url: 'https://download.versatiles.org/' },
		{ title: 'Docs', url: 'https://docs.versatiles.org/' },
	],

	/** File extensions for assets to copy */
	assetExtensions: /\.(png|jpg|jpeg|gif|svg|webp|ico?|txt|json)$/i,

	/** LESS/CSS source files to compile (relative to docs directory) */
	cssSourceFiles: [
		'assets/style/main.less',
		'assets/style/menu.less',
		'assets/style/hero.less',
		'assets/style/roadmap.less',
		'assets/style/tasks.less',
		'assets/style/cards.less',
		'assets/style/sponsor.less',
		'assets/style/tile-clock.less',
		'assets/style/folds.less',
		'assets/style/prose.less',
		// Last: print rules have to win against everything above them.
		'assets/style/print.less',
	],

	/** Output CSS file (relative to dist directory) */
	cssOutputFile: 'assets/style.css',

	/** Scripts for the browser: output file (relative to dist) and its TypeScript source */
	clientScripts: { 'assets/tile-clock.js': 'src/tile-clock/clock.ts' },

	/** Discovery cards data file (relative to docs directory) */
	cardsYamlFile: 'cards.yaml',

	/** Source directory for card thumbnail PNGs (relative to docs directory) */
	cardImagesSrcDir: 'assets/cards',

	/** Output directory for processed WebP thumbnails (relative to dist directory) */
	cardImagesDstDir: 'assets/cards',

	/**
	 * SponsorKit's generated sponsor graphic (relative to docs directory).
	 *
	 * Inlined into the `<!-- sponsors-svg -->` placeholder on the donate page,
	 * and also copied to dist as a normal asset because the org READMEs embed it
	 * by URL. Generated at deploy time, so it is absent on a fresh checkout.
	 */
	sponsorsSvgFile: 'sponsors/sponsors.svg',

	/**
	 * The thanks and the names of all sponsors as Markdown (relative to docs directory),
	 * rendered into the `<!-- sponsors-section -->` placeholder on the donate page. Not
	 * `.md`, so it doesn't become a page of its own. Also generated at deploy time.
	 */
	sponsorsSectionFile: 'sponsors/section.fragment',

	/**
	 * The list of sponsors with their avatars (relative to docs directory), rendered into the
	 * `<!-- sponsor-wall -->` placeholder on the front page. Also generated at deploy time.
	 */
	sponsorsListFile: 'sponsors/sponsors.json',

	/**
	 * SponsorKit's income totals (relative to docs directory), rendered as the funding
	 * meter into the `<!-- funding-goal -->` placeholder. Also generated at deploy time.
	 */
	sponsorsIncomeFile: 'sponsors/income.json',
};
