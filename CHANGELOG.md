# Change Log

All notable changes to the "roves-run" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## 0.3.0

- **Breaking:** runs the Roves CEF player (engine v0.9.0 and later) instead of the Servo shell.
  Versions before v0.9.0 and the `windowSize` property are no longer supported.
- The custom startup screen declared in the project's `package.json`
  (`"roves": { "splash": "./splash/splash.ts" }`) is shown, as in a packaged game.
- Your build is copied into the player at every launch and the player keeps its normal profile,
  so saves survive between runs. The window icon is your build's `icon.png`.
- Downloading, checking and unpacking players is now done by `@drincs/roves-cli`, the same code
  as `roves bundle`; its download cache is shared with the `roves` command.
- `"latest"` is the newest published patch of the player version this extension was made for.

## 0.2.0

- **Breaking:** replaced the `roves-run.run`/`roves-run.stop` commands, status bar item, and
  workspace/user settings with a `"type": "roves"` debug configuration in `.vscode/launch.json`
  instead — use VS Code's own Run and Debug UI (`F5`, a `preLaunchTask` to build first, the
  Debug Console, the stop button) rather than this extension's own settings/commands surface.
  It still isn't a real debugger (no breakpoints/variables/stack traces) — this only changes
  *how* you launch, not what happens once launched. The former settings
  (`distFolder`/`version`/`steam`/`steamAppId`/`windowSize`/`extraArgs`) are now properties of
  the launch configuration itself; see the README for the new `launch.json` shape.

## 0.1.1

- Renamed the extension's display name from "Roves Run" to just "Roves" — this extension may
  grow beyond running a project locally later. The underlying extension identifier
  (`DRincs-Productions.roves-run`) is unchanged, so this doesn't affect the published
  Marketplace listing's URL/identity, existing installs, or settings.

## 0.1.0

- Initial release: **Roves: Run**/**Roves: Stop** commands and a status bar item that
  download the right prebuilt Roves shell for your platform (cached in VS Code's own
  extension storage), point it at your project's `dist/` folder by absolute path, and
  launch it — no Rust/Python toolchain, nothing added to your project.
- Settings: `distFolder`, `version`, `steam`, `steamAppId`, `windowSize`, `extraArgs`.
