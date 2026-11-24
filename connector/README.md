# ScrapDeck connector

The part of ScrapDeck that runs inside the game: a DLL loaded by the mod loader (folder
`Release/DLLModules`), and the Lua scripts it loads into the host's game. It receives the app's
orders and runs them. See the [main README](../README.md) for the big picture.

## Files

| Path | What it is |
|---|---|
| `src/scrapdeck.cpp` | The DLL: loads the Lua scripts, local network, hotkeys, memory patches, Steam achievements. |
| `lua/_core.lua` | The Lua core: chat commands, orders from the app, timers, the bridge to world scripts. |
| `lua/_helpers.lua` | Shared helpers: teleporting, aiming, the host's character… |
| `lua/_guests.lua` | Guest mode (a player who has ScrapDeck in someone else's game). |
| `lua/*.lua` | One feature per file (`heal.lua`, `noclip.lua`, `bulkpaint.lua`…). Loaded in alphabetical order, so the `_` files come first. |
| `tests/fake_game.lua` | A fake game that loads every Lua file and sends a few orders. |
| `build.sh` | Builds `build/ScrapDeck.dll` with MinGW-w64 (from Linux). |

Code comments are in French.

## Build and test

```sh
./build.sh                                  # -> build/ScrapDeck.dll  (needs x86_64-w64-mingw32-g++)
luajit tests/fake_game.lua                  # from the project root; also: ... creative
```

`tools/build_dll.sh` (project root) builds the DLL in a podman container, for systems without MinGW.

The fake game proves that every file loads and answers. It does not prove that a feature works in
the real game: that needs a test in game.

## In the game

| From | To |
|---|---|
| `build/ScrapDeck.dll` | `Scrap Mechanic/Release/DLLModules/ScrapDeck.dll` |
| `lua/*.lua` | `Scrap Mechanic/Release/DLLModules/ScrapDeck/` |

The app does this itself (Settings → install), with the game closed. Other files the connector uses
in `DLLModules`:

| File | Written by | Content |
|---|---|---|
| `ScrapDeck.log` | connector | The log, new at each game start. **Read it first when something does not work.** |
| `ScrapDeck.token` | app | The security token (see below). |
| `ScrapDeck.cfg` | connector | Memory patch groups to turn back on at the next start. |
| `ScrapDeck.settings` | connector | Small remembered settings (`key=value`): no clip speeds, speed hack multiplier. |
| `ScrapDeck.blueprint.json` | app | The blueprint to spawn on the Lift. |

Until version 0.19 the connector was called `SMCommands`; the app removes the old files when it
installs this one.

### How it starts

The DLL hooks `lua_pcall` / `lua_call` and waits for the game script of the world to start
(`client_onCreate` of `SurvivalGame`, `CreativeGame` or `ChallengeGame`) on the **host's** game.
It then loads the Lua files into that same script environment, and unhooks. When the Lua side has
not ticked for 3 s (the world was closed), it hooks again for the next world.

Things to know about the game's Lua:
- `setmetatable`, `rawget`, `rawset` and `_G` do not exist; `unpack`, `select`, `pcall` and `bit` do.
- `class( Base )` copies the methods: changing a method of `BaseWorld` does not change `Overworld`.
  `SD.worldClasses()` lists every world class; `SD.Game` holds methods copied into every variant of
  the game class.
- The game script cannot do "world" calls (raycasts, bodies, units, voxels…): use `SD.inWorld`.

## Protocol (app ↔ connector)

TCP on `127.0.0.1:38799` (this computer only). Text, one line per message:

    app -> connector:   <id> <order> [arguments...]          e.g.  7 ragdoll on
    connector -> app:   <id> ok <text>   or   <id> err <text>

- **Security token.** The app writes a random token in `ScrapDeck.token`. When that file exists,
  the first line of every connection must be `<id> auth <token>` (reply `<id> ok auth`); anything
  else gets `err bad token …` and the connection is closed. The file is read again at each
  connection.
- `ping` always answers, even in the main menu: `pong connector=<version> world=yes|no`.
- `ach …` (achievements) also works in the main menu. Every other order needs a loaded world,
  otherwise `err no world loaded`.
- Orders are queued and run by the Lua core on the game's tick.
- **Events** have an id that starts with `*`, and go to every connected app: a hotkey ran a
  feature (`*ragdoll ok Ragdoll on`), a guest asks or used a feature (`*guest ok …`).

### Hotkeys

The app sends the full list at each connection and each change:

    <id> hotkeys <mods>+<key>=<order> ...        e.g.  3 hotkeys 1+117=ragdoll

`mods`: 1 = Ctrl, 2 = Shift, 4 = Alt (added together). `key`: Windows virtual-key code (117 = F6).
`hotkeys` alone removes them all. The connector reads the keys itself, only while the game window is
in front and the chat is closed, and forgets the list when the last app disconnects.

### Achievements (Steam)

Handled by the DLL through `steam_api64.dll`, already loaded by the game.

| Order | Reply / effect |
|---|---|
| `ach get <key> ...` | `<key>=1:<unix date>` (unlocked), `<key>=0`, or `<key>=?` (unknown) |
| `ach stat i:<name> f:<name> ...` | values of Steam stats (`i` integer, `f` float) |
| `ach set <key>` / `ach clear <key>` | unlocks / locks an achievement on the Steam profile |
| `ach icon <key>` | `<width> <height> <RGBA in base64>`, or `0` while Steam has not loaded it |
| `ach patch [on\|off]` | achievements count again even with modified game files (memory patch group `achievements`, remembered) |

## Orders

The **Chat** column is the command in the game's chat (`-` = app only).

### Character and positions

| Order | Chat | Effect |
|---|---|---|
| `heal` | `/heal` | +25 HP |
| `revive` | `/revive` | Get up when downed |
| `breath` | `/breath` | Refill breath |
| `perk all\|bonus_health\|hammer_speed\|fall_protection\|high_jump` | `/perk` | Burger perks (Survival, lost on death) |
| `ragdoll [on\|off]` | `/ragdoll` | Stay on the ground until turned off |
| `speed [on\|off] [multiplier]` | `/speed` | Walk and run faster (1.1 to 10, remembered) |
| `noclip [on\|off] [speed] [fast speed]` | `/noclip` | Fly through everything (speeds remembered; memory patch group `voxelrescue` while on) |
| `mark` / `recall` | `/mark` `/recall` | Save the position / go back to it |
| `bags` | `/bags` | Bring your loaded death bags to you |
| `loot [radius]` | `/loot` | Every loot item on the ground around you into your inventory (15 m by default, 100 max; not ore chunks) |
| `activate` | `/activate` | Use what you aim at: keycard readers, elevator buttons, locked buttons |
| `where` | - | Your position: `x y z yaw pitch world_id` |
| `tp x y z yaw pitch world_id` | - | Teleport (only in the world you are in) |
| `waypoints` | - | Known places of the main world: `<world_id>;<category>\|<name>\|x\|y\|z\|distance[\|icon\|colour];...` |
| `tpw x y z world_id` | - | Safe teleport to a known place (invulnerable for a moment, finds the ground) |

### Game

| Order | Chat | Effect |
|---|---|---|
| `invulnerable [on\|off]` | `/invulnerable` | No damage for anyone |
| `infammo [on\|off]` | `/infammo` | Ammo not consumed |
| `inffuel [on\|off]` | `/inffuel` | Fuel not consumed |
| `noraids [on\|off]` | `/noraids` | No new raid; crops waiting for a raid become harvestable |
| `noaggro [on\|off]` | `/noaggro` | Bots cannot target players |
| `noseeker [on\|off]` | `/noseeker` | Pauses the Seeker Bot and removes the current one |
| `timeofday noon\|dawn\|morning\|evening\|night\|midnight\|0..1` | `/timeofday` | Time of day (Survival and Creative) |
| `weather rain\|thunder\|clear\|cloudy\|drizzle` | `/weather` | Weather for a while (Survival and Creative) |
| `freezetime [on\|off]` | `/freezetime` | Stop the day cycle |
| `allrecipes [on\|off]` | `/allrecipes` | Every Craftbot recipe, while on |
| `creative [on\|off]` | `/creative` | Unlimited inventory |
| `norestrictions [on\|off]` | `/norestrictions` | Build and remove anywhere |
| `state` | - | State of every switch, e.g. `invulnerable=1 noaggro=0 ragdoll=0` |

### Creatures

| Order | Chat | Effect |
|---|---|---|
| `kill [kill\|delete]` | `/kill` | The creature you aim at (150 m): kill it (loot and parts, through a tiny blast with no push), or delete it. Big bots that ignore blasts are deleted after 10 ticks |
| `killaround [kill\|delete] [radius]` | `/killaround` | Same for every creature around you (15 m by default, 200 max), except Wocs |
| `spawn <unit> [amount]` | `/spawn` | Spawns a unit where you look (10 m) |

### Items and materials

| Order | Chat | Effect |
|---|---|---|
| `give <item\|uuid> [quantity]` | `/give` | Gives an item |
| - | `/finditem <text>` | Lists item names that contain the text |
| `items <text>` | - | Item names that contain the text: `name:uuid ...` |
| `count <uuid> ...` | - | How many you have: `chest=0\|1 <uuid>=<inventory>:<container you look at> ...` (Materials screen) |

### Building

| Order | Chat | Effect |
|---|---|---|
| `copy [quantity]` | `/copy` | The part or block you aim at, into your inventory |
| `bulkpaint [on\|off] [section\|block\|colour\|block+colour\|all]` | `/bulkpaint` | Painting a part with the Paint Tool paints the rest, by mode |
| `paintundo` | `/paintundo` | Puts back the colours of your last bulk paint |
| `paint [section\|block\|colour\|block+colour\|all] [RRGGBB]` | `/paint` | Paints the creation you aim at now |
| `mirrorbuild [on\|off] [x\|y\|xy]` | `/mirrorbuild` | Mirror building on your Lift (WIP) |
| `indestructible` | `/indestructible` | Toggles the destructibility of the creation you aim at (saved) |
| `liftmenu [on\|off]` | `/liftmenu` | Lift import & delete buttons in Survival (memory patch group, remembered) |
| `liftlimits [on\|off]` | `/liftlimits` | Lift anywhere, up to 62 m (memory patch group) |
| `custompaint [on\|off] [RRGGBB]` | `/custompaint` | Your colour in the last swatch of the Paint Tool |
| `blueprint [0-3]` | - | Spawns `ScrapDeck.blueprint.json` on your Lift where you aim; 0-3 = rotation (WIP) |

### Mining

| Order | Chat | Effect |
|---|---|---|
| `superhammer [on\|off]` | `/superhammer` | Hammer digs a 4.5 m ball 2.75 m above the hit point, every material (WIP) |
| `prospector [on\|off]` | `/prospector` | Prospectors: 20 s per ore, one water every 4 s |
| `bedrock [on\|off]` | `/bedrock` | Every terrain can be dug, bedrock included (memory patch) |
| `claygun [on\|off] [rock1\|rock2\|rock3\|rich\|ore1\|ore2\|bedrock]` | `/claygun` | What the Claygun shoots |
| `orecollector [on\|off]` | `/orecollector` | Ore Collectors also pick up ingots |

### Display (your screen only)

| Order | Chat | Effect |
|---|---|---|
| `fullbright [on\|off]` | `/fullbright` | No fog, full lighting |
| `nofog [on\|off]` | `/nofog` | No fog |
| `renderdist [on\|off]` | `/renderdist` | Unlimited render distance (memory patch group) |
| `lodrange [on\|off]` | `/lodrange` | Unlimited LOD range (memory patch group) |
| `fulldetail [on\|off]` | `/fulldetail` | Most detailed models at any distance (memory patch group) |

### Players and guest mode

| Order | Where | Effect |
|---|---|---|
| `players` | everywhere | The players: id, name, health, world, distance… |
| `player tpto\|tphere\|revive\|heal <id>` | host (guests: `tpto` only) | Go to a player, bring them, revive, heal |
| `player perk <id> [perk]` / `player bags <id> [here]` / `player give <id> <item> [n]` | host | Perks, death bags, items for a player |
| `regroup` | host | Brings every player to you |
| `role` | everywhere | `host`, or `guest\|<state>\|<host>\|<level>` (state: starting, waiting, ok, nohost; level: ask, none, self, all) |
| `guests` | host | Guests who have ScrapDeck: `<id>\|<name>\|<level>;...` |
| `guests set <name>=<level> ...` | host | Every remembered level (names URL-encoded) |

In a guest's game, the Lua only runs on the client side: their orders go through the game's own
network to the host's game, which checks the level given to that player, then acts on them. Events
sent to the host's app: `*guest ok ask|<id>|<name>` (a guest waits for an answer) and
`*guest ok used|<name>|<order>|<ok/err>|<text>` (a guest used a feature).

## Write a feature

A new `.lua` file in `lua/`. The core gives three helpers:

```lua
-- Same code for the chat and the app
SD.simple( {
	name = "/myorder", help = "What it does", params = { { "int", "amount", true } },
	guest = "self",           -- what a guest may do (see below); no field = host only
	run = function( game, args, player ) return "Done" end,   -- "#ff5555..." = an error
} )

-- An on / off switch: "myswitch [on|off] [setting] [setting2]"
SD.toggle( {
	name = "/myswitch", label = "My switch", help = "…",
	get = function( player ) return on end,
	set = function( game, value, args, player ) on = value end,
} )

-- Full control: client = run in the player's game, server = on the host, remote = from the app
SD.register( { name = "/myorder", client = …, server = …, remote = function( game, args, player ) … end } )
```

- **Late replies**: `async = true`, then `run( game, args, player, reply )` and call `reply( text )`
  once (an error is sent after a few seconds without a reply).
- **World calls**: `SD.inWorld( world, function() … end )` runs code in the world's script.
- **Guest field**: `free` (runs in the guest's own game, always allowed: their screen), `local`
  (runs in the guest's game if they have at least "self"), `self` (runs on the host, on the guest, if
  "self"), `all` (runs on the host if "all"), `read` (runs on the host, always allowed, read only).
- **Native functions** given by the DLL (`SD_NATIVE_…`): log, clock, poll and reply, no clip, memory
  patches (`SD_NATIVE_PATCH( name, on )`), remembered settings (`SD_NATIVE_SETTING( key [, value] )`),
  paint swatch, blueprint file. See `src/scrapdeck.cpp`.

Then add the feature to the app: [app/README.md](../app/README.md#add-a-toolkit-feature). Run the
fake game after every Lua change.

### Memory patches

Some features change a few bytes of the game in memory, in named groups (`liftmenu`,
`liftlimits`, `renderdist`, `fulldetail`, `lodrange`, `achievements`, `voxelrescue`, and bedrock).
Each place is found by a byte pattern that must be unique in the game, and checked before writing;
if any place is missing (game update), the whole group reports "unsupported" and nothing is
written. Groups marked "remembered" are listed in `ScrapDeck.cfg` and turned on again at the next
start. See the `patch` namespace in `src/scrapdeck.cpp`.
