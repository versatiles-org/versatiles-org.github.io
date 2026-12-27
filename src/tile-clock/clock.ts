/**
 * Fills the tile clock on the front page (`#tile-clock` in docs/index.html) and keeps it
 * ticking. The section is hidden in the HTML, and only shown once there are numbers: if
 * tiles.versatiles.org doesn't answer, the page looks as if there was no clock.
 */
import {
	estimateMonths,
	monthlyCost,
	offers,
	PRICES_CHECKED,
	PROVIDERS,
	sumTiles,
	type TileStats,
	totalCost,
} from './costs.ts';

const STATS_URL = 'https://tiles.versatiles.org/tile-stats.json';
/** Counted once a day. Much older numbers mean that something is broken. */
const MAX_AGE = 7 * 24 * 3_600_000;

const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const dollars = new Intl.NumberFormat('en-US', {
	style: 'currency',
	currency: 'USD',
	maximumFractionDigits: 0,
});
const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const list = new Intl.ListFormat('en-US');

const section = document.getElementById('tile-clock');
if (section) void start(section);

async function start(section: HTMLElement): Promise<void> {
	const stats = await loadStats();
	if (!stats) return;

	const fill = (name: string, text: string) => {
		const element = section.querySelector(`[data-clock="${name}"]`);
		if (element) element.textContent = text;
	};

	const firstMonth = Object.keys(stats.months).sort()[0] ?? '';
	const since = new Date(`${firstMonth}-01T00:00:00Z`);
	fill(
		'since',
		since.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
	);
	fill('last-30-days', `${(sumTiles(stats.last30Days) / 1e6).toFixed(1)} million`);
	fill('prices-checked', PRICES_CHECKED);

	const without = PROVIDERS.filter((provider) => !offers(provider, 'elevation'));
	if (without.length > 0) {
		const names = list.format(without.map((provider) => provider.name));
		fill('no-elevation', `${names} offer no elevation tiles, so these are left out there.`);
	}

	const months = estimateMonths(stats, Date.now());
	const rows = PROVIDERS.map((provider) => ({ provider, total: totalCost(provider, months) }))
		.sort((a, b) => b.total - a.total)
		.map(({ provider }) => {
			const row = document.createElement('tr');
			const name = document.createElement('th');
			name.scope = 'row';
			name.textContent = provider.name;
			const recent = document.createElement('td');
			recent.textContent = dollars.format(monthlyCost(provider, stats.last30Days));
			const total = document.createElement('td');
			row.append(name, recent, total);
			return { provider, row, total };
		});
	section.querySelector('tbody')?.replaceChildren(...rows.map(({ row }) => row));

	const tick = () => {
		const months = estimateMonths(stats, Date.now());
		const tiles = Object.values(months).reduce((sum, month) => sum + sumTiles(month), 0);
		fill('tiles', integer.format(Math.floor(tiles)));
		const totals = rows.map(({ provider, total }) => {
			const cost = totalCost(provider, months);
			total.textContent = cents.format(cost);
			return cost;
		});
		fill('cheapest', dollars.format(Math.floor(Math.min(...totals))));
	};
	tick();
	section.hidden = false;
	setInterval(tick, matchMedia('(prefers-reduced-motion: reduce)').matches ? 5000 : 100);
}

/** The current numbers, or nothing if they are missing, broken or too old. */
async function loadStats(): Promise<TileStats | undefined> {
	try {
		const response = await fetch(STATS_URL);
		if (!response.ok) return undefined;
		const stats: TileStats = await response.json();
		const age = Date.now() - Date.parse(stats.until);
		// Throws if a part is missing, and is not a number if a value is.
		const complete = sumTiles(stats.last30Days) + stats.tilesPerSecond.osm.length;
		return age < MAX_AGE && complete > 0 ? stats : undefined;
	} catch {
		return undefined;
	}
}
