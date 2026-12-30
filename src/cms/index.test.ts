import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../config.ts';
import CMS, { canonicalUrl, renderSitemap } from './index.ts';
import { walkFiles } from './walk.ts';

describe('CMS builds site structure', () => {
	let srcPath: string;
	let dstPath: string;

	beforeAll(() => {
		// Use temp directories to avoid polluting project root
		srcPath = mkdtempSync(join(tmpdir(), 'cms_test_src_'));
		dstPath = mkdtempSync(join(tmpdir(), 'cms_test_dst_'));

		// Arrange
		mkdirSync(join(srcPath, 'assets/style'), { recursive: true });
		// Drive this off the config so a new stylesheet does not break the test.
		for (const file of config.cssSourceFiles) {
			writeFileSync(join(srcPath, file), 'body{}');
		}
		writeFileSync(join(srcPath, 'assets/style/ignore.png'), '');
		writeFileSync(join(srcPath, 'assets/logo.png'), 'PNGDATA');
		writeFileSync(
			join(srcPath, 'test.md'),
			[
				'---',
				'title: Test Title',
				'description: Test Desc',
				'menuEntry: test',
				'---',
				'Hello World!',
			].join('\n'),
		);
		writeFileSync(
			join(srcPath, 'german.md'),
			[
				'---',
				'title: Deutscher Titel',
				'description: Deutsche Beschreibung',
				'menuEntry: test',
				'lang: de',
				'layout: prose',
				'---',
				'Hallo Welt!',
			].join('\n'),
		);
		// A plain HTML page without front matter, like the satellite_demo redirect.
		mkdirSync(join(srcPath, 'redirect'));
		writeFileSync(join(srcPath, 'redirect/index.html'), '<!DOCTYPE html><html></html>');
	});

	afterAll(() => {
		// Cleanup temp directories
		rmSync(srcPath, { recursive: true });
		rmSync(dstPath, { recursive: true });
	});

	it('builds the site structure', async () => {
		const cms = new CMS(srcPath, dstPath);

		// Act
		await cms.build();

		// Assert
		expect(existsSync(join(dstPath, 'assets', 'logo.png'))).toBe(true);
		expect(existsSync(join(dstPath, 'assets', 'style.css'))).toBe(true);
		expect(existsSync(join(dstPath, 'test.html'))).toBe(true);

		const html = readFileSync(join(dstPath, 'test.html'), 'utf8');
		expect(html).toContain('<html lang="en">');
		expect(html).toContain('<title>Test Title</title>');
		expect(html).toContain('<meta name="description" content="Test Desc">');
		expect(html).toContain('<p>Hello World!</p>');

		// A page can override the template's language via front matter.
		const germanHtml = readFileSync(join(dstPath, 'german.html'), 'utf8');
		expect(germanHtml).toContain('<html lang="de">');
		expect(germanHtml).toContain('class="markdown-body prose"');

		// A page without a layout keeps the bare class.
		expect(html).toContain('class="markdown-body"');

		// Every page links to the social accounts, alongside the generated GitHub link.
		const footer = html.slice(html.indexOf('<footer'));
		expect(footer).toContain('href="https://mastodon.social/@VersaTiles"');
		expect(footer).toContain('href="https://bsky.app/profile/versatiles.bsky.social"');
		expect(footer).toContain('Improve this page on GitHub');

		// .less files should be removed
		for (const entry of walkFiles(join(dstPath, 'assets', 'style'))) {
			expect(entry.name.endsWith('.less')).toBe(false);
		}
	});

	it('lists the templated pages in sitemap.xml, but not plain HTML files', async () => {
		await new CMS(srcPath, dstPath).build();

		const sitemap = readFileSync(join(dstPath, 'sitemap.xml'), 'utf8');
		expect(sitemap).toContain('<loc>https://versatiles.org/test/</loc>');
		expect(sitemap).toContain('<loc>https://versatiles.org/german/</loc>');
		expect(sitemap).not.toContain('redirect');
	});

	it('fills the funding meter from the income file, or leaves it out without one', async () => {
		const page = ['---', 'title: T', 'description: D', 'menuEntry: x', '---'];
		writeFileSync(join(srcPath, 'goal.md'), [...page, '<!-- funding-goal -->'].join('\n'));

		await new CMS(srcPath, dstPath).build();
		expect(readFileSync(join(dstPath, 'goal.html'), 'utf8')).not.toContain('funding-goal');

		mkdirSync(join(srcPath, 'sponsors'), { recursive: true });
		writeFileSync(
			join(srcPath, config.sponsorsIncomeFile),
			JSON.stringify({ recurringMonthlyDollars: 42 }),
		);
		await new CMS(srcPath, dstPath).build();
		expect(readFileSync(join(dstPath, 'goal.html'), 'utf8')).toContain(
			'<strong>$42</strong> of $500 a month',
		);
	});

	it('fills in the sponsors section, with the graphic inside it', async () => {
		const page = ['---', 'title: T', 'description: D', 'menuEntry: x', '---'];
		writeFileSync(join(srcPath, 'who.md'), [...page, '<!-- sponsors-section -->'].join('\n'));
		mkdirSync(join(srcPath, 'sponsors'), { recursive: true });
		writeFileSync(
			join(srcPath, config.sponsorsSectionFile),
			'**Acme** gives $1 & more\n\n<div>\n\t<!-- sponsors-svg -->\n</div>\n',
		);
		writeFileSync(
			join(srcPath, config.sponsorsSvgFile),
			'<svg viewBox="0 0 1 1" width="1" height="1"></svg>',
		);

		await new CMS(srcPath, dstPath).build();

		const html = readFileSync(join(dstPath, 'who.html'), 'utf8');
		expect(html).toContain('<strong>Acme</strong> gives $1');
		expect(html).toContain('viewBox="0 0 1 1"');
		expect(html).not.toContain('<!-- sponsors-');
		// The section is no page of its own.
		expect(readFileSync(join(dstPath, 'sitemap.xml'), 'utf8')).not.toContain('sponsors');
	});

	it('marks the current page in the menu and wires up the toggle', async () => {
		const entry = config.menu[1];
		if (!entry) throw new Error('expected at least two menu entries');
		writeFileSync(
			join(srcPath, 'menu.md'),
			['---', 'title: T', 'description: D', `menuEntry: ${entry.title}`, '---', 'Hi'].join('\n'),
		);

		await new CMS(srcPath, dstPath).build();

		const html = readFileSync(join(dstPath, 'menu.html'), 'utf8');
		expect(html).toContain(
			`<li class="selected"><a aria-current="page" href="${entry.url}">${entry.title}</a></li>`,
		);
		expect(html.match(/aria-current=/g)).toHaveLength(1);
		expect(html).toContain('popovertarget="site-menu"');
		expect(html).toMatch(/<ul id="site-menu"[^>]* popover/);
	});
});

describe('canonicalUrl', () => {
	it('maps the root index to the bare domain', () => {
		expect(canonicalUrl('index.html')).toBe('https://versatiles.org/');
	});

	it('maps top-level pages to a trailing-slash path', () => {
		expect(canonicalUrl('playground.md')).toBe('https://versatiles.org/playground/');
		expect(canonicalUrl('tools.md')).toBe('https://versatiles.org/tools/');
	});

	it('drops the index segment of nested pages', () => {
		expect(canonicalUrl('sources/index.page.ts')).toBe('https://versatiles.org/sources/');
		expect(canonicalUrl('satellite_demo/index.html')).toBe(
			'https://versatiles.org/satellite_demo/',
		);
	});

	it('keeps nested non-index pages', () => {
		expect(canonicalUrl('guide/setup.md')).toBe('https://versatiles.org/guide/setup/');
	});
});

describe('renderSitemap', () => {
	it('sorts the URLs and escapes XML', () => {
		expect(renderSitemap(['https://versatiles.org/b/', 'https://versatiles.org/a/?x&y'])).toBe(
			'<?xml version="1.0" encoding="UTF-8"?>\n' +
				'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
				'\t<url><loc>https://versatiles.org/a/?x&amp;y</loc></url>\n' +
				'\t<url><loc>https://versatiles.org/b/</loc></url>\n' +
				'</urlset>\n',
		);
	});
});

describe('CMS error handling', () => {
	it('throws descriptive error for invalid markdown front matter', async () => {
		const srcPath = mkdtempSync(join(tmpdir(), 'cms_error_test_src_'));
		const dstPath = mkdtempSync(join(tmpdir(), 'cms_error_test_dst_'));

		try {
			// Create required LESS files and an asset (to ensure assets dir is created)
			mkdirSync(join(srcPath, 'assets/style'), { recursive: true });
			// Drive this off the config so a new stylesheet does not break the test.
			for (const file of config.cssSourceFiles) {
				writeFileSync(join(srcPath, file), 'body{}');
			}
			writeFileSync(join(srcPath, 'assets/logo.png'), 'PNG');

			// Create markdown file with missing required front matter (missing description and menuEntry)
			writeFileSync(
				join(srcPath, 'invalid.md'),
				['---', 'title: Only Title', '---', 'Content'].join('\n'),
			);

			const cms = new CMS(srcPath, dstPath);
			await expect(cms.build()).rejects.toThrow('Failed to process page');
		} finally {
			rmSync(srcPath, { recursive: true });
			rmSync(dstPath, { recursive: true });
		}
	});

	it('throws descriptive error for incomplete .html front matter', async () => {
		const srcPath = mkdtempSync(join(tmpdir(), 'cms_html_fm_test_src_'));
		const dstPath = mkdtempSync(join(tmpdir(), 'cms_html_fm_test_dst_'));

		try {
			mkdirSync(join(srcPath, 'assets/style'), { recursive: true });
			for (const file of config.cssSourceFiles) {
				writeFileSync(join(srcPath, file), 'body{}');
			}
			// An asset so copyAssets creates dist/assets/, which buildCSS writes into.
			writeFileSync(join(srcPath, 'assets/logo.png'), 'PNG');

			// Front matter present but missing description and menuEntry.
			writeFileSync(
				join(srcPath, 'page.html'),
				['---', 'title: Only Title', '---', '<p>Content</p>'].join('\n'),
			);

			const cms = new CMS(srcPath, dstPath);
			await expect(cms.build()).rejects.toThrow('Failed to process page');
		} finally {
			rmSync(srcPath, { recursive: true });
			rmSync(dstPath, { recursive: true });
		}
	});

	it('throws descriptive error for missing CSS source files', async () => {
		const srcPath = mkdtempSync(join(tmpdir(), 'cms_css_error_test_src_'));
		const dstPath = mkdtempSync(join(tmpdir(), 'cms_css_error_test_dst_'));

		try {
			// Create only some of the required LESS files (missing hero.less)
			mkdirSync(join(srcPath, 'assets/style'), { recursive: true });
			// Drive this off the config so a new stylesheet does not break the test.
			for (const file of config.cssSourceFiles) {
				writeFileSync(join(srcPath, file), 'body{}');
			}
			// Intentionally NOT creating hero.less

			const cms = new CMS(srcPath, dstPath);
			await expect(cms.build()).rejects.toThrow('Failed to build CSS');
		} finally {
			rmSync(srcPath, { recursive: true });
			rmSync(dstPath, { recursive: true });
		}
	});
});
