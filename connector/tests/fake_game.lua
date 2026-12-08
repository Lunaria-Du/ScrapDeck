-- SPDX-License-Identifier: GPL-3.0-or-later
-- Faux jeu pour tester les fichiers Lua du connecteur SANS lancer Scrap Mechanic.
-- Lancer depuis la racine du projet :   luajit connector/tests/fake_game.lua [survival|creative]
-- (Lua 5.1 ou LuaJIT, comme le jeu. Sur Bazzite : brew install luajit)
--
-- Il charge tous les connector/lua/*.lua dans l'ordre alphabétique (comme la DLL), avec un faux "sm"
-- qui accepte tout, puis envoie quelques ordres comme le ferait ScrapDeck.
-- Comme dans le jeu, setmetatable, rawget, rawset et _G n'existent pas pour les scripts testés :
-- une erreur ici = une erreur dans le jeu. Ça ne prouve PAS qu'une fonction marche en jeu
-- (le faux jeu ne simule presque rien), seulement que tout se charge et répond.

local mode = arg and arg[1] or "survival"
local setmetatable_real, rawset_real = setmetatable, rawset

SD_NATIVE_LOG = function( text ) print( "[log] " .. text ) end
SD_NATIVE_CLOCK = os.clock
local queue, replies = {}, {}
SD_NATIVE_POLL = function()
	local item = table.remove( queue, 1 )
	if item then return item[1], item[2] end
end
SD_NATIVE_REPLY = function( _, text ) replies[#replies + 1] = text end
SD_NATIVE_BEDROCK = function( on ) return true end
local patches = {}
SD_NATIVE_PATCH = function( name, on ) if on ~= nil then patches[name] = on end; return patches[name] and "on" or "off" end
SD_NATIVE_SWATCH = function( r ) return true end
settingsStore = { noclip_speeds = "12 48" }
SD_NATIVE_SETTING = function( k, v ) if v ~= nil then settingsStore[k] = v end return settingsStore[k] end
local noclipCalls = 0
SD_NATIVE_NOCLIP = function( on ) noclipCalls = noclipCalls + 1; return on and "on" or "off" end

-- Faux "sm" : n'importe quel champ existe et peut être appelé (renvoie nil)
local function stub( name )
	return setmetatable_real( {}, {
		__index = function( t, k ) local v = stub( name .. "." .. k ); rawset_real( t, k, v ); return v end,
		__call = function() return nil end
	} )
end
sm = stub( "sm" )
local hostCharacter = {
	isDowned = function() return false end,
	getWorldPosition = function() return { x = 1, y = 2, z = 3 } end,
	getDirection = function() return { x = 0, y = 1, z = 0 } end,
	getWorld = function() return { id = 7 } end,
}
hostCharacter.worldPosition = setmetatable_real( { x = 0, y = 0, z = 0 }, { __sub = function( a, b ) return { length = function() return 42 end } end } )
GetCellDataStorage = function() return {} end
g_beaconManager = { sv = { saved = { beacons = { { position = setmetatable_real( { x = 5, y = 5, z = 5 }, {
	__add = function( a, b ) return { x = 5, y = 5, z = 6 } end, __sub = function() return { length = function() return 42 end } end } ),
	world = { id = 7 }, iconData = { iconIndex = 5, colorIndex = 3 } } } } } }
local host = { id = 1, getCharacter = function() return hostCharacter end }
RenderSettingsManager = { client_onUpdate = function()
	-- comme le vrai jeu : envoie le brouillard au moteur à chaque image
	sm.render.setFog( 50, 900, 1, "c1", "c2", 0.7, 10, 1, 0, 40, "c3", "c4", 5 )
	sm.render.setVolumetricFog( 0, 1, 1, 1, 1, 0.9 )
end }
local liftMethods = {
	cl_checkPlaceable = function( self, r ) return false end,
	client_interact = function( self, a, b, r )
		local c = sm.tool.checkLiftCollisionAtLevel
		print( "[fake] lift: placeable=" .. tostring( self:cl_checkPlaceable( r ) ) .. " alone=" .. tostring( c( {}, 0, 0, 0 ) )
			.. " carry lvl0=" .. tostring( c( { 1 }, 0, 0, 0 ) ) .. " lvl19=" .. tostring( c( { 1 }, 0, 0, 19 ) ) .. " world=" .. tostring( self.worldAllowsLift ) )
	end,
}
-- Comme class( Lift ) dans le jeu : SurvivalLift a ses propres copies des méthodes
Lift, SurvivalLift = {}, {}
for k, v in pairs( liftMethods ) do Lift[k] = v; SurvivalLift[k] = v end
sm.player.getHostPlayer = function() return host end
sm.tool.getLiftMaxLevel = function() return 20 end
sm.tool.checkLiftCollisionAtLevel = function() return false end
sm.exists = function() return true end
lastFog, lastVolumetric = {}, nil
sm.render.setFog = function( ... ) lastFog = {}; for i = 1, select( "#", ... ) do lastFog[i] = tostring( ( select( i, ... ) ) ) end end
sm.render.setVolumetricFog = function( a, b, c, d, e, intensity ) lastVolumetric = intensity end
realSetFogForTest = sm.render.setFog
local restrictions = true
sm.game.getEnableRestrictions = function() return restrictions end
sm.game.setEnableRestrictions = function( v ) restrictions = v end
sm.world.voxelFilter = { material0 = 1, material1 = 2, material2 = 4, material3 = 8, material4 = 16, material5 = 32, material6 = 64, material7 = 128, all = 255 }
sm.uuid.new = function( s ) return "U:" .. s end
sm.uuid.getNil = function() return "NIL" end
bit = bit or { bor = function( a, b ) local r = 0; for i = 0, 30 do local m = 2 ^ i; if ( a % ( 2 * m ) >= m ) or ( b % ( 2 * m ) >= m ) then r = r + m end end; return r end }
ITEMS = { metal_block = "aaaa-1111", metal_bar = "bbbb-2222", wood_block = "cccc-3333" }

-- Faux mondes (pour le pont vers les mondes : SD.inWorld)
local pending = {}
sm.event.sendToWorld = function( _, _, params ) pending[#pending + 1] = params end
BaseWorld = { sv_e_spawnUnit = function() end, server_onProjectile = function() end }
MiningManager = {
	Sv_GetDrillParams = function() return { maxDensities = { 40, 40 }, voxelMaterialMask = 3 } end,
	Sv_GetMeleeParams = function() return { maxDensities = { 20 }, voxelMaterialMask = 1 } end,
}

-- Fausse classe de jeu
local toServer = {}
local network = {
	sendToServer = function( _, name, data ) toServer[#toServer + 1] = { name, data } end,
	sendToClient = function() end,
	sendToClients = function() end,
}
local game
if mode == "creative" then
	SD_GAME_CLASS = "CreativeGame"
	CreativeBaseWorld = { sv_e_onChatCommand = function() end, server_onProjectile = function() end, server_onMelee = function() end }
	g_unitSpawnNames = { totebot = "U:totebot" }
	local created = 0
	sm.unit.createUnit = function() created = created + 1; print( "[fake] unit created (" .. created .. ")" ) end
	sm.localPlayer.getPlayer = function() return { character = { getWorld = function() return "W" end, direction = { x = 0, y = 1, z = 0 }, worldPosition = 0 } } end
	sm.localPlayer.getRaycast = function() return true, { pointWorld = "P" } end
	CreativeGame = { network = network, server_onFixedUpdate = function() end, client_onFixedUpdate = function() end }
	CreativeTerrainGame = { network = network, server_onFixedUpdate = CreativeGame.server_onFixedUpdate, client_onFixedUpdate = CreativeGame.client_onFixedUpdate }
	game = CreativeTerrainGame   -- en Créatif, le jeu utilise une variante de CreativeGame
else
	SD_GAME_CLASS = "SurvivalGame"
	SurvivalGame = { network = network, bindChatCommands = function() end, server_onFixedUpdate = function() end, client_onFixedUpdate = function() end }
	game = SurvivalGame
end

-- Comme dans le jeu : pas de setmetatable / rawget / rawset / _G pour les scripts
setmetatable, rawget, rawset, _G = nil, nil, nil, nil

-- Chargement de tous les fichiers, dans l'ordre alphabétique (comme la DLL)
local files = {}
for f in io.popen( "ls connector/lua/*.lua" ):lines() do files[#files + 1] = f end
table.sort( files )
local loadErrors = 0
for _, f in ipairs( files ) do
	local ok, err = pcall( dofile, f )
	if not ok then
		loadErrors = loadErrors + 1
		print( "LOAD ERROR " .. f .. ": " .. tostring( err ) )
	end
end
SD.start()

-- Un tick de jeu ; si line est donné, envoie cet ordre comme ScrapDeck
local function tick( line )
	if line then queue = { { 1, "1 " .. line } } end
	game.server_onFixedUpdate( game, 0.025 )
	game.client_onFixedUpdate( game, 0.025 )
	while #toServer > 0 do
		local m = table.remove( toServer, 1 )
		game[m[1]]( game, m[2], host )
	end
	while #pending > 0 do
		local worldClass = mode == "creative" and CreativeBaseWorld or BaseWorld
		worldClass[SD.worldEvent()]( {}, table.remove( pending, 1 ) )
	end
	return replies[#replies]
end

print( "== mode " .. mode .. " : " .. #files .. " fichiers, " .. loadErrors .. " erreur(s) de chargement" )
for _, order in ipairs( { "state", "heal", "norestrictions on", "bedrock on", "claygun on rock2", "claygun off",
	"noclip on 10 40", "noclip off", "speed on 3", "speed off", "timeofday noon", "freezetime on", "weather rain", "bulkpaint on section", "bulkpaint on block+colour", "paintundo", "bulkpaint off", "mirrorbuild on xy", "mirrorbuild off", "kill", "killaround kill 10", "loot 10", "fullbright on", "fullbright off", "breath", "liftmenu on", "liftmenu off", "liftlimits on", "custompaint on 12ab9f", "custompaint off", "renderdist on", "fulldetail on", "lodrange on", "renderdist off", "items metal", "waypoints" } ) do
	print( string.format( "%-20s -> %s", order, tostring( tick( order ) ) ) )
end
print( string.format( "%-20s -> %s", "nofog on", tostring( tick( "nofog on" ) ) ) )
RenderSettingsManager.client_onUpdate( {}, 0.016 )
print( "nofog: fog " .. table.concat( lastFog, " " ) .. " / volumetric intensity " .. tostring( lastVolumetric ) .. " (expected 100000 100001 ... 0 ... / 0)" )
print( "nofog: real functions back=" .. tostring( sm.render.setFog == realSetFogForTest ) )
SurvivalLift.client_interact( { cl_checkPlaceable = SurvivalLift.cl_checkPlaceable }, 1, 1, { valid = true, type = "limiter" } )
print( "after: real check back=" .. tostring( sm.tool.checkLiftCollisionAtLevel() == false ) )
if mode == "creative" then
	network.sendToClient = function( _, _, name, data ) game[name]( game, data ) end
	print( string.format( "%-20s -> %s", "spawn totebot 2", tostring( tick( "spawn totebot 2" ) ) ) )
	tick()
	print( string.format( "%-20s -> %s", "spawn babywoc", tostring( tick( "spawn babywoc" ) ) ) )
	tick()
end
print( "settings: noclip_speeds=" .. tostring( settingsStore.noclip_speeds ) .. " (expected 10 40), speed_factor=" .. tostring( settingsStore.speed_factor ) .. " (expected 3)" )
print( "noclip native calls: " .. noclipCalls .. " (expected: more than 1)" )

-- Multijoueur : un 2e joueur, deux mondes, de vrais vecteurs
if mode == "survival" then
	local VM = {}
	local function V( x, y, z ) return setmetatable_real( { x = x, y = y, z = z }, VM ) end
	VM.__add = function( a, b ) return V( a.x + b.x, a.y + b.y, a.z + b.z ) end
	VM.__sub = function( a, b ) return V( a.x - b.x, a.y - b.y, a.z - b.z ) end
	VM.__mul = function( a, k ) return V( a.x * k, a.y * k, a.z * k ) end
	VM.__index = {
		length = function( a ) return math.sqrt( a.x * a.x + a.y * a.y + a.z * a.z ) end,
		normalize = function( a ) local l = math.sqrt( a.x * a.x + a.y * a.y + a.z * a.z ); return V( a.x / l, a.y / l, a.z / l ) end,
	}
	sm.vec3.new = V
	local W1, W2 = { id = 1 }, { id = 2 }
	local function char( pos, world, who )
		return { worldPosition = pos, direction = V( 0, 1, 0 ), getWorld = function() return world end,
			isDowned = function() return who.downed == true end,
			getWorldPosition = function() return pos end, getDirection = function() return V( 0, 1, 0 ) end }
	end
	host.name = "Host"
	local friend = { id = 2, name = "Friend;Bob", getInventory = function() return "INV" end }
	friend.character = char( V( 30, 40, 0 ), W1, friend )
	friend.getCharacter = function( self ) return self.character end
	host.character = char( V( 0, 0, 0 ), W1, host )
	host.getCharacter = function( self ) return self.character end
	local moves = {}
	friend.setCharacter = function( self, c ) self.character = c; moves[#moves + 1] = "friend->" .. string.format( "%.1f,%.1f w%d", c.worldPosition.x, c.worldPosition.y, c:getWorld().id ) end
	host.setCharacter = function( self, c ) self.character = c; moves[#moves + 1] = "host->" .. string.format( "%.1f,%.1f w%d", c.worldPosition.x, c.worldPosition.y, c:getWorld().id ) end
	sm.player.getAllPlayers = function() return { host, friend } end
	sm.character.createCharacter = function( p, w, pos ) return char( pos, w, p ) end
	sm.container.canCollect = function() return true end
	sm.container.beginTransaction = function() return true end
	sm.container.endTransaction = function() return true end
	SurvivalPlayer = {}
	local events = {}
	sm.event.types = { instant = "instant" }
	sm.event.sendToPlayer = function( p, name, data )
		events[#events + 1] = name .. "@" .. p.id
		if SurvivalPlayer[name] then
			p.saved = p.saved or { stats = { hp = 40, maxhp = 100 } }
			p.saved.isConscious = not p.downed
			SurvivalPlayer[name]( { player = p, sv = { saved = p.saved }, storage = { save = function() end },
				network = { setClientData = function() end } }, data )
		end
	end
	game.sv_e_recreatePlayerInWorld = function( self, params )
		params.player:setCharacter( char( params.pos, params.world, params.player ) )
	end
	SurvivalPlayer.Perks = { BonusHealth = 1, HammerSpeed = 2, FallProtection = 3, HighJump = 4 }
	for _, order in ipairs( { "perk high_jump", "perk all", "perk all", "perk nope" } ) do
		print( string.format( "%-20s -> %s", order, tostring( tick( order ) ) ) )
	end
	sm.container.totalQuantity = function( c, uuid ) return c == "INV" and 7 or c == "CHEST" and 3 or 0 end
	host.getInventory = function() return "INV" end
	-- Rien de visé : l'inventaire seul (réponse après 1 s) ; puis un coffre visé (2 contenants, comme un Garage Chest)
	tick( "count aaaa-1111-2222-3333-4444 bad" )
	for _ = 1, 41 do tick() end
	print( string.format( "%-20s -> %s", "count (nothing aimed)", tostring( replies[#replies] ) ) )
	local chestShape = { interactable = { getContainer = function( _, i ) return ( i == 0 or i == 1 ) and "CHEST" or nil end } }
	local realAim, realSend = SD.Game.cl_sd_aim, network.sendToClient
	SD.Game.cl_sd_aim = function( self, data ) SD.takeReply( data.token, host )( { shape = chestShape } ) end
	SD.installGameMethods()
	network.sendToClient = function( _, _, name, data ) game[name]( game, data ) end
	print( string.format( "%-20s -> %s", "count (chest aimed)", tostring( tick( "count aaaa-1111-2222-3333-4444" ) ) ) )
	SD.Game.cl_sd_aim, network.sendToClient = realAim, realSend
	SD.installGameMethods()
	print( string.format( "%-20s -> %s", "give by uuid", tostring( tick( "give cccc-3333-4444-5555-6666 4" ) ) ) )
	print( "host hp after perks: " .. host.saved.stats.hp .. "/" .. host.saved.stats.maxhp .. " (expected 65/125)" )
	for _, order in ipairs( { "players", "player tphere 2", "player tpto 2", "player heal 2", "player perk 2 all", "player perk 2 high_jump", "player revive 2" } ) do
		print( string.format( "%-20s -> %s", order, tostring( tick( order ) ) ) )
	end
	friend.downed = true
	friend.character = char( V( 500, 0, 0 ), W2, friend )   -- dans un autre monde, à terre
	for _, order in ipairs( { "players", "player revive 2", "player give 2 wood_block 5", "player give 2 metal 5", "regroup", "player tpto 9" } ) do
		print( string.format( "%-20s -> %s", order, tostring( tick( order ) ) ) )
	end
	print( "moves: " .. table.concat( moves, ", " ) )
	print( "events: " .. table.concat( events, ", " ) )
end

-- Mode invité : le jeu de l'ami (qui a ScrapDeck) parle au jeu de l'hôte. Les deux tournent ici dans le
-- même Lua : sm.isHost dit de quel côté on est (false = le jeu de l'ami).
if mode == "survival" then
	local friend
	for _, p in ipairs( sm.player.getAllPlayers() ) do if p.id == 2 then friend = p end end
	friend.downed = false
	local toFriend = {}
	network.sendToClient = function( _, player, name, data )
		if player.id == 2 then toFriend[#toFriend + 1] = { name, data } else pcall( game[name], game, data ) end
	end
	sm.localPlayer.getPlayer = function() return friend end
	local seen = #replies
	local function newReplies()
		local out = {}
		for i = seen + 1, #replies do out[#out + 1] = replies[i] end
		seen = #replies
		return table.concat( out, "  /  " )
	end
	-- Un tick du jeu de l'ami (avec un ordre de son ScrapDeck), puis le jeu de l'hôte traite ses messages
	local function guestTick( line, count )
		for i = 1, count or 1 do
			sm.isHost = false
			SD.lastServerTick = -1000
			if line and i == 1 then queue = { { 1, "1 " .. line } } end
			game.client_onFixedUpdate( game, 0.025 )
			sm.isHost = nil
			while #toServer > 0 do
				local m = table.remove( toServer, 1 )
				game[m[1]]( game, m[2], friend )
			end
			while #pending > 0 do BaseWorld[SD.worldEvent()]( {}, table.remove( pending, 1 ) ) end
			sm.isHost = false
			while #toFriend > 0 do
				local m = table.remove( toFriend, 1 )
				game[m[1]]( game, m[2] )
			end
			sm.isHost = nil
		end
		return newReplies()
	end
	sm.isHost = nil
	print( "-- invité" )
	print( "loading (85 ticks)   -> " .. guestTick( nil, 85 ) )
	for _, order in ipairs( { "role", "heal", "fullbright on", "noclip on", "state" } ) do
		print( string.format( "guest %-14s -> %s", order, guestTick( order ) ) )
	end
	print( "host guests set self -> " .. tostring( tick( "guests set Friend%20Bob=self" ) ) .. "  /  " .. newReplies() )
	guestTick()
	for _, order in ipairs( { "role", "heal", "give wood_block 3", "kill", "invulnerable on", "noclip on", "state", "players", "player heal 1", "player tpto 1", "where", "guests" } ) do
		print( string.format( "guest %-14s -> %s", order, guestTick( order ) ) )
	end
	guestTick( nil, 3 )
	print( "guest noclip native calls since: " .. noclipCalls )
	print( "host players         -> " .. tostring( tick( "players" ) ) .. "  /  " .. newReplies() )
	print( "host guests set none -> " .. tostring( tick( "guests set Friend%20Bob=none" ) ) .. "  /  " .. newReplies() )
	for _, order in ipairs( { "role", "heal", "state", "fullbright off" } ) do
		print( string.format( "guest %-14s -> %s", order, guestTick( order ) ) )
	end
	print( "guests set all       -> " .. tostring( tick( "guests set Friend%20Bob=all" ) ) .. "  /  " .. newReplies() )
	print( string.format( "guest %-14s -> %s", "bulkpaint on", guestTick( "bulkpaint on" ) ) )
	print( string.format( "guest %-14s -> %s", "state", guestTick( "state" ) ) )
	print( "host state           -> " .. tostring( tick( "state" ) ) )

	-- Blueprint sur le Lift (hôte)
	print( string.format( "%-20s -> %s", "blueprint (no file)", tostring( tick( "blueprint" ) ) ) )
	SD_NATIVE_BLUEPRINT = function() return '{"bodies":[]}' end
	sm.localPlayer.getRaycast = function() return false end
	sm.creation.importFromString = function( world, json, pos ) return { "B1", "B2" } end
	local lifted = nil
	local bodyA = { worldPosition = sm.vec3.new( 0, 0, 0 ), getShapes = function() return {} end }
	bodyA.getCreationBodies = function() return { bodyA, bodyA } end
	sm.creation.importFromString = function( world, json, pos ) return { bodyA } end
	sm.tool.checkLiftCollisionAtLevel = function( b, p, r, level ) return level >= 2 end
	sm.game.getCurrentTick = function() return 1 end
	network.sendToClient = function( _, _, name, data ) game[name]( game, data ) end
	sm.player.placeLift = function( player, bodies, liftPos, level, rotation ) lifted = string.format( "%d bodies at %d,%d,%d level %d rot %d", #bodies, liftPos.x, liftPos.y, liftPos.z, level, rotation ) end
	tick( "blueprint 1" ); for _ = 1, 30 do tick() end
	print( "blueprint 1          -> " .. tostring( replies[#replies] ) .. "  /  " .. tostring( lifted ) )


	-- Mine (15/11) : Easy Prospector, lingots dans l'Ore Collector, Super Hammer, nouveaux lieux
	Prospector = { server_onFixedUpdate = function( self )
		local saved = self.sv.saved
		if saved.waterTicks > 0 then saved.waterTicks = saved.waterTicks - 1 else saved.waterTicks = 96 end
		for _, slot in pairs( saved.productionSlotsData ) do slot.ticksLeft = slot.ticksLeft - 1 end
	end, sv_saveAndSync = function( self ) self.synced = ( self.synced or 0 ) + 1 end }
	print( string.format( "%-20s -> %s", "prospector on", tostring( tick( "prospector on" ) ) ) )
	local pro = { sv = { saved = { waterTicks = 0, productionSlotsData = { { ticksLeft = 2000, originalTicks = 2000 }, { ticksLeft = 300, originalTicks = 1700 } } } },
		sv_saveAndSync = Prospector.sv_saveAndSync }
	Prospector.server_onFixedUpdate( pro )
	print( string.format( "prospector: water %d (expected 160), slots %d/%d and %d/%d (expected 600/600 and 299/600), synced %s",
		pro.sv.saved.waterTicks, pro.sv.saved.productionSlotsData[1].ticksLeft, pro.sv.saved.productionSlotsData[1].originalTicks,
		pro.sv.saved.productionSlotsData[2].ticksLeft, pro.sv.saved.productionSlotsData[2].originalTicks, tostring( pro.synced ) ) )
	Prospector.server_onFixedUpdate( pro )
	print( "prospector: 2nd tick water " .. pro.sv.saved.waterTicks .. " (expected 159), synced " .. tostring( pro.synced ) .. " (expected 1)" )

	local gameList = { "ore1", "ore2" }
	GravelCollector = { AcceptedItems = gameList }
	print( string.format( "%-20s -> %s", "orecollector on", tostring( tick( "orecollector on" ) ) ) )
	print( "orecollector: " .. #GravelCollector.AcceptedItems .. " items (expected 7), game list untouched: " .. tostring( #gameList == 2 ) )
	tick( "orecollector off" )
	print( "orecollector off: game list back " .. tostring( GravelCollector.AcceptedItems == gameList ) )

	local realType = type
	type = function( v ) if realType( v ) == "table" and v.fakeType then return v.fakeType end return realType( v ) end
	host.fakeType = "Player"
	local dug, hitBot, depositDamage = nil, nil, nil
	UndergroundWorldDrill1 = { server_onMelee = function() dug = "normal" end }
	TotebotGreenUnit = { server_onMelee = function( self, pos, attacker, damage, power, dir ) hitBot = damage .. " " .. tostring( dir.x ) end }
	MineableDeposit = { server_onMelee = function( self, pos, attacker, damage ) depositDamage = damage end }
	-- Minerais du sous-sol (24/11)
	local broken = {}
	GenericDropHarvestable = { server_onMelee = function() broken[#broken + 1] = "coral normal" end,
		sv_dropLootAndDestroy = function() broken[#broken + 1] = "coral" end }
	QuartzHarvest = { server_onMelee = function() broken[#broken + 1] = "quartz normal" end,
		sv_onHit = function( self, damage ) broken[#broken + 1] = "quartz " .. damage end }
	BlowupHarvest = { server_onMelee = function() end, sv_onHit = function( self, damage ) broken[#broken + 1] = "piece " .. damage end }
	Crystal = { sv_onHit = function( self, damage ) broken[#broken + 1] = "log " .. damage end }
	CrystalHarvestable = { sv_onHit = function( self, damage, pos ) broken[#broken + 1] = "tree " .. damage .. " at " .. tostring( pos and pos.x ) end }
	BlowupHarvestable = { server_onExplosion = function( self, center ) broken[#broken + 1] = "deposit exploded at " .. tostring( center and center.x ) end }
	BlowupHarvestablePart = {}
	MiningManager.Sv_GetVoxelMaterialItemUuid = function( world, i ) return i == 6 and "ORE" or nil end
	MiningManager.Sv_GetVoxelMaterialChunkItemUuid = function( world, i, d ) return "CHUNK" end
	local created = 0
	sm.shape.createPart = function() created = created + 1; return { getInteractable = function() return { setParams = function() end } end } end
	local drillWorld = { world = { voxelDensitySubtraction = function( w, pos, dir, radius, strength, mask, flag, callback, params )
		dug = string.format( "radius %.1f strength %d mask %d callback %s center z %.1f", radius, strength[1], mask, callback, pos.z )
		UndergroundWorldDrill1[callback]( { world = w }, { densities = { 0, 0, 0, 0, 0, 3200, 0, 0 } }, params )
	end } }
	print( string.format( "%-20s -> %s", "superhammer on", tostring( tick( "superhammer on" ) ) ) )
	local hammerCharacter = host:getCharacter()
	hammerCharacter.worldPosition = sm.vec3.new( 0, 0, 0.9 )
	hammerCharacter.getHeight = function() return 1.8 end
	local flat = sm.vec3.new( 1, 0, 0 ); flat.normalize = function( v ) return v end
	UndergroundWorldDrill1.server_onMelee( drillWorld, sm.vec3.new( 1, 1, 1 ), host, { fakeType = "VoxelTerrain" }, 20, 1, flat )
	print( "superhammer dig: " .. tostring( dug ) .. ", ore chunks " .. created .. " (expected radius 4.5, strength 100000, center z 3.8, 3 chunks)" )
	local downward = sm.vec3.new( 0, 0, -1 ); downward.normalize = function( v ) return v end
	UndergroundWorldDrill1.server_onMelee( drillWorld, sm.vec3.new( 1, 1, -1 ), host, { fakeType = "VoxelTerrain" }, 20, 1, downward )
	print( "superhammer dig down: " .. tostring( dug ) .. " (expected center z 1.8)" )
	TotebotGreenUnit.server_onMelee( {}, nil, host, 20, 1, sm.vec3.new( 1, 0, 0 ) )
	MineableDeposit.server_onMelee( { data = { destructionTime = 2 } }, nil, host, 20 )
	print( "superhammer bot: " .. tostring( hitBot ) .. " (expected 100 3), deposit damage " .. tostring( depositDamage ) .. " (expected > 57)" )
	-- (dans le jeu, une instance voit les méthodes de sa classe : ici on les recopie)
	local function instanceOf( class, fields )
		for k, v in pairs( class ) do fields[k] = fields[k] or v end
		return fields
	end
	GenericDropHarvestable.server_onMelee( instanceOf( GenericDropHarvestable, {} ), nil, host )
	QuartzHarvest.server_onMelee( instanceOf( QuartzHarvest, { sv = { health = 100 } } ), nil, host )
	BlowupHarvest.server_onMelee( instanceOf( BlowupHarvest, { sv = { health = 100 } } ), nil, host )
	-- Arbre de cristalium et dépôt : reconnus par leur uuid quand le monde reçoit le coup
	local sent, params = {}, 0
	sm.event = sm.event or {}
	sm.event.sendToHarvestable = function( target, name, data ) sent[#sent + 1] = name; target.class[name]( target.instance, data ) end
	sm.event.sendToInteractable = function( target, name, data ) sent[#sent + 1] = name; target.class[name]( target.instance, data ) end
	local piece = { interactable = { setParams = function( _, p ) if p.inheritedDamage == 100 then params = params + 1 end end }, setColor = function() end }
	local pieceBody = { getShapes = function() return { piece, piece, piece } end }
	sm.creation.importFromFile = function() return { pieceBody, pieceBody } end
	sm.effect = sm.effect or {}; sm.effect.playEffect = function() end
	sm.harvestable = sm.harvestable or {}; sm.harvestable.destroy = function() broken[#broken + 1] = "tree gone" end
	local function harvestable( uuid, class, data )
		local h = { fakeType = "Harvestable", uuid = uuid, worldPosition = sm.vec3.new( 0, 0, 0 ), worldRotation = setmetatable_real( {}, { __mul = function( _, v ) return v end } ),
			getColor = function() return "c" end, destroy = function() broken[#broken + 1] = "deposit gone" end }
		h.class = class
		h.instance = instanceOf( class, { harvestable = h, health = 100, data = data } )
		return h
	end
	UndergroundWorldDrill1.server_onMelee( drillWorld, sm.vec3.new( 1, 1, 1 ), host,
		harvestable( "22b5db6c-d7d7-4635-8b9d-c700e282e41b", CrystalHarvestable, { blueprint = "x", offset = { x = 0, y = 0, z = 0 } } ) )
	UndergroundWorldDrill1.server_onMelee( drillWorld, sm.vec3.new( 1, 1, 1 ), host,
		harvestable( "e67ebc76-ac0f-474c-bdcb-580d1e15f3d5", BlowupHarvestable, { blowupHarvestable = { onExplosionBlueprint = "y" } } ) )
	local logShape = { fakeType = "Shape", uuid = "6bcba46e-12d8-4771-b703-10733224f569" }
	logShape.interactable = { class = Crystal, instance = instanceOf( Crystal, { sv = { health = 80 } } ) }
	UndergroundWorldDrill1.server_onMelee( drillWorld, sm.vec3.new( 1, 1, 1 ), host, logShape )
	print( "superhammer ores: " .. table.concat( broken, ", " ) .. " / events " .. table.concat( sent, " " ) )
	print( "  (expected coral, quartz 100, piece 100, tree 100 at 1, deposit exploded at 1, log 80 / 3 sv_sd_hammer)" )
	tick( "superhammer off" )
	dug = nil
	UndergroundWorldDrill1.server_onMelee( drillWorld, sm.vec3.new( 1, 1, 1 ), host, { fakeType = "VoxelTerrain" } )
	print( "superhammer off: " .. tostring( dug ) .. " (expected normal)" )
	type = realType

	-- Boussole (24/11) : une Giga Gem dans une poche, une structure, un lieu de surface
	do
		local value = bit.bor( 1, bit.lshift( bit.bor( 1, bit.lshift( 2, 2 ), bit.lshift( 3, 4 ) ), 8 ) )
		local cells = { tileList = { "GIGA", "DUNGEON" }, pockets = { [3] = { [2] = { value } } },
			caves = { [0] = { [0] = { bit.bor( 2, bit.lshift( 1, 8 ) ) } } }, uid = {} }
		local tiles = { GIGA = { path = "$SURVIVAL_DATA/Terrain/Tiles/underground/Pocket/pocket_tiny_gigagem_1x1x1.tile" },
			DUNGEON = { path = "$SURVIVAL_DATA/Terrain/Tiles/underground/Drill1/Tunnelpocket/drill1_tunnelpocket_large_t1Dungeon_4x4x4.tile" } }
		local marks = SD.compassScanMine( cells, tiles )
		local out = {}
		for _, m in ipairs( marks ) do out[#out + 1] = string.format( "%s %.1f,%.1f,%.1f", m.label, m.x, m.y, m.z ) end
		table.sort( out )
		print( "compass mine: " .. table.concat( out, " / " ) .. "  (expected Dungeon 32.0,32.0,48.0 / Giga Gem 149.5,234.3,53.1)" )
		local surface = SD.compassScanSurface( { uid = { [1] = { [1] = "W", [2] = "W" }, [5] = { [5] = "R" } } },
			{ W = { poiType = 112 }, R = { poiType = 117 } } )
		out = {}
		for _, m in ipairs( surface ) do out[#out + 1] = string.format( "%s %.0f,%.0f", m.label, m.x, m.y ) end
		table.sort( out )
		print( "compass surface: " .. table.concat( out, " / " ) .. "  (expected Ruin 352,352 / Warehouse 128,96)" )
	end

	STORAGE_CHANNEL_LOCATIONS, STORAGE_CHANNEL_PRECACHED_MARKERS = 37, 68
	sm.storage.load = function( channel )
		if channel == 37 then return { hideout = { pos = sm.vec3.new( 100, 200, 10 ), world = { id = 1 } }, growlab_07 = { pos = sm.vec3.new( 1, 1, 1 ), world = { id = 99 } }, growlab_03 = { pos = sm.vec3.new( 300, 0, 40 ) }, fruitStation = { pos = sm.vec3.new( 50, 50, 5 ) } } end
		if channel == 68 then return { [1] = { { pos = sm.vec3.new( 10, 10, 1 ), params = { name = "builder_quest_02", isSideQuest = true } },
			{ pos = sm.vec3.new( 0, 0, 0 ), params = { name = "quest_tutorial.marker_ruin", isSideQuest = false } } } } end
	end
	hostCharacter.worldPosition = sm.vec3.new( 0, 0, 0 )
	GetTerrainData = function() return { uid = { [1] = { [2] = "T1", [3] = "T1" }, [5] = { [5] = "T2" } } } end
	GetTileData = function() return { T1 = { poiType = 109 }, T2 = { poiType = 124 }, T3 = { poiType = 1 } } end
	print( "waypoints -> " .. tostring( tick( "waypoints" ) ) .. "  (expected: Growlab 3 only (7 is another world), hideout, 2 mechanic stations at 192,96 and 352,352, fruit station, Woc quest)" )
end
