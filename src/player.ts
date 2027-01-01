/**
 * The Roves player of this machine with the developer's build in it. Everything that knows
 * about players and packages (versions, downloads, layout, custom startup screen, icon) is
 * `@drincs/roves-cli`, the same code as `roves bundle`; this file only keeps an unzipped player.
 */
import { existsSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import {
	assetName,
	type DownloadProgress,
	ensureShellAsset,
	extractZip,
	hostPlatform,
	installGame,
	PINNED_SHELL_VERSION,
	resolveShellVersion,
} from '@drincs/roves-cli';

export interface PreparePlayerOptions {
	/** The build (the folder with `index.html`). */
	distDir: string;
	/** `latest` (the newest player this extension supports), a tag or a patch range. */
	version: string;
	steam: boolean;
	steamAppId: string;
	/** Where the unzipped players are kept. */
	storageDir: string;
	/** Download cache (default: the one shared with the `roves` command). */
	cacheDir?: string;
	log: (message: string) => void;
	onProgress?: (progress: DownloadProgress) => void;
	onStage?: (stage: 'downloading' | 'extracting' | 'installing', version: string) => void;
}

/** Downloads and unzips the player when needed, puts the build in it, returns the executable. */
export async function preparePlayer(options: PreparePlayerOptions): Promise<string> {
	const { log, cacheDir } = options;
	const spec = options.version === 'latest' ? PINNED_SHELL_VERSION : options.version;
	const version = await resolveShellVersion(spec, { cacheDir, log });
	const platform = hostPlatform();
	const playerDir = path.join(
		options.storageDir,
		'players',
		version,
		platform + (options.steam ? '_steam' : '')
	);
	if (!existsSync(playerDir)) {
		options.onStage?.('downloading', version);
		const asset = await ensureShellAsset(assetName(platform, options.steam, false), {
			version,
			cacheDir,
			log,
			onProgress: options.onProgress,
		});
		options.onStage?.('extracting', version);
		const partial = `${playerDir}.partial`;
		await rm(partial, { recursive: true, force: true });
		await extractZip(asset.path, partial);
		await rename(partial, playerDir);
	}

	options.onStage?.('installing', version);
	const { executable, warnings } = await installGame({
		contentDir: options.distDir,
		playerDir,
		shellVersion: version,
		cacheDir,
		log,
	});
	warnings.forEach((warning) => log(`warning: ${warning}`));

	const appIdFile = path.join(path.dirname(executable), 'steam_appid.txt');
	if (options.steam && options.steamAppId) {
		await writeFile(appIdFile, options.steamAppId);
	} else {
		await rm(appIdFile, { force: true });
	}
	return executable;
}
