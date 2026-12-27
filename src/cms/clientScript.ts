import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { build, type Rolldown } from 'vite';

/**
 * Bundles a TypeScript file and what it imports into one minified ES module for the browser.
 *
 * @param srcFile - Absolute path of the entry file
 * @param dstFile - Absolute path of the JavaScript file to write
 */
export async function buildClientScript(srcFile: string, dstFile: string): Promise<void> {
	const result = await build({
		configFile: false,
		logLevel: 'warn',
		build: {
			write: false,
			minify: true,
			lib: { entry: srcFile, formats: ['es'] },
		},
	});
	const [output] = [result].flat() as Rolldown.RolldownOutput[];
	const chunks = output?.output ?? [];
	const [chunk] = chunks;
	if (chunks.length !== 1 || chunk?.type !== 'chunk') {
		throw new Error(`Expected one script from "${srcFile}", got ${chunks.length} files`);
	}
	mkdirSync(dirname(dstFile), { recursive: true });
	writeFileSync(dstFile, chunk.code);
}
