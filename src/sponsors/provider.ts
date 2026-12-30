/**
 * Our own SponsorKit provider (versatiles-org.github.io#57). It fetches from
 * GitHub and Open Collective, merges and applies the one-time gift rule, and
 * hands SponsorKit one clean entry per sponsor. SponsorKit then only resolves
 * avatars, sorts into tiers and draws.
 *
 * Only the network calls live here; everything they feed is in `./sources.ts`
 * and unit-tested there.
 *
 * Sources:
 *   - GitHub profiles and monthly pledges: SponsorKit's own `GitHubProvider`,
 *     asked for past sponsorships too and without proration, so a sponsor whose
 *     one-time gift has expired still comes with a profile.
 *   - GitHub one-time gifts: the `sponsorsActivities` log, which keeps every gift.
 *     Like SponsorKit's query it leaves private sponsorships out.
 *   - Open Collective: the collective's contribution transactions, which carry
 *     profiles, pledges and gifts together. Funds a host adds by hand
 *     (`ADDED_FUNDS`) are not included.
 *   - Direct sponsors, paid by invoice: the list in `./direct.ts`, with their
 *     logos from `./logos/` passed to SponsorKit as data URLs.
 */
import { readFileSync } from 'node:fs';
import { GitHubProvider } from 'sponsorkit';
import type { Provider, SponsorkitConfig, Sponsorship } from 'sponsorkit';
import { DIRECT_SPONSORS, directSponsors } from './direct.ts';
import {
	combineSponsors,
	type GitHubActivity,
	type GitHubSponsorship,
	githubGifts,
	githubSponsors,
	type OpenCollectiveTransaction,
	openCollectiveSponsors,
} from './sources.ts';

const GITHUB_API = 'https://api.github.com/graphql';
const OPEN_COLLECTIVE_API = 'https://api.opencollective.com/graphql/v2';

/** POST a GraphQL query and return its `data`, failing on any error. */
async function graphql<T>(url: string, query: string, headers: Record<string, string>): Promise<T> {
	const response = await fetch(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', ...headers },
		body: JSON.stringify({ query }),
	});
	if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
	const body = (await response.json()) as { data?: T; errors?: { message: string }[] };
	if (body.errors?.length) {
		throw new Error(`${url}: ${body.errors.map((e) => e.message).join('; ')}`);
	}
	if (!body.data) throw new Error(`${url}: empty response`);
	return body.data;
}

/** Every new sponsorship and refund in the GitHub account's history. */
async function fetchGitHubActivities(
	token: string,
	login: string,
	type: 'user' | 'organization',
): Promise<(GitHubActivity | null)[]> {
	const nodes: (GitHubActivity | null)[] = [];
	let after: string | undefined;
	do {
		const cursor = after ? `, after: ${JSON.stringify(after)}` : '';
		const data = await graphql<
			Record<
				string,
				{
					sponsorsActivities: {
						pageInfo: { hasNextPage: boolean; endCursor: string | null };
						nodes: (GitHubActivity | null)[];
					};
				} | null
			>
		>(
			GITHUB_API,
			`{
				${type}(login: ${JSON.stringify(login)}) {
					sponsorsActivities(first: 100, period: ALL, actions: [NEW_SPONSORSHIP, REFUND]${cursor}) {
						pageInfo { hasNextPage endCursor }
						nodes {
							action
							timestamp
							sponsor { ... on User { login } ... on Organization { login } }
							sponsorsTier { monthlyPriceInDollars isOneTime }
						}
					}
				}
			}`,
			{ Authorization: `bearer ${token}` },
		);
		const page = data[type]?.sponsorsActivities;
		if (!page) throw new Error(`GitHub: no sponsor activities for ${login}`);
		nodes.push(...page.nodes);
		after = page.pageInfo.hasNextPage ? (page.pageInfo.endCursor ?? undefined) : undefined;
	} while (after);
	return nodes;
}

/** Every contribution to the collective. The key is optional: the ledger is public. */
async function fetchOpenCollectiveTransactions(
	slug: string,
	key?: string,
): Promise<OpenCollectiveTransaction[]> {
	const limit = 1000;
	const nodes: OpenCollectiveTransaction[] = [];
	for (let offset = 0; ; offset += limit) {
		const data = await graphql<{
			account: {
				transactions: { totalCount: number; nodes: OpenCollectiveTransaction[] };
			} | null;
		}>(
			OPEN_COLLECTIVE_API,
			`{
				account(slug: ${JSON.stringify(slug)}) {
					transactions(limit: ${limit}, offset: ${offset}, type: CREDIT, kind: [CONTRIBUTION], isRefund: false) {
						totalCount
						nodes {
							createdAt
							isRefunded
							amount { value currency }
							order { id frequency status amount { value currency } }
							fromAccount { id slug name type imageUrl isIncognito socialLinks { type url } }
						}
					}
				}
			}`,
			key ? { 'Api-Key': key } : {},
		);
		const page = data.account?.transactions;
		if (!page) throw new Error(`Open Collective: no collective "${slug}"`);
		nodes.push(...page.nodes);
		if (page.nodes.length === 0 || nodes.length >= page.totalCount) return nodes;
	}
}

/** A logo from `./logos/` as a data URL, which SponsorKit fetches like any avatar URL. */
function logoDataUrl(file: string): string {
	const svg = readFileSync(new URL(`./logos/${file}`, import.meta.url));
	return `data:image/svg+xml;base64,${svg.toString('base64')}`;
}

export const versatilesProvider: Provider = {
	name: 'versatiles',
	async fetchSponsors(config: SponsorkitConfig): Promise<Sponsorship[]> {
		const token = config.github?.token;
		const login = config.github?.login;
		const type = config.github?.type ?? 'user';
		const slug = config.opencollective?.slug;
		if (!token || !login) throw new Error('GitHub login and token are required');
		if (!slug) throw new Error('Open Collective slug is required');

		const [sponsorships, activities, transactions] = await Promise.all([
			GitHubProvider.fetchSponsors({
				...config,
				includePastSponsors: true,
				prorateOnetime: false,
			}) as Promise<GitHubSponsorship[]>,
			fetchGitHubActivities(token, login, type),
			fetchOpenCollectiveTransactions(slug, config.opencollective?.key),
		]);

		const gifts = githubGifts(activities);
		const github = githubSponsors(sponsorships, gifts.gifts);
		for (const warning of [...gifts.warnings, ...github.warnings]) {
			console.warn(`[sponsors] ${warning}`);
		}

		const direct = directSponsors(DIRECT_SPONSORS, logoDataUrl);

		return combineSponsors(
			[...github.sponsors, ...openCollectiveSponsors(transactions), ...direct],
			new Date(),
		) as Sponsorship[];
	},
};
