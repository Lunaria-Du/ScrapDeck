# Third-party notices

ScrapDeck is released under the GNU General Public License v3.0 or later (see [LICENSE](LICENSE)).
It ships with, or depends on, the following third-party software.

## Shipped with ScrapDeck

### SM-DLL-Injector (mod loader)

- **Author**: QuestionableM
- **Version**: 1.8 (MD5 of the shipped file: `78d9edcca31f640f8c37484fa6fb7461`)
- **License**: GNU General Public License v3.0
- **Source code**: https://github.com/QuestionableM/SM-DLL-Injector (release v1.8)
- **Where**: `app/resources/loader/vcruntime140_1.dll`, with its license in `app/resources/loader/LICENSE`

ScrapDeck copies this loader into the game folder (as `vcruntime140_1.dll`, keeping the original
file next to it) so that the game loads the ScrapDeck connector. It is shipped unmodified.

## Used to build the app

The app is built with [Electron](https://www.electronjs.org/) (MIT) and
[electron-builder](https://www.electron.build/) (MIT). It uses:

| Library | License | Used for |
|---|---|---|
| [sql.js](https://github.com/sql-js/sql.js) | MIT | the local database (SQLite compiled to WebAssembly) |
| [adm-zip](https://github.com/cthackers/adm-zip) | MIT | reading and writing zip files (mods page) |
| [diff](https://github.com/kpdecker/jsdiff) | BSD-3-Clause | comparing files (mods page) |

The full list of JavaScript dependencies and their licenses is in `app/package-lock.json`; the
licenses of the packages bundled in a release are included in that release.

The connector DLL is built with MinGW-w64 and statically linked with its C++ runtime (libstdc++,
GPL with the GCC Runtime Library Exception, and the MinGW-w64 runtime, under permissive licenses).

The app shows the game's own fonts and icons, read from the player's game folder at runtime (see below).

## Not shipped

ScrapDeck does **not** include any file from Scrap Mechanic. The game's fonts, icons and scripts are
read from the player's own game folder at runtime and are never copied into ScrapDeck or this
repository. Scrap Mechanic is © Axolot Games.
