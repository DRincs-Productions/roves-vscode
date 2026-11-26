import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import AdmZip = require('adm-zip');
import { extractZip } from '../archive';
import { ensureExecutable, findCefPlayer, replaceGameDir } from '../cef';

function tempDir(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), 'roves-run-unit-'));
}

function touch(file: string, content = ''): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
}

test('Windows: play.exe at the zip root or inside one top folder', () => {
	for (const top of ['', 'roves']) {
		const dir = tempDir();
		const root = path.join(dir, top);
		touch(path.join(root, 'play.exe'));
		touch(path.join(root, 'libcef.dll'));
		touch(path.join(root, 'game', 'index.html'));
		const player = findCefPlayer(dir, 'windows');
		assert.equal(player.executable, path.join(root, 'play.exe'));
		assert.equal(player.gameDir, path.join(root, 'game'));
	}
});

test('Linux: roves-cef-linux-gate inside the package folder', () => {
	const dir = tempDir();
	const root = path.join(dir, 'roves-cef-linux-gate-x64');
	touch(path.join(root, 'roves-cef-linux-gate'));
	touch(path.join(root, 'chrome-sandbox'));
	const player = findCefPlayer(dir, 'linux');
	assert.equal(player.executable, path.join(root, 'roves-cef-linux-gate'));
	assert.equal(player.gameDir, path.join(root, 'game'));
});

test('macOS: executable from CFBundleExecutable, game in Contents/Resources', () => {
	const dir = tempDir();
	const contents = path.join(dir, 'Roves Game.app', 'Contents');
	touch(
		path.join(contents, 'Info.plist'),
		'<plist><dict><key>CFBundleName</key><string>x</string><key>CFBundleExecutable</key>\n\t<string>roves-cef-macos-gate</string></dict></plist>'
	);
	touch(path.join(contents, 'MacOS', 'roves-cef-macos-gate'));
	fs.mkdirSync(path.join(dir, '__MACOSX'));
	const player = findCefPlayer(dir, 'macos');
	assert.equal(player.executable, path.join(contents, 'MacOS', 'roves-cef-macos-gate'));
	assert.equal(player.gameDir, path.join(contents, 'Resources', 'game'));
});

test('a missing executable is an error', () => {
	const dir = tempDir();
	touch(path.join(dir, 'libcef.dll'));
	assert.throws(() => findCefPlayer(dir, 'windows'), /play\.exe/);
});

test('replaceGameDir swaps the bundled sample for the dist folder', () => {
	const dir = tempDir();
	const gameDir = path.join(dir, 'pkg', 'game');
	touch(path.join(gameDir, 'index.html'), 'sample');
	touch(path.join(gameDir, 'sample-only.js'));
	const dist = path.join(dir, 'dist');
	touch(path.join(dist, 'index.html'), 'mine');
	touch(path.join(dist, 'assets', 'main.js'), 'js');

	replaceGameDir(gameDir, dist);

	assert.equal(fs.readFileSync(path.join(gameDir, 'index.html'), 'utf8'), 'mine');
	assert.equal(fs.readFileSync(path.join(gameDir, 'assets', 'main.js'), 'utf8'), 'js');
	assert.equal(fs.existsSync(path.join(gameDir, 'sample-only.js')), false);
	assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), 'mine');
});

test('extractZip keeps unix modes and symlinks', { skip: process.platform === 'win32' }, () => {
	const dir = tempDir();
	const zip = new AdmZip();
	zip.addFile('pkg/roves-cef-linux-gate', Buffer.from('bin'), '', (0o100755 << 16) >>> 0);
	zip.addFile('pkg/chrome-sandbox', Buffer.from('sb'), '', (0o100755 << 16) >>> 0);
	zip.addFile('pkg/libcef.so', Buffer.from('lib'), '', (0o100644 << 16) >>> 0);
	zip.addFile('pkg/libcef-link.so', Buffer.from('libcef.so'), '', (0o120777 << 16) >>> 0);
	const zipPath = path.join(dir, 'pkg.zip');
	zip.writeZip(zipPath);

	const dest = path.join(dir, 'out');
	extractZip(zipPath, dest);

	const player = findCefPlayer(dest, 'linux');
	assert.equal(fs.statSync(player.executable).mode & 0o111, 0o111);
	assert.equal(fs.statSync(path.join(dest, 'pkg', 'chrome-sandbox')).mode & 0o111, 0o111);
	assert.equal(fs.readlinkSync(path.join(dest, 'pkg', 'libcef-link.so')), 'libcef.so');

	fs.chmodSync(player.executable, 0o644);
	ensureExecutable(player, 'linux');
	assert.equal(fs.statSync(player.executable).mode & 0o111, 0o111);
});

test('extractZip replaces a stale extraction atomically', () => {
	const dir = tempDir();
	const zip = new AdmZip();
	zip.addFile('play.exe', Buffer.from('exe'));
	zip.addFile('game/index.html', Buffer.from('<html>'));
	const zipPath = path.join(dir, 'pkg.zip');
	zip.writeZip(zipPath);

	const dest = path.join(dir, 'cache', 'v0.9.0', 'windows');
	touch(path.join(dest, 'stale.txt'));
	extractZip(zipPath, dest);

	assert.equal(findCefPlayer(dest, 'windows').executable, path.join(dest, 'play.exe'));
	assert.equal(fs.existsSync(path.join(dest, 'stale.txt')), false);
	assert.equal(fs.existsSync(`${dest}.partial`), false);
});
