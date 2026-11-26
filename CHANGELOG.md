# Change Log

All notable changes to the "roves-run" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## 0.3.0

- Supports the Roves CEF player shipped from engine **v0.9.0** on (now what `"latest"`
  resolves to), alongside the older Servo shell, which still runs for any `version` below
  v0.9.0. The version is checked after resolving `"latest"`.
- CEF player launch: `distFolder` is copied into the cached player's `game/` folder on every
  launch (the `.app`'s `Contents/Resources/game` on macOS), so the player's normal persistent
  profile is used and saves survive between runs. `steam_appid.txt` goes next to the
  player executable (`Contents/MacOS` on macOS). `extraArgs` are passed through.
- `windowSize` is Servo-only: the CEF player ignores it and the Output channel says so.
- Downloads are now extracted atomically and keep Unix file modes and symlinks, so the macOS
  and Linux executables (and Linux's `chrome-sandbox`) stay executable.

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
