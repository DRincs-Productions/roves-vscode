const path = require("path");
const esbuild = require("esbuild");

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');
/** The unit tests, bundled with the same options: they check what the extension ships. */
const unit = process.argv.includes('--unit');

/**
 * `@drincs/roves-cli` bundles the custom startup screen with esbuild: its JS API is inlined
 * here, and this define makes the CLI fetch the matching binary of the user's platform once.
 */
const esbuildVersion = require(
	require.resolve('esbuild/package.json', {
		paths: [path.dirname(require.resolve('@drincs/roves-cli/package.json'))],
	})
).version;

/**
 * @type {import('esbuild').Plugin}
 */
const esbuildProblemMatcherPlugin = {
	name: 'esbuild-problem-matcher',

	setup(build) {
		build.onStart(() => {
			console.log('[watch] build started');
		});
		build.onEnd((result) => {
			result.errors.forEach(({ text, location }) => {
				console.error(`✘ [ERROR] ${text}`);
				console.error(`    ${location.file}:${location.line}:${location.column}:`);
			});
			console.log('[watch] build finished');
		});
	},
};

async function main() {
	const ctx = await esbuild.context({
		entryPoints: [
			unit ? 'src/unit/player.unit.ts' : 'src/extension.ts'
		],
		bundle: true,
		format: 'cjs',
		minify: production,
		sourcemap: !production,
		sourcesContent: false,
		platform: 'node',
		outfile: unit ? 'out/unit/player.unit.js' : 'dist/extension.js',
		external: ['vscode'],
		define: {
			__ROVES_ESBUILD_VERSION__: JSON.stringify(esbuildVersion),
			'import.meta.url': 'bundleUrl',
		},
		// The CLI is an ES module; this bundle is CommonJS, which has no `import.meta.url`.
		banner: { js: "const bundleUrl = require('node:url').pathToFileURL(__filename).href;" },
		logLevel: 'silent',
		plugins: [
			/* add to the end of plugins array */
			esbuildProblemMatcherPlugin,
		],
	});
	if (watch) {
		await ctx.watch();
	} else {
		await ctx.rebuild();
		await ctx.dispose();
	}
}

main().catch(e => {
	console.error(e);
	process.exit(1);
});
