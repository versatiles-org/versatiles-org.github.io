/**
 * Renders the built site's menu and donation buttons in every browser engine Playwright
 * supports, then checks each engine against the design and compares the menu between them.
 *
 * Nothing is stored as a baseline: the screenshots are compared within one run, so
 * the checks do not depend on the fonts of the machine that first ran them.
 *
 * Run with `npm run test:browsers`, which builds the site first.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve } from 'node:path';
import {
	type Browser,
	type BrowserContextOptions,
	type BrowserType,
	chromium,
	devices,
	firefox,
	type Page,
	webkit,
} from 'playwright';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DIST = resolve(import.meta.dirname, '../../dist');
const ENGINES: Record<string, BrowserType> = { chromium, firefox, webkit };
const ENGINE_NAMES = Object.keys(ENGINES);

const COMPACT_WIDTHS = [320, 360, 430, 704];
const WIDE_WIDTHS = [705, 1024, 1440];

/** Largest allowed difference between engines, in CSS pixels. */
const BOX_TOLERANCE = 1;
/** Text is measured with each engine's own font rendering, and offsets add up along a row. */
const TEXT_TOLERANCE = 4;
/** Largest share of pixels that may differ between engines' screenshots. */
const SCREENSHOT_TOLERANCE = 0.02;

const MIME_TYPES: Record<string, string> = {
	'.css': 'text/css',
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.webp': 'image/webp',
};

let server: Server;
let origin: string;
const browsers = new Map<string, Browser>();

function browserFor(engine: string): Browser {
	const browser = browsers.get(engine);
	if (!browser) throw new Error(`Browser ${engine} is not running`);
	return browser;
}

beforeAll(async () => {
	if (!existsSync(join(DIST, 'playground.html'))) {
		throw new Error('dist/ is missing: run `npm run test:browsers`, which builds the site first');
	}
	server = createServer(async (request, response) => {
		const path = new URL(request.url ?? '/', 'http://localhost').pathname;
		try {
			const body = await readFile(join(DIST, path));
			response.writeHead(200, { 'content-type': MIME_TYPES[extname(path)] ?? 'text/plain' });
			response.end(body);
		} catch {
			response.writeHead(404);
			response.end();
		}
	});
	await new Promise<void>((done) => {
		server.listen(0, done);
	});
	origin = `http://localhost:${(server.address() as AddressInfo).port}`;

	await Promise.all(
		Object.entries(ENGINES).map(async ([name, type]) => {
			browsers.set(name, await type.launch());
		}),
	);
}, 60_000);

afterAll(async () => {
	// By now every check has run, so a browser that is slow to shut down on a busy CI
	// runner must not fail the run, and with it the deploy. It ends with the test process.
	const closed = Promise.all([...browsers.values()].map((browser) => browser.close()));
	const timedOut = new Promise<'timeout'>((done) => {
		setTimeout(() => done('timeout'), 20_000).unref();
	});
	if ((await Promise.race([closed, timedOut])) === 'timeout') {
		console.warn('A browser did not shut down within 20s; leaving it to the process exit.');
	}
	server?.close();
}, 30_000);

interface OpenOptions extends BrowserContextOptions {
	path?: string;
	/**
	 * Gives every engine the same font. The site asks for `sans-serif`, which on Linux
	 * resolves to different fonts per engine, and comparing those says nothing about the CSS.
	 */
	pinFont?: boolean;
	/** What tiles.versatiles.org/tile-stats.json answers. Without it, the request fails. */
	tileStats?: unknown;
}

/** Opens a page of the built site with outside requests blocked, then runs `use` on it. */
async function withPage<T>(
	engine: string,
	{ path = '/playground.html', pinFont = false, tileStats, ...options }: OpenOptions,
	use: (page: Page) => Promise<T>,
): Promise<T> {
	const context = await browserFor(engine).newContext({
		reducedMotion: 'reduce',
		viewport: { width: 360, height: 640 },
		...options,
	});
	try {
		const page = await context.newPage();
		await page.route(
			(url) => !url.href.startsWith(origin),
			(route) => route.abort(),
		);
		if (tileStats) {
			await page.route('https://tiles.versatiles.org/tile-stats.json', (route) =>
				route.fulfill({
					json: tileStats,
					headers: { 'access-control-allow-origin': '*' },
				}),
			);
		}
		await page.goto(origin + path, { waitUntil: 'load' });
		if (pinFont) {
			await page.addStyleTag({ content: 'body { font-family: Arial, "Liberation Sans"; }' });
		}
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		return await use(page);
	} finally {
		await context.close();
	}
}

const openFolds = (page: Page): Promise<void> =>
	page.locator('.fold').evaluateAll((folds) => {
		for (const fold of folds) fold.setAttribute('open', '');
	});

const isMenuOpen = (page: Page): Promise<boolean> =>
	page.locator('#site-menu').evaluate((menu) => menu.matches(':popover-open'));

/** Named boxes of the menu, as flat numbers, ready to compare between engines. */
function measureMenu(page: Page): Promise<Record<string, number>> {
	return page.evaluate(() => {
		const result: Record<string, number> = {};
		const add = (name: string, element: Element | null) => {
			if (!element) return;
			const box = element.getBoundingClientRect();
			result[`${name}.left`] = box.left;
			result[`${name}.top`] = box.top;
			result[`${name}.width`] = box.width;
			result[`${name}.height`] = box.height;
		};
		add('nav', document.querySelector('nav'));
		add('logo', document.querySelector('nav .logo img'));
		add('toggle', document.querySelector('.menu-toggle'));
		add('icon', document.querySelector('.menu-toggle svg'));
		add('menu', document.querySelector('#site-menu'));
		document.querySelectorAll('#site-menu a').forEach((link, index) => {
			add(`link${index}`, link);
		});
		return result;
	});
}

/** Fails naming every box on which the engines disagree by more than the tolerance. */
function expectSameMeasurements(measurements: Record<string, Record<string, number>>) {
	const [first] = Object.values(measurements);
	const disagreements = Object.keys(first ?? {}).flatMap((key) => {
		const values = Object.values(measurements).map((boxes) => boxes[key] ?? Number.NaN);
		// Box sizes that follow from the text, and positions in the row of links.
		const textDriven = /^(toggle|icon|link\d+)\.(left|width)$|^menu\.(left|width)$/.test(key);
		const tolerance = textDriven ? TEXT_TOLERANCE : BOX_TOLERANCE;
		return Math.max(...values) - Math.min(...values) <= tolerance
			? []
			: [`${key}: ${ENGINE_NAMES.map((name, i) => `${name}=${values[i]}`).join(', ')}`];
	});
	expect(disagreements).toEqual([]);
}

async function toPixels(png: Buffer, blur?: number) {
	const image = sharp(png).removeAlpha();
	if (blur) image.blur(blur);
	const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
	const at = (x: number, y: number): [number, number, number] => {
		const offset = (y * info.width + x) * 3;
		return [data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0];
	};
	return { data, width: info.width, height: info.height, at };
}

/**
 * The share of pixels that clearly differ. Engines smooth the edges of text differently,
 * so a light blur first keeps that out of the result while real shifts still show.
 */
async function differingShare(a: Buffer, b: Buffer): Promise<number> {
	const [one, two] = await Promise.all([toPixels(a, 2), toPixels(b, 2)]);
	expect([one.width, one.height]).toEqual([two.width, two.height]);
	let differing = 0;
	for (let y = 0; y < one.height; y++) {
		for (let x = 0; x < one.width; x++) {
			const [r1, g1, b1] = one.at(x, y);
			const [r2, g2, b2] = two.at(x, y);
			if (Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2) > 96) differing++;
		}
	}
	return differing / (one.width * one.height);
}

/** Runs one screenshot in every engine and compares them all with the first. */
async function expectSameScreenshots(shoot: (engine: string) => Promise<Buffer>) {
	const shots = await Promise.all(ENGINE_NAMES.map(shoot));
	const [reference, ...others] = shots;
	if (!reference) throw new Error('no screenshots');
	for (const other of others) {
		expect(await differingShare(reference, other)).toBeLessThanOrEqual(SCREENSHOT_TOLERANCE);
	}
}

describe.each(ENGINE_NAMES)('%s', (engine) => {
	describe.each(COMPACT_WIDTHS)('at %ipx wide', (width) => {
		const options = { viewport: { width, height: 640 } };

		it('shows only the logo and the button while closed', async () => {
			await withPage(engine, options, async (page) => {
				expect(await page.locator('.menu-toggle').isVisible()).toBe(true);
				expect(await page.locator('#site-menu').isVisible()).toBe(false);
				const box = await page.locator('.menu-toggle').boundingBox();
				expect(box?.height).toBeGreaterThanOrEqual(44);
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
			});
		});

		it('opens a sheet of three tiles across, two down and a GitHub row', async () => {
			await withPage(engine, options, async (page) => {
				await page.click('.menu-toggle');
				const tiles = await page.locator('#site-menu a').evaluateAll((links) =>
					links.map((link) => {
						const box = link.getBoundingClientRect();
						const range = document.createRange();
						range.selectNodeContents(link);
						const text = range.getBoundingClientRect();
						return {
							left: box.left,
							top: box.top,
							width: box.width,
							height: box.height,
							fits: link.scrollWidth <= link.clientWidth,
							centre: text.width > 0 ? text.left + text.width / 2 - box.left - box.width / 2 : 0,
						};
					}),
				);
				expect(tiles).toHaveLength(7);

				const third = (width - 2) / 3;
				for (const tile of tiles.slice(0, 6)) {
					expect(tile.width).toBeCloseTo(third, 0);
					expect(tile.height).toBe(56);
					expect(tile.fits).toBe(true);
					expect(Math.abs(tile.centre)).toBeLessThanOrEqual(1);
				}
				expect(new Set(tiles.slice(0, 3).map((tile) => tile.top)).size).toBe(1);
				expect(new Set(tiles.slice(3, 6).map((tile) => tile.top)).size).toBe(1);
				expect(tiles[6]?.width).toBeCloseTo(width, 0);
				expect(tiles[6]?.height).toBe(48);

				const sheet = await page.locator('#site-menu').boundingBox();
				expect(sheet?.y).toBe(64);
				expect(sheet?.width).toBeCloseTo(width, 0);
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
			});
		});

		it('paints the current page white and the seams in the brand gradient', async () => {
			await withPage(engine, options, async (page) => {
				await page.click('.menu-toggle');
				const current = page.locator('#site-menu li.selected');
				expect(await current.locator('a').getAttribute('aria-current')).toBe('page');

				const sheet = await page.locator('#site-menu').boundingBox();
				const png = await page.screenshot({
					clip: { x: 0, y: 64, width, height: sheet?.height ?? 0 },
				});
				const pixels = await toPixels(png);
				const third = Math.floor((width - 2) / 3);

				// The third tile of the first row is Playground, the page under test.
				expect(pixels.at(2 * third + 8, 4)).toEqual([255, 255, 255]);
				expect(pixels.at(8, 4)).toEqual([27, 27, 31]);

				// The seam under the first row, sampled where the gradient is purple.
				const [red, green, blue] = pixels.at(Math.floor(third / 2), 56);
				expect(blue).toBeGreaterThan(green + 50);
				expect(red).toBeGreaterThan(green);
			});
		});
	});

	describe.each(WIDE_WIDTHS)('at %ipx wide', (width) => {
		const options = { viewport: { width, height: 640 } };

		it('shows every link in one row and no button', async () => {
			await withPage(engine, options, async (page) => {
				expect(await page.locator('.menu-toggle').isVisible()).toBe(false);
				expect(await page.locator('#site-menu').isVisible()).toBe(true);

				const links = await page.locator('#site-menu a').evaluateAll((elements) =>
					elements.map((element) => {
						const box = element.getBoundingClientRect();
						return { top: box.top, height: box.height };
					}),
				);
				expect(links).toHaveLength(7);
				for (const link of links) expect(link).toEqual({ top: 0, height: 63 });

				const nav = page.locator('nav');
				expect(await nav.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
					true,
				);
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
			});
		});

		it('thickens the header line under the current page', async () => {
			await withPage(engine, options, async (page) => {
				const box = await page.locator('#site-menu li.selected a').boundingBox();
				if (!box) throw new Error('no current page in the menu');
				const png = await page.screenshot({ clip: { x: 0, y: 58, width, height: 8 } });
				const pixels = await toPixels(png);
				const middle = Math.round(box.x + box.width / 2);

				// y 61-63 of the page, inside the clip that starts at y 58.
				for (const y of [3, 4, 5]) expect(pixels.at(middle, y)).toEqual([255, 255, 255]);
				expect(pixels.at(middle, 2)).toEqual([27, 27, 31]);
			});
		});
	});

	describe('the menu button', () => {
		it('centres its icon and text, horizontally and vertically', async () => {
			const scale = 4;
			await withPage(engine, { deviceScaleFactor: scale }, async (page) => {
				const pixels = await toPixels(await page.locator('.menu-toggle').screenshot());
				// Skips the rounded border, and finds everything bright inside it.
				const inset = 2 * scale + 2;
				const isInk = (x: number, y: number) => pixels.at(x, y)[0] > 120;

				const columns: number[] = [];
				for (let x = inset; x < pixels.width - inset; x++) {
					for (let y = inset; y < pixels.height - inset; y++) {
						if (isInk(x, y)) {
							columns.push(x);
							break;
						}
					}
				}
				const first = columns[0] ?? 0;
				const last = columns.at(-1) ?? 0;

				// The widest empty stretch separates the icon from the text.
				let split = first;
				let widest = 0;
				columns.forEach((column, i) => {
					const gap = column - (columns[i - 1] ?? column);
					if (gap > widest) {
						widest = gap;
						split = column;
					}
				});

				const middleOfInk = (from: number, to: number) => {
					let top = pixels.height;
					let bottom = 0;
					for (let x = from; x <= to; x++) {
						for (let y = inset; y < pixels.height - inset; y++) {
							if (isInk(x, y)) {
								top = Math.min(top, y);
								bottom = Math.max(bottom, y);
							}
						}
					}
					return (top + bottom + 1) / 2 / scale;
				};
				const icon = middleOfInk(first, split - 1);
				const text = middleOfInk(split, last);
				const button = pixels.height / 2 / scale;

				expect(Math.abs(icon - text)).toBeLessThanOrEqual(1);
				expect(Math.abs(icon - button)).toBeLessThanOrEqual(1);
				expect(Math.abs(text - button)).toBeLessThanOrEqual(1);

				const leftSpace = first / scale;
				const rightSpace = (pixels.width - 1 - last) / scale;
				expect(Math.abs(leftSpace - rightSpace)).toBeLessThanOrEqual(1.5);
			});
		});

		it('stays one size however wide the screen is', async () => {
			const sizes = await Promise.all(
				COMPACT_WIDTHS.map((width) =>
					withPage(engine, { viewport: { width, height: 640 } }, (page) =>
						page.locator('.menu-toggle').evaluate((button) => {
							const box = button.getBoundingClientRect();
							return `${box.width}x${box.height}`;
						}),
					),
				),
			);
			expect(new Set(sizes).size).toBe(1);
		});
	});

	describe('opening and closing', () => {
		it('closes with Escape, the button, and a tap outside', async () => {
			await withPage(engine, {}, async (page) => {
				await page.click('.menu-toggle');
				expect(await isMenuOpen(page)).toBe(true);
				await page.keyboard.press('Escape');
				expect(await isMenuOpen(page)).toBe(false);

				await page.click('.menu-toggle');
				await page.click('.menu-toggle');
				expect(await isMenuOpen(page)).toBe(false);

				await page.click('.menu-toggle');
				await page.mouse.click(180, 600);
				expect(await isMenuOpen(page)).toBe(false);
			});
		});

		it('does not follow a link under a tap that closes the menu', async () => {
			await withPage(engine, {}, async (page) => {
				const before = page.url();
				await page.evaluate(() => {
					const link = document.createElement('a');
					link.href = '/elsewhere';
					link.style.cssText = 'position:fixed;inset:300px 0 0;z-index:1';
					document.querySelector('main')?.append(link);
				});
				await page.click('.menu-toggle');
				await page.mouse.click(180, 500);
				expect(await isMenuOpen(page)).toBe(false);
				expect(page.url()).toBe(before);
			});
		});

		it('finishes the opening animation within 200ms', async () => {
			await withPage(engine, { reducedMotion: 'no-preference' }, async (page) => {
				await page.click('.menu-toggle');
				const end = await page.locator('#site-menu li').evaluateAll((items) =>
					Math.max(
						...items.flatMap((item) =>
							item.getAnimations().map((animation) => {
								return Number(animation.effect?.getComputedTiming().endTime ?? 0);
							}),
						),
						0,
					),
				);
				expect(end).toBeLessThanOrEqual(200);
			});
		});

		it('skips the animation for people who ask for reduced motion', async () => {
			await withPage(engine, { reducedMotion: 'reduce' }, async (page) => {
				await page.click('.menu-toggle');
				const count = await page
					.locator('#site-menu li')
					.evaluateAll((items) => items.flatMap((item) => item.getAnimations()).length);
				expect(count).toBe(0);
			});
		});

		it('scrolls away with the header', async () => {
			await withPage(engine, {}, async (page) => {
				await page.evaluate(() => {
					document.body.style.minHeight = '3000px';
				});
				await page.click('.menu-toggle');
				await page.evaluate(() => window.scrollTo(0, 50));
				const box = await page.locator('#site-menu').boundingBox();
				expect(box?.y).toBe(14);
			});
		});

		it('turns back into the row of links if the screen gets wider while open', async () => {
			await withPage(engine, {}, async (page) => {
				await page.click('.menu-toggle');
				await page.setViewportSize({ width: 1000, height: 640 });
				const box = await page.locator('#site-menu').boundingBox();
				expect(box?.y).toBe(0);
				expect(box?.height).toBe(63);
				expect((box?.x ?? 0) + (box?.width ?? 0)).toBeCloseTo(980, 0);
			});
		});
	});

	it('still fits pages whose HTML has no button yet', async () => {
		// The sister sites load this stylesheet but rebuild their HTML separately.
		await withPage(engine, {}, async (page) => {
			await page.evaluate(() => {
				document.querySelector('.menu-toggle')?.remove();
				const menu = document.querySelector('#site-menu');
				menu?.removeAttribute('popover');
				menu?.removeAttribute('id');
			});
			const list = page.locator('nav ul');
			expect(await list.isVisible()).toBe(true);
			const box = await list.boundingBox();
			expect(box?.height).toBeLessThanOrEqual(63);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
		});
	});

	it('hides the menu when printing', async () => {
		await withPage(engine, { viewport: { width: 1024, height: 640 } }, async (page) => {
			await page.emulateMedia({ media: 'print' });
			expect(await page.locator('nav').isVisible()).toBe(false);
		});
	});
});

describe.each(ENGINE_NAMES)('%s donation buttons', (engine) => {
	/** The buttons, read without clicking: the homepage can be slow to settle in some engines. */
	const readButtons = (page: Page) =>
		page.locator('.sponsor-btn').evaluateAll((buttons) =>
			buttons.map((button) => {
				const box = button.getBoundingClientRect();
				const style = getComputedStyle(button);
				return {
					left: box.left,
					right: box.right,
					top: box.top,
					width: box.width,
					height: box.height,
					color: style.color,
					background: style.backgroundColor,
				};
			}),
		);

	// The sponsor data is only generated when deploying from main, so pull requests
	// build without the funding meter.
	const pages: [string, number][] = [
		['/index.html', 3],
		['/donate/index.html', 3],
	];
	const hasIncome = existsSync(join(DIST, 'sponsors/income.json'));

	it.skipIf(!hasIncome).each([320, 430, 1024])(
		'draws the funding meter to scale at %ipx',
		async (width) => {
			await withPage(
				engine,
				{ path: '/index.html', viewport: { width, height: 640 } },
				async (page) => {
					const meter = await page.locator('.funding-goal__track').evaluate((track) => {
						const box = track.getBoundingClientRect();
						const fill = track.querySelector('.funding-goal__fill')?.getBoundingClientRect();
						const buttons = document.querySelector('#sponsor-buttons')?.getBoundingClientRect();
						return {
							left: box.left,
							width: box.width,
							height: box.height,
							fillLeft: fill?.left ?? box.left,
							fillWidth: fill?.width ?? 0,
							buttonsLeft: buttons?.left,
							buttonsWidth: buttons?.width,
							now: Number(track.getAttribute('aria-valuenow')),
							max: Number(track.getAttribute('aria-valuemax')),
						};
					});
					expect(meter.height).toBe(12);
					expect(meter.left).toBeCloseTo(meter.buttonsLeft ?? 0, 0);
					expect(meter.width).toBeCloseTo(meter.buttonsWidth ?? 0, 0);
					expect(meter.fillLeft).toBeCloseTo(meter.left, 0);

					// The fill may only exceed its true length through its 4px minimum.
					const trueWidth = (meter.now / meter.max) * meter.width;
					expect(meter.fillWidth).toBeCloseTo(Math.max(trueWidth, meter.now > 0 ? 4 : 0), 0);
					expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
				},
			);
		},
	);

	describe.each(pages)('on %s', (path, count) => {
		it.each([320, 360, 430, 704, 1024])('fit and stay tappable at %ipx', async (width) => {
			await withPage(engine, { path, viewport: { width, height: 640 } }, async (page) => {
				const buttons = await readButtons(page);
				expect(buttons).toHaveLength(count);
				for (const button of buttons) {
					expect(button.left).toBeGreaterThanOrEqual(0);
					expect(button.right).toBeLessThanOrEqual(width);
					expect(button.height).toBeGreaterThanOrEqual(44);
				}
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
			});
		});
	});

	it('puts the sponsorships side by side and the donation below on wide screens', async () => {
		await withPage(
			engine,
			{ path: '/index.html', viewport: { width: 1024, height: 640 } },
			async (page) => {
				const [github, collective, donate] = await readButtons(page);
				expect(github?.top).toBe(collective?.top);
				expect(github?.width).toBeCloseTo(collective?.width ?? 0, 0);
				expect(donate?.top).toBeGreaterThan(github?.top ?? 0);
				expect(donate?.left).toBeCloseTo(github?.left ?? 0, 0);
				expect(donate?.right).toBeCloseTo(collective?.right ?? 0, 0);
			},
		);
	});

	describe.each(pages)(
		'on %s',
		(path) => {
			/** Where the payment marks sit relative to the label, and whether their mask loaded. */
			const readMarks = (page: Page) =>
				page.locator('.sponsor-btn--donate').evaluate((button) => {
					const marks = button.querySelector('.sponsor-btn__methods');
					const heart = button.querySelector('.icon')?.getBoundingClientRect();
					const box = marks?.getBoundingClientRect();
					const outer = button.getBoundingClientRect();
					return {
						inside:
							!!box &&
							box.left >= outer.left &&
							box.right <= outer.right &&
							box.top >= outer.top &&
							box.bottom <= outer.bottom,
						height: box?.height ?? 0,
						belowLabel: !!box && !!heart && box.top >= heart.bottom,
						mask: marks ? getComputedStyle(marks).maskImage : '',
					};
				});

			it.each([
				[320, true],
				[1024, false],
			])('show the payment marks at %ipx, below the label: %s', async (width, below) => {
				await withPage(engine, { path, viewport: { width, height: 640 } }, async (page) => {
					const marks = await readMarks(page);
					expect(marks.inside).toBe(true);
					expect(marks.height).toBe(32);
					expect(marks.belowLabel).toBe(below);
					expect(marks.mask).toContain('payment-methods.svg');
				});
			});
		},
	);

	it.each([
		['', '#sponsors'],
		['#tiers', '#tiers'],
		['#invoice', '#invoice'],
	])('are where /sponsors/%s forwards to, at %s', async (from, to) => {
		await withPage(engine, { path: '/playground.html' }, async (page) => {
			// The test server has no directory indexes, so catch the forwarded address.
			await page.route('**/donate/', (route) =>
				route.fulfill({ path: join(DIST, 'donate/index.html'), contentType: 'text/html' }),
			);
			await page.goto(`${origin}/sponsors/index.html${from}`);
			await page.waitForURL(`${origin}/donate/${to}`);
			expect(await page.locator(to).count()).toBe(1);
		});
	});

	it('stacks them at the same width on phones', async () => {
		await withPage(engine, { path: '/index.html' }, async (page) => {
			const buttons = await readButtons(page);
			expect(new Set(buttons.map((button) => button.left)).size).toBe(1);
			expect(new Set(buttons.map((button) => button.width)).size).toBe(1);
		});
	});

	it('keeps the labels readable, whichever colour the buttons use', async () => {
		const luminance = (color: string) => {
			const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map((value) => {
				const channel = Number(value) / 255;
				return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		};
		const contrast = (a: string, b: string) => {
			const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
			return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
		};
		/** The page background, which a translucent button shows through. */
		const PAGE = 'rgb(27, 27, 31)';
		/** Composites an `rgba()` colour over an opaque one, as the browser paints it. */
		const blend = (top: string, bottom: string) => {
			const [r = 0, g = 0, b = 0, a = 1] = (top.match(/[\d.]+/g) ?? []).map(Number);
			const [br = 0, bg = 0, bb = 0] = (bottom.match(/[\d.]+/g) ?? []).map(Number);
			const mix = (front: number, back: number) => front * a + back * (1 - a);
			return `rgb(${mix(r, br)}, ${mix(g, bg)}, ${mix(b, bb)})`;
		};

		/** The label's contrast against what is painted behind it: the donation button is only tinted. */
		const labelContrast = (button?: { color: string; background: string }) =>
			contrast(button?.color ?? '', blend(button?.background ?? '', PAGE));

		await withPage(engine, { path: '/index.html' }, async (page) => {
			const buttons = await readButtons(page);
			expect(buttons).toHaveLength(3);
			for (const [index, button] of buttons.entries()) {
				expect(labelContrast(button)).toBeGreaterThanOrEqual(4.5);

				// Hovering changes the background, which must not cost the label its contrast.
				await page.locator('.sponsor-btn').nth(index).hover();
				// Past the 0.1s background transition.
				await page.waitForTimeout(300);
				const hovered = (await readButtons(page))[index];
				expect(hovered?.background).not.toBe(button.background);
				expect(labelContrast(hovered)).toBeGreaterThanOrEqual(4.5);
			}
		});
	});
});

describe.each(ENGINE_NAMES)('%s roadmap pills', (engine) => {
	const scale = 4;

	it.each([
		['Done', 0],
		['In progress', 1],
		['Planned', 2],
		['Exploring', 3],
	])('centre the text of "%s"', async (_label, index) => {
		const options = { path: '/index.html', deviceScaleFactor: scale };
		await withPage(engine, options, async (page) => {
			await openFolds(page);
			// A viewport shot of the scrolled-to pill: a full-page shot can shift the layout
			// (lazy images) between measuring the pill and capturing it.
			const pill = page.locator('.status-badge').nth(index);
			// Chromium snaps the text to whole pixels but not the pill around it, so at a
			// fractional position the text lands up to 1.5px off-centre whatever the CSS says,
			// and any change to the content above can move it there. On a whole pixel, the
			// test measures the CSS. `position: relative` moves the pill without reflowing.
			await pill.evaluate((element) => {
				const box = element.getBoundingClientRect();
				const top = box.top + window.scrollY;
				const left = box.left + window.scrollX;
				element.style.position = 'relative';
				element.style.top = `${Math.ceil(top) - top}px`;
				element.style.left = `${Math.ceil(left) - left}px`;
			});
			await pill.evaluate((element) => element.scrollIntoView({ block: 'center' }));
			await page.waitForTimeout(200);
			const box = await pill.boundingBox();
			if (!box) throw new Error('no pill');
			// With a margin, and the pill's edges found from its colour: the pill can sit at a
			// fractional position, and a crop to its exact box would round that away.
			const margin = 2;
			const pixels = await toPixels(
				await page.screenshot({
					clip: {
						x: box.x - margin,
						y: box.y - margin,
						width: box.width + 2 * margin,
						height: box.height + 2 * margin,
					},
				}),
			);

			// A spot in the left padding is the pill's own colour.
			const paddingX = (margin + 3) * scale;
			const middleY = Math.floor(pixels.height / 2);
			const [red, green, blue] = pixels.at(paddingX, middleY);
			const difference = (x: number, y: number) => {
				const [r, g, b] = pixels.at(x, y);
				return Math.abs(r - red) + Math.abs(g - green) + Math.abs(b - blue);
			};
			const isPill = (x: number, y: number) => difference(x, y) < 30;
			const isText = (x: number, y: number) => difference(x, y) > 150;

			const range = (end: number) => Array.from({ length: end }, (_, i) => i);
			const inRow = range(pixels.width).filter((x) => isPill(x, middleY));
			const inColumn = range(pixels.height).filter((y) => isPill(paddingX, y));
			const pillLeft = inRow[0] ?? 0;
			const pillRight = inRow.at(-1) ?? 0;
			const pillTop = inColumn[0] ?? 0;
			const pillBottom = inColumn.at(-1) ?? 0;

			// Past the rounded corners, whose edge pixels would otherwise count as text.
			const corner = 5 * scale;
			const columns = range(pixels.width).filter(
				(x) =>
					x > pillLeft + corner &&
					x < pillRight - corner &&
					range(pixels.height).some((y) => y > pillTop && y < pillBottom && isText(x, y)),
			);
			const left = columns[0] ?? 0;
			const right = columns.at(-1) ?? 0;

			// Measured on the stem of the first capital alone: the descenders of "Exploring"
			// hang below the line on purpose, and the "l" of "Planned" rises above the capital.
			const stem = range(pixels.height).filter(
				(y) => y > pillTop && y < pillBottom && isText(left + 1, y),
			);
			const above = ((stem[0] ?? 0) - pillTop) / scale;
			const below = (pillBottom - (stem.at(-1) ?? 0)) / scale;
			const before = (left - pillLeft) / scale;
			const after = (pillRight - right) / scale;

			expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
			expect(Math.abs(before - after)).toBeLessThanOrEqual(1);
		});
	});
});

describe.each(ENGINE_NAMES)('the foldable sections in %s', (engine) => {
	const path = '/index.html';
	// The tile clock stays hidden here, as there are no numbers for it.
	const folds = (page: Page) => page.locator('.folds:not([hidden]) > .fold');
	const news = (page: Page) => folds(page).filter({ has: page.locator('h3', { hasText: 'News' }) });

	it('are closed at first, each with a preview', async () => {
		await withPage(engine, { path }, async (page) => {
			expect(await folds(page).count()).toBe(7);
			expect(await page.locator('.fold[open]').count()).toBe(0);
			for (const preview of await folds(page).locator('.fold__preview').all()) {
				expect(await preview.isVisible()).toBe(true);
				expect((await preview.innerText()).length).toBeGreaterThan(5);
			}
			expect(await news(page).locator('ul').isVisible()).toBe(false);
		});
	});

	it('open and close with a click and with the keyboard', async () => {
		await withPage(engine, { path }, async (page) => {
			const list = news(page).locator('ul');
			const summary = news(page).locator('summary');
			await summary.click();
			expect(await list.isVisible()).toBe(true);
			await summary.click();
			expect(await list.isVisible()).toBe(false);
			await summary.focus();
			await page.keyboard.press('Enter');
			expect(await list.isVisible()).toBe(true);
		});
	});

	it('open for a link to something inside', async () => {
		await withPage(engine, { path: `${path}#roadmap` }, async (page) => {
			await expect.poll(() => page.locator('#roadmap').isVisible()).toBe(true);
		});
	});

	it('are printed unfolded', async () => {
		await withPage(engine, { path, viewport: { width: 1024, height: 640 } }, async (page) => {
			const height = () => news(page).evaluate((fold) => fold.getBoundingClientRect().height);
			const closed = await height();
			await page.emulateMedia({ media: 'print' });
			expect(await height()).toBeGreaterThan(closed + 200);
		});
	});

	it.each([320, 390, 704, 1024])('fit at %ipx, closed and open', async (width) => {
		await withPage(engine, { path, viewport: { width, height: 640 } }, async (page) => {
			const scrollWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
			expect(await scrollWidth()).toBe(width);
			await openFolds(page);
			expect(await scrollWidth()).toBe(width);
			// The subtitles of the tasks and the map styles have to fit on one line.
			const cutOff = await page
				.locator('.tasks span, .map-style-btn')
				.evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
			expect(cutOff).toEqual([]);
		});
	});
});

describe('emulated phones', () => {
	const phones: [string, string, BrowserContextOptions][] = [
		['Pixel 7', 'chromium', devices['Pixel 7'] ?? {}],
		['iPhone 15', 'webkit', devices['iPhone 15'] ?? {}],
	];

	it.each(phones)('%s does not follow a link under a tap that closes the menu', async (_, engine, device) => {
		await withPage(engine, device, async (page) => {
			const before = page.url();
			await page.evaluate(() => {
				const link = document.createElement('a');
				link.href = '/elsewhere';
				link.style.cssText = 'position:fixed;inset:300px 0 0;z-index:1';
				document.querySelector('main')?.append(link);
			});
			await page.tap('.menu-toggle');
			await page.touchscreen.tap(180, 500);
			await page.waitForTimeout(200);
			expect(await isMenuOpen(page)).toBe(false);
			expect(page.url()).toBe(before);
		});
	});

	it.each(phones)('%s opens the menu with a tap and follows a tile', async (_, engine, device) => {
		await withPage(engine, device, async (page) => {
			await page.tap('.menu-toggle');
			expect(await isMenuOpen(page)).toBe(true);

			const tile = await page.locator('#site-menu li:nth-child(4) a').boundingBox();
			expect(tile?.height).toBeGreaterThanOrEqual(44);
			expect(tile?.width).toBeGreaterThanOrEqual(44);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
				await page.evaluate(() => window.innerWidth),
			);

			const href = await page.locator('#site-menu li:nth-child(4) a').getAttribute('href');
			expect(href).toBe('https://versatiles.org/tools/');
		});
	});
});

describe('all engines agree', () => {
	it.each(COMPACT_WIDTHS)('on the measurements of the closed menu at %ipx', async (width) => {
		const results: Record<string, Record<string, number>> = {};
		await Promise.all(
			ENGINE_NAMES.map(async (engine) => {
				results[engine] = await withPage(engine, { pinFont: true, viewport: { width, height: 640 } }, measureMenu);
			}),
		);
		expectSameMeasurements(results);
	});

	it.each(COMPACT_WIDTHS)('on the measurements of the open menu at %ipx', async (width) => {
		const results: Record<string, Record<string, number>> = {};
		await Promise.all(
			ENGINE_NAMES.map(async (engine) => {
				results[engine] = await withPage(
					engine,
					{ pinFont: true, viewport: { width, height: 640 } },
					async (page) => {
						await page.click('.menu-toggle');
						return measureMenu(page);
					},
				);
			}),
		);
		expectSameMeasurements(results);
	});

	it.each(WIDE_WIDTHS)('on the measurements of the row of links at %ipx', async (width) => {
		const results: Record<string, Record<string, number>> = {};
		await Promise.all(
			ENGINE_NAMES.map(async (engine) => {
				results[engine] = await withPage(engine, { pinFont: true, viewport: { width, height: 640 } }, measureMenu);
			}),
		);
		expectSameMeasurements(results);
	});

	it.each(COMPACT_WIDTHS)('on how the open menu looks at %ipx', async (width) => {
		await expectSameScreenshots((engine) =>
			withPage(engine, { pinFont: true, viewport: { width, height: 300 } }, async (page) => {
				await page.click('.menu-toggle');
				await page.mouse.move(0, 299);
				await page.locator('.menu-toggle').blur();
				return page.screenshot({ clip: { x: 0, y: 0, width, height: 300 } });
			}),
		);
	});

	it.each(WIDE_WIDTHS)('on how the row of links looks at %ipx', async (width) => {
		await expectSameScreenshots((engine) =>
			withPage(engine, { pinFont: true, viewport: { width, height: 300 } }, (page) =>
				page.screenshot({ clip: { x: 0, y: 0, width, height: 64 } }),
			),
		);
	});
});

describe.each(ENGINE_NAMES)('the tile clock in %s', (engine) => {
	const DAY = 24 * 3_600_000;
	const path = '/index.html';

	/** Made-up numbers, counted until midnight some days ago. */
	const statsFrom = (daysAgo: number) => {
		const until = new Date(Math.floor(Date.now() / DAY - daysAgo) * DAY).toISOString();
		return {
			until,
			months: {
				'2026-03': { osm: 14_000_000, satellite: 1_000_000, elevation: 3_000 },
				[until.slice(0, 7)]: { osm: 110_000_000, satellite: 10_000_000, elevation: 4_000_000 },
			},
			last30Days: { osm: 127_000_000, satellite: 12_000_000, elevation: 4_000_000 },
			tilesPerSecond: {
				osm: Array(24).fill(600),
				satellite: Array(24).fill(100),
				elevation: Array(24).fill(0),
			},
		};
	};
	const shown = async (page: Page) => {
		await page.locator('#tile-clock:not([hidden])').waitFor();
		await openFolds(page);
	};
	const tiles = async (page: Page) =>
		Number((await page.locator('[data-clock="tiles"]').innerText()).replaceAll(',', ''));

	it('ticks, and sorts the providers by their total', async () => {
		const options = { path, tileStats: statsFrom(0), reducedMotion: 'no-preference' as const };
		await withPage(engine, options, async (page) => {
			await shown(page);
			const before = await tiles(page);
			expect(before).toBeGreaterThanOrEqual(139_003_000);
			await expect.poll(() => tiles(page)).toBeGreaterThan(before);

			const clock = page.locator('#tile-clock');
			expect(await clock.innerText()).toContain('since March 2026');
			expect(await clock.innerText()).toContain('143.0 million in the last 30 days');
			const rows = await clock.locator('tbody tr').allInnerTexts();
			const totals = rows.map((row) => Number(row.split('$').at(-1)?.replaceAll(',', '')));
			expect(totals).toHaveLength(4);
			expect(totals).toEqual([...totals].sort((a, b) => b - a));

			// The folded line shows the lowest of them, in whole dollars.
			const preview = await clock.locator('.fold__preview').innerText();
			expect(preview).toMatch(/^\$[\d,]+ so far, even at the cheapest commercial provider$/);
			const lowest = Number(preview.replace(/\D/g, ''));
			expect(Math.abs(lowest - Math.min(...totals))).toBeLessThan(5);
		});
	});

	it.each([320, 360, 704, 1024])('fits at %ipx, side by side where there is room', async (width) => {
		const options = { path, tileStats: statsFrom(0), viewport: { width, height: 640 } };
		await withPage(engine, options, async (page) => {
			await shown(page);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
			const tops = await page
				.locator('#tile-clock h3')
				.evaluateAll((headings) => headings.map((h) => h.getBoundingClientRect().top));
			if (width >= 704) expect(tops[0]).toBe(tops[1]);
			else expect(tops[0]).toBeLessThan(tops[1] ?? 0);
		});
	});

	it.each([
		['the server does not answer', undefined],
		['the numbers are too old', statsFrom(8)],
		['the file is broken', { until: statsFrom(0).until }],
	])('stays hidden if %s', async (_reason, tileStats) => {
		await withPage(engine, { path, tileStats }, async (page) => {
			await page.waitForTimeout(300);
			expect(await page.locator('#tile-clock').isVisible()).toBe(false);
		});
	});

	it('is not printed', async () => {
		await withPage(engine, { path, tileStats: statsFrom(0) }, async (page) => {
			await shown(page);
			await page.emulateMedia({ media: 'print' });
			expect(await page.locator('#tile-clock').isVisible()).toBe(false);
		});
	});
});
