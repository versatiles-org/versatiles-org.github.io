/**
 * Prepares the generated `sponsors.svg` for inlining into the sponsors page.
 *
 * The page used to embed the file with `<img src="/sponsors/sponsors.svg">`.
 * That renders SVG in a non-interactive mode, so the six per-sponsor `<a>`
 * elements SponsorKit puts in the file were dead — the whole block was wrapped
 * in a single link back to our own sponsor page instead. Inlining the markup
 * makes those links work and lets `sponsor.less` style the result.
 *
 * The standalone file is still generated and copied to `/sponsors/sponsors.svg`
 * unchanged, because the start page embeds it as an image. Only the inlined
 * copy is rewritten here.
 */

import { SPONSOR_LINK_REL } from './render.ts';

/** Prefix keeping the graphic's remaining ids out of the page's namespace. */
const ID_PREFIX = 'sponsorkit-';

/** Escape a string for use inside a double-quoted HTML attribute. */
function escapeAttr(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}

/**
 * Add `sponsored` to a link's `rel`, and `noopener` when it opens a new tab.
 * Keeps any value already there and adds nothing twice.
 */
function withRel(tag: string): string {
	const current = /\brel="([^"]*)"/i.exec(tag)?.[1];
	const tokens = new Set((current ?? '').split(/\s+/).filter(Boolean));
	tokens.add(SPONSOR_LINK_REL);
	if (/\btarget="_blank"/i.test(tag)) tokens.add('noopener');
	const rel = `rel="${[...tokens].join(' ')}"`;
	return current === undefined
		? tag.replace(/^<a\b/i, `<a ${rel}`)
		: tag.replace(/\brel="[^"]*"/i, rel);
}

/**
 * Rewrite a standalone sponsors SVG into markup safe to drop into the page.
 *
 * Applies four changes:
 *   1. Strips an XML prolog or doctype — valid in a standalone file, not inside
 *      an HTML document.
 *   2. Strips the internal `<style>` block. Inlined, its bare `text { … }`
 *      selector would become document-scoped and leak to any other SVG on the
 *      page; `sponsor.less` restyles the inlined copy under `.sponsor-logos`
 *      instead, which is also where the contrast is fixed.
 *   3. Drops the fixed `width`/`height` so CSS can size it, keeping the
 *      `viewBox` that makes it scale.
 *   4. Gives the now-live links an accessible name and a `rel` that marks them as
 *      paid (`sponsored`, plus `noopener` for a new tab). Several sponsors render
 *      as an avatar with no text, so without a label their link would announce
 *      as nothing at all.
 *
 * @param svg Contents of the generated `sponsors.svg`.
 * @param label Accessible name for the graphic as a whole.
 * @returns Inline-ready SVG markup.
 */
export function inlineSponsorSvg(svg: string, label = 'VersaTiles sponsors'): string {
	let out = svg
		.trim()
		.replace(/^<\?xml[^>]*\?>\s*/i, '')
		.replace(/^<!DOCTYPE[^>]*>\s*/i, '')
		.replace(/<style>[\s\S]*?<\/style>\s*/i, '');

	out = out.replace(/^<svg\b[^>]*>/i, (tag) => {
		const next = tag.replace(/\s+(?:width|height)="[^"]*"/gi, '');
		return /\baria-label=/i.test(next)
			? next
			: next.replace(/^<svg\b/i, `<svg aria-label="${escapeAttr(label)}"`);
	});

	out = out.replace(/<a\b[^>]*>/gi, (tag) => {
		let next = tag;
		// SponsorKit wraps every avatar in an <a>, even one it gave no link (below
		// MIN_LINK_DOLLARS). Without href that is no link: an aria-label would be
		// invalid on it and a rel meaningless, so only the id is dropped.
		if (!/\bhref=/i.test(next)) return next.replace(/\s+id="[^"]*"/i, '');
		const id = /\bid="([^"]*)"/i.exec(next)?.[1];
		if (id && !/\baria-label=/i.test(next)) {
			next = next.replace(/^<a\b/i, `<a aria-label="${escapeAttr(id)}"`);
		}
		next = withRel(next);
		// Drop the link's own id. SponsorKit sets it to the sponsor's login, which
		// nothing references — but inlined it joins the page's global id namespace,
		// where a login like "main-content" would collide with the real element.
		// The label it carried has already been copied to `aria-label` above.
		return next.replace(/\s+id="[^"]*"/i, '');
	});

	// Whatever ids remain are load-bearing: SponsorKit's avatar clip paths, which
	// `clip-path="url(#…)"` depends on for the circular crop. They cannot just be
	// deleted, and they are numbered c0, c1, … — generic enough to clash with the
	// page or with a second inlined graphic — so namespace them instead.
	out = out
		.replace(/\bid="([^"]*)"/g, (m, id: string) =>
			id.startsWith(ID_PREFIX) ? m : `id="${ID_PREFIX}${id}"`,
		)
		.replace(/url\(#([^)]*)\)/g, (m, id: string) =>
			id.startsWith(ID_PREFIX) ? m : `url(#${ID_PREFIX}${id})`,
		);

	return out;
}
