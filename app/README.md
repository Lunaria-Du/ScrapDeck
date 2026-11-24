# ScrapDeck app

The desktop app (Electron). It installs the connector into the game, connects to it on its own and
sends it orders. See the [main README](../README.md) for what it does and how the parts fit together.

## Run it

You need Node.js 20 or newer.

```sh
npm ci          # once
npm start       # the app
npm run demo    # the app with a fake game (no Scrap Mechanic needed)
```

Demo mode can also be turned on in Settings, or with `--demo` on a built AppImage.

The app carries the connector and installs it in the game itself: put the connector in
`resources/connector/` first (`ScrapDeck.dll` and `lua/`). `tools/build_appimage.sh` does it for you.

## Build it

| Command | Output |
|---|---|
| `tools/build_appimage.sh` (from the project root) | copies the connector into `resources/connector/`, builds `dist/ScrapDeck-<version>.AppImage` and copies it to the project root as `ScrapDeck.AppImage` |
| `tools/build_windows.sh` (from the project root) | same for Windows, built in a Wine container: `ScrapDeck.exe` |
| `npm run dist:linux` | `dist/ScrapDeck-<version>.AppImage` |
| `npm run dist:win` | `dist/ScrapDeck-<version>.exe` (portable: no installation) |

The version is the `version` field of `package.json`; pushing a new version to `main` publishes a
release (see the main README).

## Files

| Path | What it is |
|---|---|
| `src/main.js` | Main process: the window, the link with the game, and every action the interface can ask for (IPC). |
| `src/preload.js` | The only functions the interface is allowed to call. |
| `src/connector.js` | The TCP link with the connector: connects and reconnects, gives the security token, sends orders, receives replies and events. |
| `src/demo.js` | The fake game of demo mode. |
| `src/install.js` | Checks and installs the connector in the game (and a mod loader if there is none), removes the old `SMCommands` connector. |
| `src/gamedir.js` | Finds the Scrap Mechanic folder in the Steam libraries. |
| `src/gameupdate.js` | Notices Steam updates of the game. |
| `src/saves.js` | World backups: copy of the loaded save, restore. |
| `src/items.js` | The game's item list (names, internal names, icons), read from the game files. |
| `src/blueprints.js` | Blueprints: list, edit, set aside, images, materials, staging for "Spawn on Lift". |
| `src/mirror.js` | Mirrored copy of a blueprint. |
| `src/mods.js` | The Mods page: "file" mods, original files, putting mods back after an update, fingerprint. |
| `src/png.js` | Small PNG encoder (achievement icons). |
| `src/db.js` | The local database (SQLite through sql.js: nothing to compile). |
| `src/ai/` | The optional AI log assistant (Google Gemini). Self-contained: deleting the folder removes the feature. |
| `src/renderer/` | The interface: `index.html`, `style.css`, `app.js`, `keys.js` (hotkey capture). |
| `src/renderer/features.js` | The list of Toolkit features (see the comment at the top for every field). |
| `resources/loader/` | SM-DLL-Injector v1.8 by QuestionableM (GPL-3.0), shipped unmodified; see `SOURCE.md`. |
| `resources/connector/` | Filled by the build scripts; not in Git. |
| `build/` | The app icon. |
| `tests/` | Tests of the Mods page: `node tests/mods_test.js` (`run_in_wine.js` runs them under Wine and writes the output to a file). |

## Add a Toolkit feature

1. Write the order in the connector (see [connector/README.md](../connector/README.md)).
2. Add a line in `src/renderer/features.js` with `order: '<order name>'`. A line without `order`
   is shown greyed out as "Soon".

## Local database

`scrapdeck.db`, in the app's data folder (Linux: `~/.config/scrapdeck/`, Windows:
`%APPDATA%\scrapdeck\`; Settings shows the exact path and has an "Open folder" button). Any SQLite
reader can open it, for example DB Browser for SQLite.

| Table | Content |
|---|---|
| `positions` | Saved positions: name, world, x, y, z, yaw, pitch, icon, date |
| `hotkeys` | Hotkeys: feature, modifier keys, key, label |
| `settings` | Key / value settings: switches to turn back on, backups, AI, security token, tab order, game folder… |
| `activity_log` | The log: date, action, details, success (last 2,000 lines) |
| `backups` | World backups: date, world, file, size, automatic or not |
| `guest_levels` | What each guest who has ScrapDeck may do: none, self, all |
| `material_lists`, `material_items` | Materials lists, and their items: name, uuid, quantity, ticked |
| `items` | The game's items: uuid, name, title, internal name, source, has an icon, description |
| `diagnoses` | AI diagnoses: trigger, model, status, summary, cause, actions |
