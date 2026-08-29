import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ChildProcess, spawn } from 'child_process';
import { assetDownloadUrl, downloadFile, extractZip, resolveLatestTag } from './github';
import { currentPlatform, assetFileName } from './platform';
import { findShellBinary, removeSteamAppId, writeLaunchConfig, writeSteamAppId } from './shell';

let statusBarItem: vscode.StatusBarItem;
let outputChannel: vscode.OutputChannel;
let runningProcess: ChildProcess | undefined;

export function activate(context: vscode.ExtensionContext) {
	outputChannel = vscode.window.createOutputChannel('Roves');
	statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
	setIdleStatus();
	statusBarItem.show();

	context.subscriptions.push(
		outputChannel,
		statusBarItem,
		vscode.commands.registerCommand('roves-run.run', () => runRoves(context)),
		vscode.commands.registerCommand('roves-run.stop', stopRoves)
	);
}

export function deactivate() {
	runningProcess?.kill();
}

function setIdleStatus() {
	statusBarItem.text = '$(play) Roves: Run';
	statusBarItem.tooltip = 'Run this project with Roves';
	statusBarItem.command = 'roves-run.run';
}

function setRunningStatus() {
	statusBarItem.text = '$(debug-stop) Roves: Running';
	statusBarItem.tooltip = 'Stop Roves';
	statusBarItem.command = 'roves-run.stop';
}

function stopRoves() {
	if (!runningProcess) {
		vscode.window.showInformationMessage('Roves is not running.');
		return;
	}
	runningProcess.kill();
}

async function runRoves(context: vscode.ExtensionContext) {
	if (runningProcess) {
		vscode.window.showInformationMessage('Roves is already running — stop it first.');
		return;
	}

	const workspaceFolder = await pickWorkspaceFolder();
	if (!workspaceFolder) {
		return;
	}

	const config = vscode.workspace.getConfiguration('roves-run', workspaceFolder);
	const distFolder = config.get<string>('distFolder', 'dist');
	const versionSetting = config.get<string>('version', 'latest');
	const steam = config.get<boolean>('steam', false);
	const steamAppId = config.get<string>('steamAppId', '').trim();
	const windowSize = config.get<string>('windowSize', '1280x720');
	const extraArgs = config.get<string[]>('extraArgs', []);

	const distDir = path.resolve(workspaceFolder.uri.fsPath, distFolder);
	const indexHtml = path.join(distDir, 'index.html');
	if (!fs.existsSync(indexHtml)) {
		const openSettings = 'Open Settings';
		const choice = await vscode.window.showErrorMessage(
			`No index.html found in "${distFolder}" (resolved to ${distDir}). Build your project first, or point "roves-run.distFolder" at the right folder.`,
			openSettings
		);
		if (choice === openSettings) {
			vscode.commands.executeCommand('workbench.action.openSettings', 'roves-run.distFolder');
		}
		return;
	}

	let platform: ReturnType<typeof currentPlatform>;
	try {
		platform = currentPlatform();
	} catch (error) {
		vscode.window.showErrorMessage((error as Error).message);
		return;
	}

	try {
		const binaryPath = await withStatusBarProgress('Resolving Roves version…', async (report, token) => {
			const tag = versionSetting === 'latest' ? await resolveLatestTag() : versionSetting;
			const cacheDir = path.join(
				context.globalStorageUri.fsPath,
				'shells',
				tag,
				platform + (steam ? '_steam' : '')
			);

			const existing = tryFindExisting(cacheDir, platform);
			if (existing) {
				return existing;
			}

			const assetName = assetFileName(platform, steam);
			const url = assetDownloadUrl(tag, assetName);
			const zipPath = path.join(os.tmpdir(), `roves-run-${tag}-${platform}${steam ? '-steam' : ''}.zip`);

			report(`Downloading ${assetName} (${tag})…`, 0);
			await downloadFile(
				url,
				zipPath,
				(percent) => report(`Downloading ${assetName} (${tag})…`, percent),
				token
			);

			report(`Extracting ${assetName}…`, undefined);
			extractZip(zipPath, cacheDir);
			fs.rm(zipPath, { force: true }, () => undefined);

			return findShellBinary(cacheDir, platform);
		});

		writeLaunchConfig(binaryPath, { distDir, windowSize, extraArgs });
		if (steam && steamAppId) {
			writeSteamAppId(binaryPath, steamAppId);
		} else {
			removeSteamAppId(binaryPath);
		}

		launchProcess(binaryPath);
	} catch (error) {
		if (error instanceof vscode.CancellationError) {
			return;
		}
		outputChannel.appendLine(`[roves-run] ${(error as Error).stack ?? error}`);
		vscode.window.showErrorMessage(`Failed to run Roves: ${(error as Error).message}`);
	}
}

function tryFindExisting(cacheDir: string, platform: ReturnType<typeof currentPlatform>): string | undefined {
	try {
		return findShellBinary(cacheDir, platform);
	} catch {
		return undefined;
	}
}

function launchProcess(binaryPath: string) {
	outputChannel.clear();
	outputChannel.appendLine(`[roves-run] Launching ${binaryPath}`);
	outputChannel.show(true);

	const child = spawn(binaryPath, [], { cwd: path.dirname(binaryPath) });
	runningProcess = child;
	setRunningStatus();

	child.stdout?.on('data', (chunk: Buffer) => outputChannel.append(chunk.toString()));
	child.stderr?.on('data', (chunk: Buffer) => outputChannel.append(chunk.toString()));

	child.on('error', (error) => {
		outputChannel.appendLine(`[roves-run] Failed to launch: ${error.message}`);
		vscode.window.showErrorMessage(`Failed to launch Roves: ${error.message}`);
		runningProcess = undefined;
		setIdleStatus();
	});

	child.on('exit', (code, signal) => {
		outputChannel.appendLine(`[roves-run] Exited (code ${code ?? 'null'}, signal ${signal ?? 'null'}).`);
		if (code !== null && code !== 0) {
			vscode.window.showWarningMessage(`Roves exited with code ${code} — see the "Roves" output channel.`);
		}
		runningProcess = undefined;
		setIdleStatus();
	});
}

/** Lets the user pick a workspace folder when more than one is open; the sole folder otherwise. */
async function pickWorkspaceFolder(): Promise<vscode.WorkspaceFolder | undefined> {
	const folders = vscode.workspace.workspaceFolders;
	if (!folders || folders.length === 0) {
		vscode.window.showErrorMessage('Open a folder or workspace first.');
		return undefined;
	}
	if (folders.length === 1) {
		return folders[0];
	}
	return vscode.window.showWorkspaceFolderPick();
}

/**
 * Runs `task`, showing its progress in the status bar (`vscode.ProgressLocation.Window`) —
 * the small, unobtrusive indicator next to the rest of VS Code's own status bar items,
 * rather than a notification toast — via a `report(message, percent?)` callback `task`
 * calls as it goes.
 */
async function withStatusBarProgress<T>(
	title: string,
	task: (
		report: (message: string, percent: number | undefined) => void,
		token: vscode.CancellationToken
	) => Promise<T>
): Promise<T> {
	return vscode.window.withProgress(
		{ location: vscode.ProgressLocation.Window, title, cancellable: true },
		(progress, token) => {
			let lastPercent = 0;
			const report = (message: string, percent: number | undefined) => {
				const increment = percent !== undefined ? Math.max(0, percent - lastPercent) : undefined;
				if (percent !== undefined) {
					lastPercent = percent;
				}
				progress.report({ message, increment });
			};
			return task(report, token).then((result) => {
				if (token.isCancellationRequested) {
					throw new vscode.CancellationError();
				}
				return result;
			});
		}
	);
}
