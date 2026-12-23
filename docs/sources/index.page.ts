import type { PageResult } from '../../src/cms/types.ts';

interface SourceEntry {
	coverage: string;
	source: { name: string; url: string };
	license: { name: string; url?: string };
}

const vectorData: SourceEntry[] = [
	{
		coverage: 'Global',
		source: { name: 'OpenStreetMap', url: 'https://www.openstreetmap.org/' },
		license: { name: 'ODbL', url: 'https://opendatacommons.org/licenses/odbl/' },
	},
];

const satelliteData: SourceEntry[] = [
	{
		coverage: 'Global',
		source: { name: 'Sentinel-2 Global Mosaic', url: 'https://s2gm.land.copernicus.eu/' },
		license: { name: 'CC-BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
	},
	{
		coverage: 'Global',
		source: {
			name: 'NASA Blue Marble Next Generation',
			url: 'https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/',
		},
		license: { name: 'Public Domain' },
	},
];

const elevationData: SourceEntry[] = [
	{
		coverage: 'Global',
		source: {
			name: 'Copernicus GLO-30 Digital Elevation Model',
			url:
				'https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM',
		},
		license: {
			name: 'Copernicus DEM License',
			url:
				'https://docs.sentinel-hub.com/api/latest/static/files/data/dem/resources/license/License-COPDEM-30.pdf',
		},
	},
	{
		coverage: 'Global',
		source: { name: 'Mapterhorn', url: 'https://mapterhorn.com/' },
		license: { name: 'Various open licenses', url: 'https://mapterhorn.com/attribution/' },
	},
	{
		coverage: 'Global',
		source: { name: 'Mapzen Terrain Tiles', url: 'https://github.com/tilezen/joerd' },
		license: {
			name: 'Various open licenses',
			url: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
		},
	},
];

const bathymetryData: SourceEntry[] = [
	{
		coverage: 'Global',
		source: {
			name: 'GEBCO 2021 Grid',
			url: 'https://www.gebco.net/data_and_products/historical_data_sets/#gebco_2021',
		},
		license: {
			name: 'Public Domain',
			url: 'https://dap.ceda.ac.uk/bodc/gebco/global/gebco_2021/GEBCO_Grid_terms_of_use.pdf',
		},
	},
	{
		// The polygons we use are the ones clipped with Natural Earth. OpenDEM asks for credit
		// but names no license for them; its ODbL applies only to the ones clipped with OSM.
		coverage: 'Global',
		source: { name: 'OpenDEM', url: 'https://opendem.info/' },
		license: {
			name: 'Derived from public domain data, attribution requested',
			url: 'https://opendem.info/download_bathymetry.html',
		},
	},
];

const otherData: SourceEntry[] = [
	{
		coverage: 'Global',
		source: { name: 'ESA WorldCover 2021', url: 'https://esa-worldcover.org/' },
		license: { name: 'CC-BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
	},
	{
		coverage: 'Global',
		source: { name: 'Natural Earth', url: 'https://www.naturalearthdata.com/' },
		license: {
			name: 'Public Domain',
			url: 'https://www.naturalearthdata.com/about/terms-of-use/',
		},
	},
];

const geocodingData: SourceEntry[] = [
	{
		coverage: 'Global',
		source: { name: 'OpenStreetMap', url: 'https://www.openstreetmap.org/' },
		license: { name: 'ODbL', url: 'https://opendatacommons.org/licenses/odbl/' },
	},
];

async function fetchOrthophotos(): Promise<SourceEntry[]> {
	const res = await fetch('https://versatiles.org/orthophotos/sources.json');
	const data = await res.json();
	return data
		.filter((e: { status?: { status?: string; creator?: unknown; license?: unknown } }) =>
			e.status?.status === 'success' && e.status?.creator && e.status?.license
		)
		.map((
			e: {
				name: { fullname: string };
				status: {
					creator: { name: string; url: string };
					license: { name: string; url: string };
				};
			},
		) => ({
			coverage: e.name.fullname,
			source: { name: e.status.creator.name, url: e.status.creator.url },
			license: { name: e.status.license.name, url: e.status.license.url },
		}))
		.sort((a: SourceEntry, b: SourceEntry) => a.coverage.localeCompare(b.coverage));
}

function renderTable(entries: SourceEntry[]): string {
	const rows = entries.map((e) =>
		`<tr><td>${e.coverage}</td><td><a href="${e.source.url}">${e.source.name}</a></td><td>${
			e.license.url ? `<a href="${e.license.url}">${e.license.name}</a>` : e.license.name
		}</td></tr>`
	).join('');

	return `<table>
<thead><tr><th>Coverage</th><th>Data Source</th><th>License</th></tr></thead>
<tbody>${rows}</tbody>
</table>`;
}

const styles = `<style>
.sources-page table {
	display: table;
	width: 100%;
	border-collapse: collapse;
	margin: 1.5rem 0 3rem;
	border: none;
}
.sources-page th,
.sources-page td {
	text-align: left;
	padding: 0.6rem 1rem;
	border-bottom: 1px solid #333;
}
.sources-page th {
	color: #fff;
	font-weight: 600;
	border-bottom: 2px solid #444;
}
.sources-page tr:hover td {
	background: #ffffff08;
}
</style>`;

export default async function (): Promise<PageResult> {
	const html = `${styles}
<div class="sources-page">
<h1>Data Sources</h1>
<p>VersaTiles uses exclusively open and freely licensed data sources. The tables below list all data sources along with their licenses.</p>
<h2>Vector Data</h2>
${renderTable(vectorData)}
<h2>Satellite Data</h2>
${renderTable(satelliteData)}
<h2>Elevation Data</h2>
${renderTable(elevationData)}
<h2>Bathymetry Data</h2>
${renderTable(bathymetryData)}
<h2>Orthophotos</h2>
<p>More about the status of our orthophoto coverage: <a href="https://versatiles.org/orthophotos/">versatiles.org/orthophotos/</a></p>
${renderTable(await fetchOrthophotos())}
<h2>Other Data</h2>
${renderTable(otherData)}
<h2>Geocoding</h2>
<p>The address search at <a href="https://docs.versatiles.org/guides/use_geocode_versatiles_org">geocode.versatiles.org</a> runs <a href="https://github.com/komoot/photon">Photon</a> with an index built by <a href="https://www.graphhopper.com/">GraphHopper</a>.</p>
${renderTable(geocodingData)}
</div>`;

	return {
		title: 'VersaTiles - Data Sources',
		description: 'Data sources used for VersaTiles map tiles',
		menuEntry: 'Data Sources',
		html,
	};
}
