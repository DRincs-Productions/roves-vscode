import * as fs from 'fs';
import * as path from 'path';
import { RovesPlatform, shellBinaryName } from './platform';

/**
 * Finds the shell binary inside an extracted `roves_shell_*.zip`.
 *
 * `roves_shell_<platform>[_steam].zip` always wraps its contents in a single top-level
 * `roves/` folder (`release.yml`'s own `PACKAGE_NAME`) — the same convention `roves-action`'s
 * own base-mode download step and Packmaster's `shell.rs` both already rely on (confirmed
 * directly against a real published release zip, not assumed). Windows/Linux ship the
 * binary flat inside that folder, next to where `launch.json` needs to go; macOS ships a
 * `play.app` bundle, whose real binary lives at `Contents/MacOS/play` —
 * `bundle_launch.rs` (the engine's own launch-config reader) always looks for `launch.json`
 * next to the *actual* executable, so on macOS that means inside the bundle, not next to the
 * `roves/` folder or the `.app` itself.
 */
export function findShellBinary(extractDir: string, platform: RovesPlatform): string {
	const rovesDir = path.join(extractDir, 'roves');
	const root = fs.existsSync(rovesDir) ? rovesDir : extractDir;
	const binaryName = shellBinaryName(platform);

	if (platform !== 'macos') {
		const flatPath = path.join(root, binaryName);
		if (fs.existsSync(flatPath)) {
			return flatPath;
		}
		throw new Error(`Expected to find ${binaryName} inside the extracted shell at ${root}.`);
	}

	const appBundle = fs.readdirSync(root).find((entry) => entry.endsWith('.app'));
	if (!appBundle) {
		throw new Error(`Expected to find a *.app bundle inside the extracted shell at ${root}.`);
	}
	const binaryPath = path.join(root, appBundle, 'Contents', 'MacOS', binaryName);
	if (!fs.existsSync(binaryPath)) {
		throw new Error(`Expected ${binaryName} at ${binaryPath}, inside the extracted ${appBundle} bundle.`);
	}
	return binaryPath;
}

export interface LaunchOptions {
	/** Absolute path to the folder containing the built game's own `index.html`. */
	distDir: string;
	windowSize: string;
	extraArgs: string[];
}

/**
 * Writes `launch.json` next to the shell binary, pointing it at an arbitrary absolute
 * `dist` folder instead of content bundled alongside the binary itself.
 *
 * This is the whole trick that lets this extension skip `mach bundle`/any Rust or Python
 * toolchain entirely: `bundle_launch.rs`'s `resolve_bundled_launch_args` resolves the `url`
 * field via `exe_dir.join(rel_url)` — and `PathBuf::join` with an *absolute* right-hand side
 * simply returns that absolute path unchanged, ignoring `exe_dir` — so pointing `url`
 * directly at the workspace's own `dist/index.html` works without needing that content to
 * ever be copied, packed, or bundled next to the shell at all. This only works for a loose
 * (uncompressed) `dist/` folder — the *other* `launch.json` shape, `content_dir`, is for
 * `mach bundle`'s packed-content format specifically (it requires a `manifest.json` next to
 * the content that only `mach bundle`'s own packer writes), so it's never used here.
 */
export function writeLaunchConfig(binaryPath: string, options: LaunchOptions): void {
	const launchConfigPath = path.join(path.dirname(binaryPath), 'launch.json');
	const config = {
		url: path.join(options.distDir, 'index.html'),
		args: ['--window-size', options.windowSize, ...options.extraArgs],
	};
	fs.writeFileSync(launchConfigPath, JSON.stringify(config, null, 2));
}

/**
 * Writes `steam_appid.txt` next to the shell binary — the standard Steamworks SDK
 * convention `steamworks::Client::init()` reads automatically (see the engine repo's own
 * `protocols/steam.rs`), the same trick Roves Packmaster's own bundler already uses.
 */
export function writeSteamAppId(binaryPath: string, appId: string): void {
	fs.writeFileSync(path.join(path.dirname(binaryPath), 'steam_appid.txt'), appId);
}

export function removeSteamAppId(binaryPath: string): void {
	fs.rm(path.join(path.dirname(binaryPath), 'steam_appid.txt'), { force: true }, () => undefined);
}
