# Roves Run

Run a web project you've already built (`dist/`, or whatever you call it) locally with the
[Roves](https://github.com/DRincs-Productions/roves) player, straight from VS Code's own **Run
and Debug** view — no Rust or Python toolchain, and nothing added to your project. The
extension downloads the right prebuilt player for your OS once, keeps it outside your
workspace, and puts your `dist/` folder in it at every launch.

This isn't a real debugger — there are no breakpoints, no variables, no stack traces. It just
uses VS Code's Run and Debug UI (`F5`, the Debug Console, the stop button, a
`preLaunchTask`) as a launcher, since that UI already does everything a "build, then run this"
workflow needs, instead of this extension inventing its own settings/commands surface.

## How it works

Add a configuration to your project's `.vscode/launch.json`:

```json
{
	"version": "0.2.0",
	"configurations": [
		{
			"type": "roves",
			"request": "launch",
			"name": "Run with Roves",
			"preLaunchTask": "build",
			"distFolder": "dist"
		}
	]
}
```

(VS Code's own "Add Configuration…" in `launch.json`, or the Run and Debug view's
configuration dropdown, offers a **Roves: Run** snippet to start from.)

`preLaunchTask` is a plain VS Code task — e.g. in `.vscode/tasks.json`:

```json
{
	"version": "2.0.0",
	"tasks": [
		{
			"label": "build",
			"type": "shell",
			"command": "npm run build",
			"presentation": { "reveal": "silent", "close": true }
		}
	]
}
```

Press `F5` (or **Run and Debug** → select this configuration → the ▷ button). The first time,
this downloads `roves_shell_<platform>[_steam].zip` from
[Roves' GitHub releases](https://github.com/DRincs-Productions/roves/releases) for your
platform, showing progress in the status bar, and keeps the player in VS Code's own extension
storage, never inside your workspace. Every following run reuses it: your build is copied into
it at each launch, and saves survive between runs.

The game starts as it does when packaged with `roves bundle`: same player, same window icon
(`icon.png` in the build) and the custom startup screen your `package.json` declares:

```json
"roves": { "splash": "./splash/splash.ts" }
```

All of this is [`@drincs/roves-cli`](https://github.com/DRincs-Productions/roves-cli), bundled
in the extension; see [`src/player.ts`](src/player.ts).

Stop it from the debug toolbar's stop button, same as any other debug session. The player's own
stdout/stderr streams into the Debug Console.

## Launch configuration properties

| Property | Default | Description |
| --- | --- | --- |
| `distFolder` | `"dist"` | Folder (relative to the workspace root) containing your built `index.html`. |
| `version` | `"latest"` | Roves version to run (v0.9.0 or later), e.g. `"v0.10.5"` or `"v0.10.x"`. `"latest"` is the newest published patch of the version this extension was made for. |
| `steam` | `false` | Run the Steam-enabled player instead of the plain one. |
| `steamAppId` | `""` | Steam App ID to run with (writes `steam_appid.txt` next to the player executable). Only used when `steam` is enabled. |
| `extraArgs` | `[]` | Extra command-line arguments passed through to the player on launch. |

## Requirements

None — just a built project with an `index.html` somewhere. Steam builds still need Steam
running locally if you want `steam_appid.txt` to actually resolve to anything.

## Known limitations

- Downloaded players are kept per version/platform/Steam-variant under VS Code's global
  storage and never cleaned up automatically — delete them yourself (from the extension's
  storage folder) if you want to reclaim disk space from old versions.
- CEF player on Linux: if your distribution restricts unprivileged user namespaces (Ubuntu
  23.10+), Chromium's sandbox needs a setuid `chrome-sandbox` in the cached player folder:
  `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.
- CEF player on macOS: the `.app` is not code-signed as a bundle (no resource seal), so
  replacing its `Contents/Resources/game` with your build is fine for local runs.
- DLC and mods are not added: package the game with `roves bundle` to test them.
