# Change Log

All notable changes to the "roves-run" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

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
