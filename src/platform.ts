export type RovesPlatform = 'windows' | 'macos' | 'linux';

/**
 * Maps Node's `process.platform` to the platform suffix Roves' own release
 * assets use (`roves_shell_<platform>[_steam].zip` — see the engine repo's
 * `.github/workflows/release.yml`).
 */
export function currentPlatform(): RovesPlatform {
	switch (process.platform) {
		case 'win32':
			return 'windows';
		case 'darwin':
			return 'macos';
		case 'linux':
			return 'linux';
		default:
			throw new Error(
				`Roves has no published shell for this platform (Node reports "${process.platform}").`
			);
	}
}

/** The shell's own executable name inside a downloaded/extracted release asset. */
export function shellBinaryName(platform: RovesPlatform): string {
	return platform === 'windows' ? 'play.exe' : 'play';
}

/** The exact release asset filename for a given platform/Steam combination. */
export function assetFileName(platform: RovesPlatform, steam: boolean): string {
	return `roves_shell_${platform}${steam ? '_steam' : ''}.zip`;
}
