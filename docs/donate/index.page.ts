import type { PageResult } from '../../src/cms/types.ts';
import { renderMarkdown } from '../../src/cms/markdown.ts';
import { renderDonatePage } from '../../src/sponsors/render.ts';

export default function donatePage(): PageResult {
	return {
		title: 'VersaTiles - Donate',
		description: 'Help keep the free VersaTiles maps, tools and downloads running, and see who already does.',
		menuEntry: 'Donate',
		html: renderMarkdown(renderDonatePage()),
	};
}
