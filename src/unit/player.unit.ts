import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { assetName, hostPlatform, shellCachePath, ZipWriter } from '@drincs/roves-cli';
import { preparePlayer } from '../player';

function touch(file: string, content: string): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
}

/** A cached player asset (the layout of a real one), so that nothing is downloaded. */
async function fakeAsset(cacheDir: string, version: string): Promise<void> {
	const platform = hostPlatform();
	const files = {
		windows: ['roves/play.exe', 'roves/libcef.dll'],
		linux: ['roves/player', 'roves/libcef.so'],
		macos: ['Roves.app/Contents/MacOS/player', 'Roves.app/Contents/Info.plist'],
	}[platform];
	const { zip, marker } = shellCachePath(assetName(platform, true, false), version, cacheDir);
	fs.mkdirSync(path.dirname(zip), { recursive: true });
	const plist =
		'<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>player</string><key>CFBundleIconFile</key><string>app</string></dict></plist>';
	const writer = new ZipWriter(zip);
	for (const name of files) {
		const executable = /(play\.exe|player)$/.test(name);
		writer.addBuffer(name, Buffer.from(name.endsWith('.plist') ? plist : 'x'), {
			mode: 0o100000 | (executable ? 0o755 : 0o644),
		});
	}
	await writer.finish();
	fs.writeFileSync(marker, '');
}

test('puts the build and the custom startup screen of package.json in the player', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roves-vscode-unit-'));
	const cacheDir = path.join(dir, 'cache');
	const project = path.join(dir, 'project');
	const api = path.join(project, 'node_modules/@drincs/roves-api');
	touch(
		path.join(project, 'package.json'),
		'{"name":"mygame","version":"1.0.0","roves":{"splash":"./splash/splash.ts"}}'
	);
	touch(
		path.join(project, 'splash/splash.ts'),
		'import { defineSplash } from "@drincs/roves-api/splash";\nexport default defineSplash({ async show() {} });\n'
	);
	touch(
		path.join(api, 'package.json'),
		'{"name":"@drincs/roves-api","version":"0.13.0","type":"module","exports":{"./splash":"./splash.js"}}'
	);
	touch(
		path.join(api, 'splash.js'),
		'export const defineSplash = (d) => d;\nexport const runSplash = (d) => d.show();\n'
	);
	touch(path.join(project, 'dist/index.html'), 'first');
	await fakeAsset(cacheDir, 'v0.10.5');

	const run = (steamAppId: string) =>
		preparePlayer({
			distDir: path.join(project, 'dist'),
			version: 'v0.10.5',
			steam: true,
			steamAppId,
			storageDir: path.join(dir, 'storage'),
			cacheDir,
			log: () => undefined,
		});
	const executable = await run('480');
	const game = path.join(
		path.dirname(executable),
		hostPlatform() === 'macos' ? '../Resources/game' : 'game'
	);
	const appId = path.join(path.dirname(executable), 'steam_appid.txt');
	assert.equal(fs.readFileSync(path.join(game, 'index.html'), 'utf8'), 'first');
	assert.ok(fs.existsSync(path.join(game, 'roves-splash/splash.js')));
	assert.equal(
		JSON.parse(fs.readFileSync(path.join(game, 'roves-game.json'), 'utf8')).splash.module,
		'roves-splash/splash.js'
	);
	assert.equal(fs.readFileSync(appId, 'utf8'), '480');

	// The next launch takes the new build and leaves nothing of the old one.
	touch(path.join(project, 'dist/index.html'), 'second');
	touch(path.join(game, 'old.js'), 'old');
	assert.equal(await run(''), executable);
	assert.equal(fs.readFileSync(path.join(game, 'index.html'), 'utf8'), 'second');
	assert.ok(!fs.existsSync(path.join(game, 'old.js')));
	assert.ok(!fs.existsSync(appId));
});
