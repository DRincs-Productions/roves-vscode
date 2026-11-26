import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ChildProcess, spawn } from 'child_process';
import { extractZip } from './archive';
import { ensureExecutable, findCefPlayer, replaceGameDir } from './cef';
import { assetDownloadUrl, downloadFile, resolveLatestTag } from './github';
import { currentPlatform, assetFileName, RovesPlatform, usesCefPlayer } from './platform';
import { findShellBinary, removeSteamAppId, writeLaunchConfig, writeSteamAppId } from './shell';

export function activate(context: vscode.ExtensionContext) {
	const outputChannel = vscode.window.createOutputChannel('Roves');
	context.subscriptions.push(
		outputChannel,
		vscode.debug.registerDebugConfigurationProvider('roves', new RovesConfigurationProvider()),
		vscode.debug.registerDebugAdapterDescriptorFactory(
			'roves',
			new RovesDebugAdapterDescriptorFactory(context, outputChannel)
		)
	);
}

export function deactivate() {}

/**
 * Fills in defaults for a `"type": "roves"` launch configuration, and hands back a sensible
 * one when a project has no `launch.json` at all yet (VS Code's own "Run and Debug" ->
 * "show all automatic debug configurations" flow, or a bare `F5`).
 */
class RovesConfigurationProvider implements vscode.DebugConfigurationProvider {
	provideDebugConfigurations(): vscode.ProviderResult<vscode.DebugConfiguration[]> {
		return [
			{
				type: 'roves',
				request: 'launch',
				name: 'Run with Roves',
				distFolder: 'dist',
			},
		];
	}

	resolveDebugConfiguration(
		_folder: vscode.WorkspaceFolder | undefined,
		config: vscode.DebugConfiguration
	): vscode.ProviderResult<vscode.DebugConfiguration> {
		if (!config.type && !config.request && !config.name) {
			config.type = 'roves';
			config.name = 'Run with Roves';
			config.request = 'launch';
		}
		config.distFolder ??= 'dist';
		config.version ??= 'latest';
		config.steam ??= false;
		config.steamAppId ??= '';
		config.extraArgs ??= [];
		return config;
	}
}

class RovesDebugAdapterDescriptorFactory implements vscode.DebugAdapterDescriptorFactory {
	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly outputChannel: vscode.OutputChannel
	) {}

	createDebugAdapterDescriptor(
		session: vscode.DebugSession
	): vscode.ProviderResult<vscode.DebugAdapterDescriptor> {
		return new vscode.DebugAdapterInlineImplementation(
			new RovesDebugSession(this.context, this.outputChannel, session.workspaceFolder)
		);
	}
}

interface RovesLaunchRequestArguments {
	distFolder?: string;
	version?: string;
	steam?: boolean;
	steamAppId?: string;
	windowSize?: string;
	extraArgs?: string[];
}

/** What to spawn: the executable (run from its own folder) and its arguments. */
interface LaunchCommand {
	executable: string;
	args: string[];
}

interface DapRequest {
	seq: number;
	type: 'request';
	command: string;
	arguments?: unknown;
}

/**
 * A minimal, launch-only Debug Adapter Protocol implementation — this never actually
 * debugs anything (no breakpoints, no stack frames, no variables). It exists purely so a
 * project's own `.vscode/launch.json` can declare a `"type": "roves"` configuration and use
 * VS Code's ordinary Run and Debug UI (F5, the Debug Console, the stop button, a
 * `preLaunchTask`) to build and launch a game with Roves, instead of this extension
 * inventing its own settings/commands surface. `launch` does the real work (resolve/download
 * the shell, write `launch.json`/`steam_appid.txt` next to it, spawn it); `disconnect`/
 * `terminate` just kill that child process.
 */
class RovesDebugSession implements vscode.DebugAdapter {
	private static nextSeq = 1;

	private readonly sendMessageEmitter = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
	readonly onDidSendMessage = this.sendMessageEmitter.event;

	private child: ChildProcess | undefined;
	private readonly cancellation = new vscode.CancellationTokenSource();

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly outputChannel: vscode.OutputChannel,
		private readonly workspaceFolder: vscode.WorkspaceFolder | undefined
	) {}

	handleMessage(message: unknown): void {
		const request = message as DapRequest;
		if (request.type !== 'request') {
			return;
		}
		this.handleRequest(request).catch((error) => {
			this.outputChannel.appendLine(
				`[roves] internal error handling "${request.command}": ${(error as Error).stack ?? error}`
			);
		});
	}

	dispose(): void {
		this.cancellation.cancel();
		this.child?.kill();
	}

	private send(message: Record<string, unknown>): void {
		message.seq = RovesDebugSession.nextSeq++;
		this.sendMessageEmitter.fire(message as unknown as vscode.DebugProtocolMessage);
	}

	private sendResponse(request: DapRequest, body?: unknown, success = true, message?: string): void {
		this.send({ type: 'response', request_seq: request.seq, success, command: request.command, body, message });
	}

	private sendEvent(event: string, body?: unknown): void {
		this.send({ type: 'event', event, body });
	}

	private async handleRequest(request: DapRequest): Promise<void> {
		switch (request.command) {
			case 'initialize':
				this.sendResponse(request, { supportsConfigurationDoneRequest: true });
				this.sendEvent('initialized');
				return;
			case 'configurationDone':
				this.sendResponse(request);
				return;
			case 'launch':
				await this.launch(request);
				return;
			case 'disconnect':
			case 'terminate':
				this.cancellation.cancel();
				this.child?.kill();
				this.sendResponse(request);
				return;
			default:
				// Anything else (threads, stackTrace, scopes, ...) is real-debugging surface
				// this adapter deliberately doesn't implement — succeed with an empty body
				// rather than erroring, since VS Code probes some of these unconditionally.
				this.sendResponse(request, {});
		}
	}

	private async launch(request: DapRequest): Promise<void> {
		const args = (request.arguments ?? {}) as RovesLaunchRequestArguments;
		try {
			const command = await this.prepare(args);
			this.sendResponse(request);
			this.spawnRoves(command);
		} catch (error) {
			const message = error instanceof vscode.CancellationError ? 'Cancelled.' : (error as Error).message;
			this.sendResponse(request, undefined, false, message);
			this.sendEvent('terminated');
		}
	}

	/**
	 * Resolves/downloads the shell or player, points it at the workspace's dist folder and
	 * returns what to spawn. Tags from v0.9.0 on ship the CEF player; older ones the Servo shell.
	 */
	private async prepare(args: RovesLaunchRequestArguments): Promise<LaunchCommand> {
		const workspaceFolder = this.workspaceFolder ?? vscode.workspace.workspaceFolders?.[0];
		if (!workspaceFolder) {
			throw new Error('Open a folder or workspace first.');
		}

		const distFolder = args.distFolder ?? 'dist';
		const versionSetting = args.version ?? 'latest';
		const steam = args.steam ?? false;
		const steamAppId = (args.steamAppId ?? '').trim();
		const extraArgs = args.extraArgs ?? [];

		const distDir = path.resolve(workspaceFolder.uri.fsPath, distFolder);
		const indexHtml = path.join(distDir, 'index.html');
		if (!fs.existsSync(indexHtml)) {
			throw new Error(
				`No index.html found in "${distFolder}" (resolved to ${distDir}). Build your project first (see this configuration's "preLaunchTask"), or fix "distFolder" in launch.json.`
			);
		}

		const platform = currentPlatform();

		const { tag, cacheDir } = await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Window, title: 'Resolving Roves version…', cancellable: true },
			async (progress, token) => {
				const subscription = token.onCancellationRequested(() => this.cancellation.cancel());
				try {
					const tag = versionSetting === 'latest' ? await resolveLatestTag() : versionSetting;
					const cacheDir = path.join(
						this.context.globalStorageUri.fsPath,
						'shells',
						tag,
						platform + (steam ? '_steam' : '')
					);

					if (isExtracted(tag, cacheDir, platform)) {
						return { tag, cacheDir };
					}

					const assetName = assetFileName(platform, steam);
					const url = assetDownloadUrl(tag, assetName);
					const zipPath = path.join(os.tmpdir(), `roves-run-${tag}-${platform}${steam ? '-steam' : ''}.zip`);

					let lastPercent = 0;
					progress.report({ message: `Downloading ${assetName} (${tag})…` });
					await downloadFile(
						url,
						zipPath,
						(percent) => {
							const increment = percent !== undefined ? Math.max(0, percent - lastPercent) : undefined;
							if (percent !== undefined) {
								lastPercent = percent;
							}
							progress.report({ message: `Downloading ${assetName} (${tag})…`, increment });
						},
						this.cancellation.token
					);

					progress.report({ message: `Extracting ${assetName}…` });
					extractZip(zipPath, cacheDir);
					fs.rm(zipPath, { force: true }, () => undefined);

					return { tag, cacheDir };
				} finally {
					subscription.dispose();
				}
			}
		);

		const executable = locate(tag, cacheDir, platform);
		if (steam && steamAppId) {
			writeSteamAppId(executable, steamAppId);
		} else {
			removeSteamAppId(executable);
		}

		if (!usesCefPlayer(tag)) {
			writeLaunchConfig(executable, { distDir, windowSize: args.windowSize ?? '1280x720', extraArgs });
			return { executable, args: [] };
		}

		if (args.windowSize !== undefined) {
			this.outputChannel.appendLine(`[roves] "windowSize" is ignored by the Roves ${tag} player (Servo shell only, before v0.9.0).`);
		}
		const player = findCefPlayer(cacheDir, platform);
		ensureExecutable(player, platform);
		replaceGameDir(player.gameDir, distDir);
		return { executable, args: extraArgs };
	}

	private spawnRoves({ executable, args }: LaunchCommand): void {
		this.outputChannel.appendLine(`[roves] Launching ${[executable, ...args].join(' ')}`);

		const child = spawn(executable, args, { cwd: path.dirname(executable) });
		this.child = child;

		child.stdout?.on('data', (chunk: Buffer) => this.sendEvent('output', { category: 'stdout', output: chunk.toString() }));
		child.stderr?.on('data', (chunk: Buffer) => this.sendEvent('output', { category: 'stderr', output: chunk.toString() }));

		child.on('error', (error) => {
			this.sendEvent('output', { category: 'stderr', output: `Failed to launch: ${error.message}\n` });
			this.child = undefined;
			this.sendEvent('terminated');
		});

		child.on('exit', (code, signal) => {
			this.sendEvent('output', {
				category: 'console',
				output: `Exited (code ${code ?? 'null'}, signal ${signal ?? 'null'}).\n`,
			});
			this.child = undefined;
			this.sendEvent('exited', { exitCode: code ?? 0 });
			this.sendEvent('terminated');
		});
	}
}

/** The executable inside an extracted package: CEF player from v0.9.0 on, Servo shell before. */
function locate(tag: string, cacheDir: string, platform: RovesPlatform): string {
	return usesCefPlayer(tag) ? findCefPlayer(cacheDir, platform).executable : findShellBinary(cacheDir, platform);
}

function isExtracted(tag: string, cacheDir: string, platform: RovesPlatform): boolean {
	try {
		locate(tag, cacheDir, platform);
		return true;
	} catch {
		return false;
	}
}
