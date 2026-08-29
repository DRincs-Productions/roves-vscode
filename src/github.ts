import * as https from 'https';
import * as fs from 'fs';
import * as vscode from 'vscode';
import AdmZip = require('adm-zip');

const OWNER = 'DRincs-Productions';
const REPO = 'roves';

/** GitHub's own "latest" release always resolves to the newest published tag. */
export async function resolveLatestTag(): Promise<string> {
	const body = await httpGetJson(`https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`);
	const tag = (body as { tag_name?: string }).tag_name;
	if (!tag) {
		throw new Error('GitHub did not report a tag_name for the latest Roves release.');
	}
	return tag;
}

/**
 * The asset download URL for a given (already-resolved) tag. GitHub Releases also expose a
 * stable `.../releases/latest/download/<asset>` alias that always points at the newest
 * release without a separate API call — used when the caller didn't need to resolve the
 * tag for any other reason (nothing to cache under yet).
 */
export function assetDownloadUrl(tag: string, assetName: string): string {
	return `https://github.com/${OWNER}/${REPO}/releases/download/${tag}/${assetName}`;
}

function httpGetJson(url: string): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const request = https.get(
			url,
			{ headers: { 'User-Agent': 'roves-run-vscode-extension' } },
			(response) => {
				if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
					response.resume();
					httpGetJson(response.headers.location).then(resolve, reject);
					return;
				}
				if (response.statusCode !== 200) {
					reject(new Error(`GitHub API request to ${url} failed with status ${response.statusCode}.`));
					response.resume();
					return;
				}
				const chunks: Buffer[] = [];
				response.on('data', (chunk) => chunks.push(chunk));
				response.on('end', () => {
					try {
						resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
					} catch (error) {
						reject(error);
					}
				});
			}
		);
		request.on('error', reject);
	});
}

/**
 * Downloads a file, following redirects (GitHub release assets always redirect once to the
 * actual storage host), reporting progress as a 0-100 percentage via `onProgress` whenever
 * the response carries a `content-length` header.
 */
export function downloadFile(
	url: string,
	destPath: string,
	onProgress: (percent: number | undefined) => void,
	token?: vscode.CancellationToken
): Promise<void> {
	return new Promise((resolve, reject) => {
		const request = https.get(url, { headers: { 'User-Agent': 'roves-run-vscode-extension' } }, (response) => {
			if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
				response.resume();
				downloadFile(response.headers.location, destPath, onProgress, token).then(resolve, reject);
				return;
			}
			if (response.statusCode !== 200) {
				reject(new Error(`Downloading ${url} failed with status ${response.statusCode}.`));
				response.resume();
				return;
			}

			const total = Number(response.headers['content-length']) || undefined;
			let received = 0;
			const file = fs.createWriteStream(destPath);

			const cancelSubscription = token?.onCancellationRequested(() => {
				response.destroy();
				file.close();
				fs.rm(destPath, { force: true }, () => undefined);
				reject(new vscode.CancellationError());
			});

			response.on('data', (chunk: Buffer) => {
				received += chunk.length;
				onProgress(total ? Math.round((received / total) * 100) : undefined);
			});
			response.pipe(file);
			file.on('finish', () => {
				cancelSubscription?.dispose();
				file.close((error) => (error ? reject(error) : resolve()));
			});
			file.on('error', reject);
			response.on('error', reject);
		});
		request.on('error', reject);
	});
}

/** Extracts `zipPath` into `destDir` (created if missing), synchronously. */
export function extractZip(zipPath: string, destDir: string): void {
	fs.mkdirSync(destDir, { recursive: true });
	new AdmZip(zipPath).extractAllTo(destDir, /* overwrite */ true);
}
