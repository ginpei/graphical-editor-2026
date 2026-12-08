import fs from 'node:fs';
import svelteKitSst from 'svelte-kit-sst';

const handlerFile = '.svelte-kit/svelte-kit-sst/server/lambda-handler/index.js';

/**
 * svelte-kit-sst with the `@sveltejs/kit/node/polyfills` import removed,
 * because SvelteKit 3 does not export it.
 * @returns {import('@sveltejs/kit').Adapter}
 */
export default function adapter() {
	const base = svelteKitSst();
	const result = {
		...base,
		/** @param {import('@sveltejs/kit').Builder} builder */
		async adapt(builder) {
			await base.adapt(builder);
			const code = fs.readFileSync(handlerFile, 'utf8');
			const fixed = code
				.replace(/^import \{ installPolyfills \} from "@sveltejs\/kit\/node\/polyfills";\n/m, '')
				.replace(/^installPolyfills\(\);\n/m, '');
			if (fixed === code) throw new Error('adapter-sst: handler code changed, check svelte-kit-sst');
			fs.writeFileSync(handlerFile, fixed);
		},
	};
	return result;
}
