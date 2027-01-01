import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ChildProcess, spawn } from 'child_process';
import { preparePlayer } from './player';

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
 * inventing its own settings/commands surface. `launch` does the real work (`preparePlayer`,
 * then spawn it); `disconnect`/`terminate` just kill that child process.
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

	/** Puts the workspace's build in the player (downloaded once) and returns what to spawn. */
	private async prepare(args: RovesLaunchRequestArguments): Promise<LaunchCommand> {
		const workspaceFolder = this.workspaceFolder ?? vscode.workspace.workspaceFolders?.[0];
		if (!workspaceFolder) {
			throw new Error('Open a folder or workspace first.');
		}

		const distFolder = args.distFolder ?? 'dist';
		const distDir = path.resolve(workspaceFolder.uri.fsPath, distFolder);
		if (!fs.existsSync(path.join(distDir, 'index.html'))) {
			throw new Error(
				`No index.html found in "${distFolder}" (resolved to ${distDir}). Build your project first (see this configuration's "preLaunchTask"), or fix "distFolder" in launch.json.`
			);
		}

		const executable = await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Window, title: 'Roves' },
			(progress) => {
				let lastPercent = -1;
				return preparePlayer({
					distDir,
					version: args.version ?? 'latest',
					steam: args.steam ?? false,
					steamAppId: (args.steamAppId ?? '').trim(),
					storageDir: this.context.globalStorageUri.fsPath,
					log: (message) => this.outputChannel.appendLine(`[roves] ${message}`),
					onStage: (stage, version) => progress.report({ message: `${stage} (${version})…` }),
					onProgress: ({ received, total }) => {
						const percent = total ? Math.floor((received / total) * 100) : -1;
						if (percent !== lastPercent) {
							lastPercent = percent;
							progress.report({ message: `downloading ${percent}%…` });
						}
					},
				});
			}
		);
		// Stopped while the player was being prepared.
		if (this.cancellation.token.isCancellationRequested) {
			throw new vscode.CancellationError();
		}
		return { executable, args: args.extraArgs ?? [] };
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
