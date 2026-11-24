# Mod loader: SM-DLL-Injector v1.8

`vcruntime140_1.dll` in this folder is **SM-DLL-Injector v1.8** by **QuestionableM**, unmodified.
It is not part of ScrapDeck: it is a separate program, shipped with ScrapDeck for convenience.

- License: GNU General Public License v3.0 (see `LICENSE` in this folder).
- Source code: https://github.com/QuestionableM/SM-DLL-Injector (release v1.8)
- MD5 of the shipped file: 78d9edcca31f640f8c37484fa6fb7461

What it does: it replaces the game's `Release/vcruntime140_1.dll` (the original is renamed
`vcruntime140_1_.dll`) and loads every DLL found in `Release/DLLModules` when the game starts.
Add `-noinject` to the game's Steam launch options to start the game without any module.

ScrapDeck only installs it when no mod loader is present in the game.
