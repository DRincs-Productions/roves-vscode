import * as fs from 'fs';
import * as path from 'path';
import { RovesPlatform } from './platform';

/** Where the CEF player (Roves v0.9.0+) lives inside an extracted `roves_shell_*.zip`. */
export interface CefPlayer {
	/** The player executable; also the folder `steam_appid.txt` goes in. */
	executable: string;
	/** The `game/` folder the player serves (its persistent profile keeps the saves). */
	gameDir: string;
}

/**
 * Finds the CEF player in an extracted release asset. Windows ships `play.exe` (plus
 * `libcef.dll`, `game/`, ...) at the zip root; Linux ships a single folder holding
 * `roves-cef-linux-gate` and `game/`; macOS ships a `.app` whose executable is named by
 * `CFBundleExecutable` and whose game is `Contents/Resources/game`. A single top-level folder
 * around any of these is tolerated.
 */
export function findCefPlayer(extractDir: string, platform: RovesPlatform): CefPlayer {
	const root = packageRoot(extractDir);

	if (platform === 'macos') {
		const app = fs.readdirSync(root).find((entry) => entry.endsWith('.app'));
		if (!app) {
			throw new Error(`Expected a *.app bundle inside the extracted Roves player at ${root}.`);
		}
		const contents = path.join(root, app, 'Contents');
		const executable = path.join(contents, 'MacOS', bundleExecutableName(contents) ?? path.basename(app, '.app'));
		return { executable: requireFile(executable), gameDir: path.join(contents, 'Resources', 'game') };
	}

	const executable = path.join(root, platform === 'windows' ? 'play.exe' : 'roves-cef-linux-gate');
	return { executable: requireFile(executable), gameDir: path.join(root, 'game') };
}

/** Replaces the player's bundled `game/` folder with a fresh copy of `distDir`. */
export function replaceGameDir(gameDir: string, distDir: string): void {
	fs.rmSync(gameDir, { recursive: true, force: true });
	fs.cpSync(distDir, gameDir, { recursive: true });
}

/** On macOS/Linux, makes sure the executables survived extraction with their `+x` bit. */
export function ensureExecutable(player: CefPlayer, platform: RovesPlatform): void {
	if (platform === 'windows') {
		return;
	}
	const candidates = [player.executable];
	if (platform === 'linux') {
		candidates.push(path.join(path.dirname(player.executable), 'chrome-sandbox'));
	}
	for (const file of candidates) {
		if (fs.existsSync(file)) {
			fs.chmodSync(file, fs.statSync(file).mode | 0o755);
		}
	}
}

/** Descends into a lone top-level folder (ignoring `__MACOSX`), but never into a `.app`. */
function packageRoot(dir: string): string {
	const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.name !== '__MACOSX');
	if (entries.length === 1 && entries[0].isDirectory() && !entries[0].name.endsWith('.app')) {
		return path.join(dir, entries[0].name);
	}
	return dir;
}

function bundleExecutableName(contentsDir: string): string | undefined {
	try {
		const plist = fs.readFileSync(path.join(contentsDir, 'Info.plist'), 'utf8');
		return /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1].trim();
	} catch {
		return undefined;
	}
}

function requireFile(file: string): string {
	if (!fs.existsSync(file)) {
		throw new Error(`Expected the Roves player executable at ${file}.`);
	}
	return file;
}
