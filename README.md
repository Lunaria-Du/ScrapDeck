![ScrapDeck](docs/banner.png)

# ScrapDeck

[![Latest release](https://img.shields.io/github/v/release/Lunaria-Du/ScrapDeck?label=release&color=f8c537)](../../releases/latest)
[![Build](https://github.com/Lunaria-Du/ScrapDeck/actions/workflows/release.yml/badge.svg?branch=main)](../../actions/workflows/release.yml)
[![Downloads](https://img.shields.io/github/downloads/Lunaria-Du/ScrapDeck/total?color=blue)](../../releases)
[![Last commit](https://img.shields.io/github/last-commit/Lunaria-Du/ScrapDeck)](../../commits/main)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)](LICENSE)
<br>
![Linux](https://img.shields.io/badge/Linux-Steam%20%2F%20Proton-FCC624?logo=linux&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-portable%20.exe-0078D6)
![Scrap Mechanic](https://img.shields.io/badge/game-Scrap%20Mechanic-e8a33d)
![Electron](https://img.shields.io/badge/app-Electron-47848F?logo=electron&logoColor=white)
![Lua](https://img.shields.io/badge/connector-C%2B%2B%20%2B%20Lua-2C2D72?logo=lua&logoColor=white)
[![Written with Claude](https://img.shields.io/badge/written%20by-Claude%20%28AI%29-D97757?logo=claude&logoColor=white)](#about-ai)

**A companion toolkit for Scrap Mechanic, for Linux and Windows.**

ScrapDeck is a desktop app that plugs into your Scrap Mechanic game: cheats, building and mining
helpers, teleports, item spawning, materials lists, blueprint and achievement managers, world
backups and more, all from one window, with hotkeys that work in game.

It started as a rebuild of the *Scrap Mechanic Toolkit*, which does not run well on Linux / Proton,
and grew from there.

> [!NOTE]
> ScrapDeck is a fan-made project. It is **not affiliated with, endorsed by or supported by Axolot Games**.
> "Scrap Mechanic" is a trademark of Axolot Games.

> [!IMPORTANT]
> ScrapDeck was **written by an AI** (Claude, by Anthropic), directed and tested in game by a human.
> See [About AI](#about-ai) for why, and what it means for you.

- [Highlights](#highlights)
- [Features](#features): [Toolkit](#toolkit) · [Players](#players) · [Positions](#positions) ·
  [Items](#items) · [Materials](#materials) · [Blueprints](#blueprints) ·
  [Achievements](#achievements) · [Mods](#mods) · [Settings](#settings) · [Log](#log)
- [Download](#download) · [Getting started](#getting-started)
- [How it works](#how-it-works)
- [About AI](#about-ai)
- [Building from source](#building-from-source) · [Releases](#releases) · [Contributing](#contributing)

## Highlights

- **Works the same on Linux (Steam / Proton) and Windows.** Installs itself into the game, connects
  on its own, remembers your settings.
- **Never changes the game's files**: multiplayer keeps working, friends install nothing, and
  **achievements stay enabled**.
- **Hotkeys in game** for every toolkit feature, and chat commands.
- **Multiplayer aware**: the host decides what a friend who also has ScrapDeck may use.
- **Works without the game** for everything that does not need it (items, materials lists,
  blueprints, backups), and has a **demo mode** with a fake game to try the interface.

## Features

ScrapDeck has ten screens. Each one is described below.

### Toolkit

![Toolkit](docs/screenshots/toolkit.png)

One card per feature, in six categories, with a search field. Each card is a **button** or an
**on / off switch**, some with a choice (a speed, a colour, a mode…), and almost all can get a
**hotkey** (any key or mouse button, with Ctrl / Shift / Alt) that works while you play. Switches
marked "remembered" are turned back on by themselves when a world loads.

Badges on each card:
- **All players**: a setting of the whole game (it acts on the server, for everyone).
- **You only**: acts on your character, what you aim at, or your screen.
- **WIP**: work in progress, it works in part and is still being tuned (hover the badge to read more).
- **Buggy**: works, with a known limit (hover the badge to read it).

The **Guest** column says what a friend who has ScrapDeck can use in *your* game (see
[Players](#players)): **Always** (only changes their own screen), **Self only** (if you allow at
least "Self only"), **Everything** (if you allow "Everything"), or **Host only**.

#### Character

| Feature | What it does | Scope | Guest |
|---|---|---|---|
| Quick heal | Restores 25 HP. | You only | Self only |
| Revive | Gets you up when you are downed. | You only | Self only |
| Restore breath | Refills your breath under water. | You only | Self only |
| Perks | Gives the burger buffs: bonus health, hammer speed, fall protection, high jump, or all four (lost on death, like in the game). | You only | Self only |
| Ragdoll | You fall and stay on the ground until you turn it off. | You only | Self only |
| Speed hack | Walk and run faster: × 1.5, 2, 3, 5 or 10 (the last choice is remembered). | You only | Self only |
| No clip | Fly through everything, including the rock of the mines. Space up, Ctrl down, Shift fast; speeds are remembered. | You only | Self only |
| Mark position / Recall | Saves where you stand, then takes you back there. | You only | Self only |
| Waypoint teleport | Opens [Positions](#positions). | You only | Self only |
| Retrieve death bag | Brings your death bags to you. | You only | Self only |
| Pick up loot around | Every loot item on the ground within 15–100 m goes into your inventory (not ore chunks, which you carry to an Ore Collector). | You only | Self only |
| Activate target object | Uses what you aim at: keycard readers, elevator buttons, locked buttons… | You only | Everything |

#### Game

| Feature | What it does | Scope | Guest |
|---|---|---|---|
| Invulnerable | No damage for anyone. | All players | Host only |
| Infinite ammo | Ammo is not consumed. | All players | Host only |
| Infinite fuel | Fuel is not consumed. | All players | Host only |
| No raids | Planting starts no raid; crops waiting for a raid become harvestable. | All players | Host only |
| No aggro | Bots cannot target players. | All players | Host only |
| Disable Seeker Bot | No Seeker Bot at all (the current one is removed). | All players | Host only |
| Time of day | Noon, dawn, morning, evening, night or midnight (Survival and Creative). | All players | Host only |
| Weather | Clear, rain, thunder, cloudy or drizzle, for a while (Survival and Creative). | All players | Host only |
| Freeze time | Stops the day cycle (Survival and Creative). | All players | Host only |
| All recipes unlocked | Every Craftbot recipe, while it is on. | All players | Host only |
| Creative inventory | Unlimited inventory. | All players | Host only |
| No building restrictions | Build and remove anywhere, even where Survival forbids it. | All players | Host only |

#### Creatures

| Feature | What it does | Scope | Guest |
|---|---|---|---|
| Kill target | The creature you aim at (150 m): **kill** (it really dies: loot and parts) or **delete** (it just disappears; the only way for the Baby Woc). | You only | Everything |
| Kill around | Same for every creature within 15, 50 or 200 m, except the Wocs. | You only | Everything |
| Unit spawner | Spawns a bot or animal where you look (10 m): totebots, haybots, tapebots, Farmbot, Trashbot, cablebot, minerbot, seedbot, lootbot, worm, Woc, baby Woc… | You only | Everything |

#### Building

| Feature | What it does | Scope | Guest |
|---|---|---|---|
| Copy target object | The part or block you aim at goes into your inventory. | You only | Self only |
| Bulk paint | Paint one part with the Paint Tool, the rest follows: **section** (everything welded to it), **block** (same type in the whole creation), **colour** (same colour in the whole creation), **block + colour**, or **all**. Buggy: on the host's screen only, a single-cell block attached to a bearing may need a trip on the Lift to show its new colour. | You only | Everything |
| Undo bulk paint | Puts back the colours your last bulk paint changed. | You only | Everything |
| Mirror build *(WIP)* | On your Lift, what you place, remove, paint or wire on one side is mirrored on the other side: X, Y, or both (4 copies, handy for a car). A ghost plate shows the mirror. Pieces are taken from your inventory in Survival. | You only | Self only |
| Toggle destructibility | Makes the creation you aim at indestructible, or destructible again (saved in the world). | You only | Everything |
| Lift import & delete | Brings back the Lift's "import blueprint" and "delete creation" buttons in Survival. | You only | Self only |
| No Lift limits | Place the Lift anywhere and raise it up to 62 m. | You only | Self only |
| Custom paint swatch | Your own colour in the last swatch of the Paint Tool. | You only | Self only |
| Block replacement | *Planned*: swap a block in place. | | |

#### Mining

| Feature | What it does | Scope | Guest |
|---|---|---|---|
| Super Hammer *(WIP)* | Your hammer digs every material in a 4.5 m ball a bit above where you aim (ore drops on the ground; bedrock needs *Destructible bedrock*), breaks every ore and deposit in one hit (coralium, aurumite, quartz, lemonium, crystalium trees, Matrixium and Disconite deposits included), and hits bots 5× harder and 3× farther. | You only | Self only |
| Mine compass *(WIP)* | In the mines, your compass shows the gems, the Mining hub stations, elevators and structures all the time, and Matrixium, Disconite, crystalium and coralium when you are near. | You only | Host only |
| Easy Prospector | Prospectors wash an ore in 15 s instead of 40–60 s and drink much less water (while a player is nearby). | All players | Host only |
| Destructible bedrock | Drills, the Super Hammer and the normal hammer dig every terrain, bedrock included. | All players | Host only |
| Claygun material | Choose what the Claygun shoots: rock, rich ore, ore, bedrock… (depends on the world). | All players | Host only |
| Ore Collector ingots | Ore Collectors also pick up the five kinds of ingots, to carry them easily. | All players | Host only |

#### Display

These only change **your own screen**.

| Feature | What it does | Scope | Guest |
|---|---|---|---|
| Surface compass *(WIP)* | Your compass shows the places around you (warehouses, ruins, camps, Growlabs, stations…), up to a distance you choose (300 m by default). | You only | Host only |
| Full bright | No fog, full lighting. | You only | Always |
| No fog | Removes the fog, keeps the normal lighting. | You only | Always |
| Unlimited render distance | Draws the world up to its border (heavier). | You only | Always |
| Unlimited LOD range | Keeps distant objects visible. | You only | Always |
| Full detail | The most detailed models at any distance. | You only | Always |

Every toolkit feature also has a **chat command** in game (for example `/noclip on 8 32` or
`/bulkpaint on colour`). Type `/` in the game's chat to see them.

### Players

![Players](docs/screenshots/players.png)

The players in your game, with their health, their world and their distance to you.
For each player: **teleport to them**, **bring them to you**, **heal**, **revive**, **give perks**,
**give an item**, **bring back their death bags**. A **Regroup** button brings everyone to you.

**Guest mode.** Only the host needs ScrapDeck: friends install nothing. But a friend who also has
ScrapDeck can use it in your game if you allow it. When they join, you choose their level:
**nothing**, **self only** (features on themselves) or **everything**; the choice is remembered
per player, and everything a guest does is written in your log.

### Positions

![Positions](docs/screenshots/positions.png)

- **Saved positions**: save where you stand under a name and an icon, rename them, teleport back,
  in any world of any save (the main world, the mines, a warehouse…).
- **Known places** of the main world, found in the game's own map data: warehouses, the 7 Growlabs,
  the Hideout, the Packing Stations, every Mechanic Station, the farmers' side quests (with their
  real names), the Farmbot scrapyard, the start area, and the beacons you placed. Teleporting there
  is safe: you are invulnerable for a moment and land on the ground.

### Items

![Items](docs/screenshots/items.png)

Search the 1,262 items of the game by name or internal name, with their icon, and give yourself
any quantity. The list is read from the game's files, so you can search **without the game
running**; it is read again by itself after a game update.

### Materials

![Materials](docs/screenshots/materials.png)

Shopping lists for your builds. Make a list of items and quantities (or turn a blueprint into a
list in one click), then, while you play, ScrapDeck **counts live** what you carry and what is in
the chest or container you look at. Tick what is done, and **give yourself what is missing** with
one button. Lists can be prepared without the game.

### Blueprints

![Blueprints](docs/screenshots/blueprints.png)

All your saved creations, with their image, plus your **Steam Workshop** subscriptions (read only).

- Rename, write a description, set a blueprint aside or restore it (nothing is deleted for good).
- Change its image with any picture, or go back to the original.
- See its materials, or turn them into a [materials list](#materials).
- **Spawn it straight on your Lift**, in game, so a big creation never falls or lags *(WIP)*.
- Make a **mirrored copy**, saved as a new blueprint (bearings, pistons and the direction of motors
  are mirrored too) *(WIP)*.

### Achievements

![Achievements](docs/screenshots/achievements.png)

Your Steam achievements for Scrap Mechanic, with their images, dates and progress, read and
changed **directly through Steam** (works as soon as the game is running, even in the main menu).
**Unlock** or **lock** any of them. ScrapDeck can also **keep achievements working** when other
mods that change game files would normally block them.

### Mods

![Mods](docs/screenshots/mods.png)

For the mods that change the game's files (the kind you copy into the game folder). ScrapDeck keeps
a copy of every original file it replaces, and **puts your mods back after a Steam update** of the
game, which otherwise removes them. A short fingerprint lets you check that you and your friends
have exactly the same game files (the game refuses players whose files differ), and two reports can
be compared to see which files differ.

### Settings

![Settings](docs/screenshots/settings.png)

- **Connector**: install, update or remove it in the game (the game must be closed). ScrapDeck also
  warns you after a Steam update of the game.
- **World backups**: when a world loads, its save is copied into ScrapDeck's own folder (not the
  game's Save folder, which goes to Steam Cloud). You choose how many automatic copies to keep, can
  make one by hand (kept until you delete it), **restore** one in a click (the current state is
  copied first) or delete one.
- **AI log assistant** (optional): see [Log](#log).
- **What's new**: the changelog ([CHANGELOG.md](CHANGELOG.md)), also shown when the connector needs
  an update. ScrapDeck tells you when a newer version is out on GitHub (can be turned off).
- **Demo mode**, the game folder, and your data folder.

### Log

![Log](docs/screenshots/log.png)

Everything ScrapDeck did, newest first: each action, its result, and why something failed.

The optional **AI log assistant** (Google Gemini, with your own free API key) reads the technical
logs when something goes wrong (or when you ask) and explains the problem in plain words, with what
to try. Only logs are sent, with your user name and Steam ID removed. It is off until you add a key.

## Download

[![Download the latest version](https://img.shields.io/github/v/release/Lunaria-Du/ScrapDeck?label=download&style=for-the-badge&color=f8c537)](../../releases/latest)

Get the latest version from the [**Releases**](../../releases) page:

| System | File |
|---|---|
| Linux | `ScrapDeck-<version>.AppImage` |
| Windows | `ScrapDeck-<version>.exe` (portable: no installation, just run it) |

Each release also lists the **SHA-256 checksums** of its files (`SHA256SUMS.txt`) and is built
automatically by GitHub Actions from the source code of that release, so you can check what you run
(see [Verifying a download](#verifying-a-download)).

## Getting started

1. **Close Scrap Mechanic.**
2. Start ScrapDeck. On Linux, make the AppImage executable first (`chmod +x ScrapDeck-*.AppImage`).
3. ScrapDeck finds your game and offers to **install its connector**. Accept.
4. Launch the game and load a world: ScrapDeck connects on its own (top right: **Connected**).
5. In the Toolkit, click a card's **Not set** button and press a key to give it a hotkey.

After a Steam update of the game, ScrapDeck may ask you to install the connector again.

## How it works

ScrapDeck has two parts that talk to each other: **the app**, on your desktop, and **the connector**,
inside the game.

```mermaid
flowchart LR
    subgraph PC["Your computer"]
        subgraph APP["ScrapDeck app (Electron)"]
            UI["10 screens<br/>+ hotkey settings"]
            DB[("Local database<br/>SQLite")]
            BK["World backups"]
            FILES["Game files reader<br/>items, icons, fonts,<br/>blueprints, map"]
        end
        subgraph GAME["Scrap Mechanic (the host's game)"]
            LOADER["Mod loader<br/>vcruntime140_1.dll"]
            DLL["Connector DLL<br/>ScrapDeck.dll"]
            LUA["Connector Lua scripts<br/>one per feature"]
            ENGINE["Game engine<br/>+ the game's own scripts"]
        end
    end
    STEAM["Steam"]
    GEMINI["Google Gemini<br/>(optional)"]
    FRIENDS["Friends' games"]

    UI --- DB
    UI <-->|"orders and replies<br/>127.0.0.1 only + secret token"| DLL
    LOADER -->|"loads at start"| DLL
    DLL -->|"loads into the game's Lua"| LUA
    LUA -->|"same functions as<br/>the game's scripts"| ENGINE
    DLL -.->|"a few checked<br/>memory patches"| ENGINE
    DLL -.->|"achievements"| STEAM
    UI -.->|"logs only"| GEMINI
    ENGINE <-->|"normal multiplayer"| FRIENDS
```

**1. Installing.** With the game closed, the app copies the connector into the game's
`Release/DLLModules` folder: one DLL and the Lua scripts. If no mod loader is installed yet, it also
installs [SM-DLL-Injector](https://github.com/QuestionableM/SM-DLL-Injector), which replaces
`vcruntime140_1.dll` (the original file is kept next to it) and loads every DLL of that folder when
the game starts. The app compares its files with the game's and offers an update when they differ.

**2. Inside the game.** The DLL waits for the game to start a world. When the game script of the
world (Survival, Creative or Challenge) starts on the **host's** game, the DLL loads the Lua scripts
into that same script environment, so they can call exactly what the game's own scripts call.
Some actions need the scripts of a world (aiming, the list of creatures, digging…): the Lua core
passes them to the world scripts and gets the answer back. When the world closes, the DLL notices
and gets ready for the next one.

**3. Talking.** The DLL listens on `127.0.0.1:38799` (your computer only, never the network). The
app connects, gives a **secret token** (written by the app next to the connector), then sends one
line per order and gets one line back. Orders are queued and run by the Lua scripts on the game's
own tick, so they never race with the game.

```mermaid
sequenceDiagram
    actor You
    participant App as ScrapDeck app
    participant DLL as Connector DLL
    participant Lua as Lua scripts (game tick)
    participant World as World scripts
    You->>App: Click "Kill around" (or press its hotkey in game)
    App->>DLL: 12 killaround kill 15
    DLL->>Lua: queued until the next game tick
    Lua->>World: list the creatures nearby
    World-->>Lua: 3 creatures, killed
    Lua-->>DLL: 12 ok Killed 3 creatures
    DLL-->>App: reply
    App-->>You: message + line in the Log
```

**4. Hotkeys.** The DLL reads your hotkeys itself, only while the game window is in front and
you are not typing in the chat, runs the order, and tells the app so its switches stay in sync.

**5. Memory patches.** A few features cannot be done from the game's scripts: no clip in the
mines, Lift limits, render distance, level of detail, achievements, destructible bedrock. The DLL
changes a few bytes of the game **in memory**, only while the game runs. Each place is found by its
exact bytes and checked first: if the game was updated and the code is not the expected one, the
feature says "not supported" and nothing is changed.

**6. The app.** It keeps its data in a local SQLite database (positions, hotkeys, settings, lists,
log, backups list…), on your computer only. It reads the game's own files at run time (item names,
icons, fonts, blueprints, the map's places) and **never copies them** into ScrapDeck.

**7. Multiplayer.** Everything runs in the host's game, which is the game server: friends play
normally, with nothing to install. A friend who also has ScrapDeck sends their requests to the
host's connector through the game's own network; the host's connector checks what that player is
allowed to do first.

**What is never touched**: the game's Lua, JSON and asset files. That is why multiplayer keeps
working (the game compares these files between players) and why achievements stay enabled (the
in-game Mods menu is not used).

The connector writes a log in `Scrap Mechanic/Release/DLLModules/ScrapDeck.log`. Please attach it
to any bug report.

## About AI

**ScrapDeck was written by an AI**: Claude (by Anthropic), in Claude Code. That covers the code
(the C++ DLL, the Lua scripts, the app), the research in the game's code, and the documentation,
this README included. The maintainer did not write the code. They directed the project: the ideas
and priorities, every design decision, and above all **testing each feature in the real game**,
alone and in multiplayer, coming back with logs and screenshots until it worked.

Why it was made this way rather than by a person coding it:

- **It began as a school project** about building an application with AI tools. Using an AI to
  write it was the point of the exercise, not a shortcut.
- **It needs many different skills at once**: reading the game's machine code, writing a Windows
  DLL in C++, the game's Lua API, a cross-platform desktop app. Learning all of that first would
  have taken months for a hobby tool; with the AI, the maintainer could focus on what the tool
  should do and on checking that it really does it.
- **The original toolkit was unusable on Linux**, and this was the quickest way to get a working
  replacement for the maintainer and their friends.

What it means for you:

- Treat it like any hobby project: it is tested in game on the maintainer's setup, not audited.
- Nothing is hidden: all the code is here, and every release is built from it by GitHub Actions.
- Bug reports, reviews and pull requests are welcome, from people and their tools alike.

## Antivirus warnings (Windows)

The connector is loaded through a mod loader that replaces `vcruntime140_1.dll` in the game folder.
Some antivirus software, including Windows Defender, flags this kind of loader even when it is
harmless. If that happens:

- check that your download matches the checksums of the release (below);
- you can read every line of code in this repository, and the release files are built from it
  by GitHub Actions.

## Verifying a download

On Linux:

```sh
sha256sum -c SHA256SUMS.txt --ignore-missing
```

On Windows (PowerShell):

```powershell
Get-FileHash .\ScrapDeck-<version>.exe -Algorithm SHA256
```

Compare the result with the line in `SHA256SUMS.txt`.

When the repository is public, release files also carry a GitHub **build provenance attestation**.
With the [GitHub CLI](https://cli.github.com/):

```sh
gh attestation verify ScrapDeck-<version>.AppImage --repo <owner>/ScrapDeck
```

## Building from source

You need **Node.js 20+** and **MinGW-w64** (to build the connector DLL from Linux), plus **LuaJIT**
to run the Lua tests.

```sh
# 1. The connector DLL
connector/build.sh                      # -> connector/build/ScrapDeck.dll

# 2. The Lua tests (no game needed: a fake game loads every connector file)
luajit connector/tests/fake_game.lua
luajit connector/tests/fake_game.lua creative

# 3. The app (bundles the connector, then builds the AppImage)
tools/build_appimage.sh
```

The Windows version (`ScrapDeck-<version>.exe`) can be built from Linux with
`tools/build_windows.sh`, which runs electron-builder in the `electronuserland/builder:wine`
container (needs podman). On Windows itself: `cd app && npm ci && npm run dist:win`, after copying
the connector into `app/resources/connector/` (`ScrapDeck.dll` + `lua/`).

`tools/build_dll.sh` builds the DLL in a podman container, for systems without MinGW.

Without the game, `npm run demo` (in `app/`) starts the app with a fake game.

## Releases

Every push to `main` is built and tested by GitHub Actions. When the `version` in `app/package.json`
has no release yet, the release `v<version>` is then created and published automatically, with the
Linux and Windows files, the connector alone and the checksums. To publish a new version, change
that number and push. A version with a dash (`1.2.0-beta.1`) is published as a pre-release.

## Contributing

Bug reports and ideas are welcome in the [Issues](../../issues). For a bug, please include your
ScrapDeck version, your system and the `ScrapDeck.log` file.

Pull requests are welcome too. By contributing, you agree that your code is released under the
same license as the project (GPL-3.0-or-later). Code comments are in French.

## Credits

- [Scrap Mechanic Toolkit](https://www.nexusmods.com/scrapmechanic/mods/57) by JaceTheGrayOne.
  ScrapDeck started as a replacement for it and grew into a companion app; its toolkit part covers
  the same ground. No code was copied, though a few memory patches (no clip, the Lift menu, display
  settings) follow the approach the Toolkit uses.
- [SM-DLL-Injector](https://github.com/QuestionableM/SM-DLL-Injector) by QuestionableM, the mod
  loader shipped with ScrapDeck (GPL-3.0). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Scrap Mechanic by [Axolot Games](https://www.scrapmechanic.com/).

## License

ScrapDeck is free software, released under the **GNU General Public License v3.0 or later**
(GPL-3.0-or-later). You can use, study, share and change it. If you share a modified version,
it must stay under the same license, with its source code. See [LICENSE](LICENSE).
