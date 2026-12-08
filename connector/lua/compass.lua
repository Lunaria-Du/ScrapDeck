-- SPDX-License-Identifier: GPL-3.0-or-later
-- Boussole : des icônes en plus sur la boussole du jeu (en haut de l'écran), chez l'hôte (les invités n'ont
-- pas nos scripts). Deux interrupteurs (demande de l'auteur, 24/11) :
--  - Mine compass (dans les mines) :
--      en permanence : les 4 gemmes (Diamond, Vortex, Bubble, Giga), les stations du Mining hub, les
--      ascenseurs, et les poches qui ressemblent à des structures (STRUCTURES) ;
--      à proximité (NEAR_RADIUS) : dépôts de Matrixium et de Disconite, arbres de cristalium, coralium.
--  - Surface compass (dehors) : les lieux de la carte (entrepôts, ruines, camps, Growlabs…) à moins de
--      la distance choisie (300 m par défaut, retenue par la DLL).
-- Comment on trouve les gemmes sans que la zone soit chargée : le jeu tire au sort le plan de chaque niveau
-- de mine et l'enregistre dans la partie ; les scripts peuvent le relire (sm.storage.loadTerrainData). Chaque
-- case y a sa tuile, et ses « caves » et « poches » (morceaux d'autres tuiles posés dans la roche), codées
-- en nombres (Survival/Scripts/terrain/underground/chunk_raster.lua). On refait le calcul du jeu
-- (terrain_underground.lua, GetCreationsForCell) avec la position des gemmes dans leurs tuiles (GEMS, lue
-- dans les fichiers .tileson du jeu le 24/11). Une gemme déjà ramassée : retirée quand on passe à côté.
-- Le plan est lu côté serveur (sm.storage), la boussole est mise à jour côté client : chez l'hôte, les deux
-- partagent ce fichier.

local CELL = 64            -- taille d'une case (CELL_SIZE du jeu)
local CHUNK = 16           -- taille d'un bloc de terrain (CHUNK_SIZE)
local NEAR_RADIUS = 64     -- minerais rares : affichés à moins de 64 m
local GEM_CHECK = 30       -- une gemme à moins de 30 m est chargée : on vérifie qu'elle est encore là
local PREFIX = "sd_compass_"
local ICONS = "ItemIconsSetSurvival0"

local mineOn, surfaceOn = false, false
local surfaceRadius = 300
local radiusLoaded = false

-- Gemmes : uuid de l'objet (son icône) ; position dans chaque tuile (x, y, z en mètres)
local GEM_ITEM = {
	diamond = "9dcd7de9-477c-4334-80e8-42e2edb221cf", vortex = "cffd3eb7-21db-4dde-bbc3-453e6bd7d941",
	bubble = "64e8cdbf-14fa-4c8d-b089-27e3e12542f7", giga = "1db5d0d5-44c2-424e-b74c-234da226341f",
}
local GEM_NAME = { diamond = "Diamond Gem", vortex = "Vortex Gem", bubble = "Bubble Gem", giga = "Giga Gem" }
local GEMS = {
	drill1_cave_3a_bot_8x8x3 = { { "diamond", 3.8, 102.5, 34.9 } },
	drill1_cave_4b_bot_8x8x4 = { { "bubble", 83.9, 63.2, 50.2 } },
	drill1_cave_5a_top_8x8x5 = { { "vortex", 30.4, 108.7, 68.5 } },
	drill1_cave_8a_8x8x8 = { { "diamond", 72.5, 26.2, 41.0 }, { "diamond", 65.8, 88.0, 89.3 } },
	tunnelpocket_large_04_ds_4x4x4 = { { "vortex", 36.7, 9.3, 53.1 } },
	tunnelpocket_large_underwaterRock1_ds_4x4x3 = { { "vortex", 23.1, 12.6, 8.0 }, { "vortex", 47.3, 46.8, 8.5 } },
	drill2_cave_3b_top_8x8x3 = { { "bubble", 113.0, 100.9, 32.6 } },
	drill2_cave_4a_top_8x8x4 = { { "bubble", 74.0, 106.5, 22.4 } },
	drill2_cave_8a_8x8x8 = { { "vortex", 83.5, 63.3, 113.3 } },   -- (deux gemmes collées : une seule icône)
	drill2_tunnelpocket_large_square_4x4x4 = { { "vortex", 34.2, 45.0, 51.1 } },
	drill2_tunnelpocket_large_vertical_3x3x6 = { { "bubble", 3.6, 14.0, 76.8 } },
	drill2_tunnelpocket_small_01_2x2x2 = { { "diamond", 12.7, 8.5, 21.6 } },
	onboarding_cave_final_12x16x8 = { { "diamond", 93.2, 29.7, 22.2 } },
	onboarding_cave_join_12x8x8 = { { "diamond", 159.1, 22.0, 18.1 } },
	pocket_tiny_gigagem_1x1x1 = { { "giga", 5.5, 10.3, 5.1 } },
}
local GEM_UUIDS = {}
for _, uuid in pairs( GEM_ITEM ) do
	GEM_UUIDS[uuid] = true
end

-- Poches qui ressemblent à des structures, d'après le nom de leur tuile (à ajuster avec l'auteur)
local STRUCTURES = {
	{ "controlstation", "Control station", "icon_compass_controlstation.png" },
	{ "undergroundstation", "Station", "icon_compass_controlstation.png" },
	{ "scrapyard", "Scrapyard", "icon_compass_warehouse.png" },
	{ "dungeon", "Dungeon", "icon_compass_warehouse.png" },
	{ "reward", "Reward room", "icon_compass_warehouse.png" },
	{ "minerbot", "Minerbot nest", "icon_compass_bot.png" },
	{ "cablebots", "Cablebot nest", "icon_compass_bot.png" },
	{ "veindrillspawner", "Drill spawner", "icon_compass_bot.png" },
	{ "combatcube", "Combat cube", "icon_compass_bot.png" },
}
local HUB_STATIONS = {
	axobot = "Axobot", pylon = "Pylon", station_caster = "Caster", station_dispenser = "Dispenser",
	station_powerrails = "Power rails", station_smelter = "Smelter", vault_door = "Vault door", vault = "Vault",
}

-- Minerais rares, à proximité : uuid du « harvestable » -> objet (pour l'icône)
local NEAR_ORES = {
	["dd9e449a-8649-4339-b67a-dc6b73c4df79"] = "b23f64dd-8182-4d73-90bf-6ccb9dd24d4d",   -- Matrixium
	["e67ebc76-ac0f-474c-bdcb-580d1e15f3d5"] = "2350ac11-e6e3-46da-ac1e-62baf4d581b6",   -- Disconite
	["da59296e-9c61-4ab0-a5ee-ee1715e57128"] = "84fdb4ca-46cd-424b-b608-0998741941dc",   -- cristalium
	["22b5db6c-d7d7-4635-8b9d-c700e282e41b"] = "84fdb4ca-46cd-424b-b608-0998741941dc",
	["4c05950e-31e5-4cfe-a746-f2f6fe65f07f"] = "84fdb4ca-46cd-424b-b608-0998741941dc",
	["d862dea3-36af-4eb6-bce1-8d12d8be0f00"] = "3be58cc4-04b4-455d-a9c3-8a8fd262b6d6",   -- coralium
	["0e79a87f-b242-4332-94de-7975fd99fed3"] = "3be58cc4-04b4-455d-a9c3-8a8fd262b6d6",
	["6903b378-3fce-45b3-917b-e502e22834cc"] = "3be58cc4-04b4-455d-a9c3-8a8fd262b6d6",
}

-- Lieux de la surface : type de lieu (POI_* de terrain_overworld) -> nom, icône
local function poi( name, image ) return { name, image or "icon_compass_outline.png" } end
local POI = {
	[101] = poi( "Crash site", "icon_compass_spaceship.png" ), [102] = poi( "Hideout", "icon_compass_hideout.png" ),
	[104] = poi( "Ruined city" ), [105] = poi( "Crashed ship", "icon_compass_spaceship.png" ), [107] = poi( "Burial site" ),
	[108] = poi( "Labyrinth" ), [115] = poi( "Kiosk" ), [121] = poi( "Chemical lake" ), [138] = poi( "Service elevator" ),
	[139] = poi( "Excavation bridge" ), [141] = poi( "Schematic station" ), [142] = poi( "Chemical pool" ),
	[305] = poi( "Oil pool" ), [306] = poi( "Oil lake" ), [804] = poi( "Excavation" ),
	[110] = poi( "Vegetable Packing Station", "icon_compass_vegetable_packingstation.png" ),
	[111] = poi( "Fruit Packing Station", "icon_compass_fruit_packingstation.png" ),
}
for _, id in ipairs( { 103, 137, 206, 304, 507, 803 } ) do POI[id] = poi( "Growlab", "icon_compass_growlab.png" ) end
for _, id in ipairs( { 109, 124 } ) do POI[id] = poi( "Mechanic Station", "icon_compass_mechanicstation.png" ) end
for _, id in ipairs( { 112, 113, 114, 123 } ) do POI[id] = poi( "Warehouse", "icon_compass_warehouse.png" ) end
for _, id in ipairs( { 106, 116, 201, 502, 601 } ) do POI[id] = poi( "Camp" ) end
for _, id in ipairs( { 117, 120, 202, 204, 401, 503, 602, 604, 805 } ) do POI[id] = poi( "Ruin" ) end
for _, id in ipairs( { 118, 122, 140, 203, 207, 301, 402, 504, 603, 801, 802 } ) do POI[id] = poi( "Point of interest" ) end
for _, id in ipairs( { 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 205, 302, 303, 403, 404, 505, 506, 605, 606 } ) do
	POI[id] = poi( "Builder quest", "icon_compass_side_quest.png" )
end

-------------------------------------------------------------------------------- Calculs (sans le jeu)

-- RotateLocal2 du jeu (terrain_util2.lua)
local function rotate( rotation, x, y, sizeX, sizeY )
	if rotation == 1 then return sizeY - y, x end
	if rotation == 2 then return sizeX - x, sizeY - y end
	if rotation == 3 then return y, sizeX - x end
	return x, y
end

-- DecodeVec3 du jeu (chunk_raster.lua)
local function decode3( value, bx, by, bz )
	return bit.band( value, 2 ^ bx - 1 ), bit.band( bit.rshift( value, bx ), 2 ^ by - 1 ),
		bit.band( bit.rshift( value, bx + by ), 2 ^ bz - 1 )
end

-- Une « cave » d'une case : quel morceau de quelle tuile, tourné, à quelle hauteur (DecodeCaveTransform)
local function decodeCave( value )
	return {
		index = bit.band( value, 0xff ),
		dz = bit.band( bit.rshift( value, 8 ), 0xf ),
		sx = bit.band( bit.rshift( value, 16 ), 0x3 ), sy = bit.band( bit.rshift( value, 18 ), 0x3 ),
		rotation = bit.band( bit.rshift( value, 20 ), 0x3 ),
	}
end

-- Une « poche » d'une case (DecodePocketTransform)
local function decodePocket( value )
	local dx, dy, dz = decode3( bit.rshift( value, 8 ), 2, 2, 4 )
	local wx, wy = decode3( bit.rshift( value, 16 ), 2, 2, 4 )
	return {
		index = bit.band( value, 0xff ), dx = dx, dy = dy, dz = dz, wx = wx + 1, wy = wy + 1,
		sx = bit.band( bit.rshift( value, 24 ), 0x3 ), sy = bit.band( bit.rshift( value, 26 ), 0x3 ),
		rotation = bit.band( bit.rshift( value, 28 ), 0x3 ),
	}
end

-- Un point d'une tuile (mètres) -> position dans le monde, pour la case (cx, cy) ; nil s'il n'est pas dans
-- cette case (comme GetCreationsForCell : chaque case ne pose que sa part de la tuile)
local function caveToWorld( cave, cx, cy, x, y, z )
	if math.floor( x / CELL ) ~= cave.sx or math.floor( y / CELL ) ~= cave.sy then
		return nil
	end
	local rx, ry = rotate( cave.rotation, x - cave.sx * CELL, y - cave.sy * CELL, CELL, CELL )
	return cx * CELL + rx, cy * CELL + ry, z + cave.dz * CHUNK
end

local function pocketToWorld( pocket, cx, cy, x, y, z )
	local rx, ry = rotate( pocket.rotation, x - pocket.sx * CHUNK, y - pocket.sy * CHUNK, pocket.wx * CHUNK, pocket.wy * CHUNK )
	rx, ry = rx + pocket.dx * CHUNK, ry + pocket.dy * CHUNK
	if math.floor( rx / CELL ) ~= 0 or math.floor( ry / CELL ) ~= 0 then
		return nil
	end
	return cx * CELL + rx, cy * CELL + ry, z + pocket.dz * CHUNK
end

local function tileName( tiles, uid )
	local entry = tiles and uid and tiles[tostring( uid )]
	local path = type( entry ) == "table" and entry.path or nil
	return path and path:match( "([^/]+)%.tile$" ) or nil
end

-- Taille en blocs de terrain d'après le nom (« …_4x4x3 »)
local function chunkSize( name )
	local x, y, z = name:match( "_(%d+)x(%d+)x(%d+)$" )
	return tonumber( x ) or 4, tonumber( y ) or 4, tonumber( z ) or 4
end

local function structureOf( name )
	local lower = name:lower()
	for _, s in ipairs( STRUCTURES ) do
		if lower:find( s[1], 1, true ) then
			return s
		end
	end
	return nil
end

local function forCells( grid, fn )
	for cy, row in pairs( grid or {} ) do
		for cx, list in pairs( row ) do
			if type( list ) == "table" then
				for _, value in ipairs( list ) do
					fn( cx, cy, value )
				end
			end
		end
	end
end

-- Plan d'une mine -> icônes permanentes { key, label, x, y, z, image | item, gem }
-- cells : sm.storage.loadTerrainData ; tiles : la base des tuiles (« tileData<monde> »)
function SD.compassScanMine( cells, tiles )
	local found, seen, names = {}, {}, {}
	local list = cells.tileList or {}
	local function add( key, mark )
		if not seen[key] then
			seen[key] = true
			mark.key = key
			found[#found + 1] = mark
		end
	end
	local function place( kind, cx, cy, value )
		local part = kind == "cave" and decodeCave( value ) or decodePocket( value )
		local name = tileName( tiles, list[part.index] )
		if not name then
			return
		end
		names[name] = true
		local toWorld = kind == "cave" and caveToWorld or pocketToWorld
		for _, gem in ipairs( GEMS[name] or {} ) do
			local x, y, z = toWorld( part, cx, cy, gem[2], gem[3], gem[4] )
			if x then
				add( string.format( "gem_%d_%d_%d", x, y, z ), { label = GEM_NAME[gem[1]], item = GEM_ITEM[gem[1]], gem = true, x = x, y = y, z = z } )
			end
		end
		local structure = structureOf( name )
		if structure then
			local sx, sy, sz = chunkSize( name )
			local x, y, z = toWorld( part, cx, cy, sx * CHUNK / 2, sy * CHUNK / 2, sz * CHUNK / 2 )
			if x then
				add( string.format( "st_%d_%d", x / 8, y / 8 ), { label = structure[2], image = structure[3], x = x, y = y, z = z } )
			end
		end
	end
	forCells( cells.caves, function( cx, cy, value ) place( "cave", cx, cy, value ) end )
	forCells( cells.pockets, function( cx, cy, value ) place( "pocket", cx, cy, value ) end )
	-- Tuiles de la grille (niveaux au plan fixe : stations, Scrapyard…) : le milieu des cases de la tuile
	local grid = {}
	for cy, row in pairs( cells.uid or {} ) do
		for cx, uid in pairs( row ) do
			local name = tileName( tiles, uid )
			local structure = name and structureOf( name )
			if structure then
				names[name] = true
				local g = grid[name] or { n = 0, x = 0, y = 0, structure = structure }
				g.n, g.x, g.y = g.n + 1, g.x + cx * CELL + CELL / 2, g.y + cy * CELL + CELL / 2
				grid[name] = g
			end
		end
	end
	for name, g in pairs( grid ) do
		add( "grid_" .. name, { label = g.structure[2], image = g.structure[3], x = g.x / g.n, y = g.y / g.n, z = 0 } )
	end
	return found, names
end

-- Lieux de la surface -> { key, label, image, x, y } : les cases d'une même tuile (même uid) qui se
-- touchent forment un lieu, placé au milieu
function SD.compassScanSurface( terrain, tiles )
	if type( terrain ) == "table" and not terrain.uid and type( terrain[2] ) == "table" then
		terrain = terrain[2]   -- monde « terrain_custom »
	end
	local found = {}
	if type( terrain ) ~= "table" or type( terrain.uid ) ~= "table" or type( tiles ) ~= "table" then
		return found
	end
	local cellOf, done = {}, {}
	for cy, row in pairs( terrain.uid ) do
		for cx, uid in pairs( row ) do
			local tile = tiles[tostring( uid )]
			if type( tile ) == "table" and POI[tile.poiType] then
				cellOf[cx .. "," .. cy] = { x = cx, y = cy, uid = tostring( uid ), poi = tile.poiType }
			end
		end
	end
	for key, start in pairs( cellOf ) do
		if not done[key] then
			local stack, n, sx, sy = { start }, 0, 0, 0
			done[key] = true
			while #stack > 0 do
				local c = table.remove( stack )
				n, sx, sy = n + 1, sx + c.x * CELL + CELL / 2, sy + c.y * CELL + CELL / 2
				for _, d in ipairs( { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } } ) do
					local k = ( c.x + d[1] ) .. "," .. ( c.y + d[2] )
					local other = cellOf[k]
					if other and not done[k] and other.uid == start.uid then
						done[k] = true
						stack[#stack + 1] = other
					end
				end
			end
			local p = POI[start.poi]
			found[#found + 1] = { key = string.format( "poi_%d_%d", sx / n, sy / n ), label = p[1], image = p[2], x = sx / n, y = sy / n, z = 0 }
		end
	end
	return found
end

-------------------------------------------------------------------------------- Dans le jeu

local scans = {}          -- id du monde -> { mine = bool, marks = {...} } (calculé côté serveur)
local wantedWorld = nil   -- monde de l'hôte (vu côté client), à calculer
local logged = {}

local function scanWorld( worldId )
	local ok, result = pcall( function()
		local terrain = GetTerrainData and GetTerrainData( worldId ) or sm.storage.loadTerrainData( worldId )
		local tiles = GetTileData and GetTileData( worldId ) or sm.storage.load( "tileData" .. worldId )
		if type( terrain ) == "table" and ( terrain.caves or terrain.pockets ) then
			local marks, names = SD.compassScanMine( terrain, tiles )
			-- Stations du Mining hub et ascenseurs : positions enregistrées par la génération du monde
			local markers = sm.storage.load( STORAGE_CHANNEL_PRECACHED_MARKERS or 68 ) or {}
			for _, m in ipairs( markers[worldId] or {} ) do
				local station = m.params and type( m.params.name ) == "string" and m.params.name:match( "^quest_activate_mininghub%.(.+)$" )
				if station and m.pos then
					marks[#marks + 1] = { key = "hub_" .. station, label = HUB_STATIONS[station] or station, x = m.pos.x, y = m.pos.y, z = m.pos.z,
						image = station == "pylon" and "icon_compass_mininghub.png" or "icon_compass_controlstation.png" }
				end
			end
			local elevators = sm.storage.load( STORAGE_CHANNEL_ELEVATOR_LOCATIONS or 73 ) or {}
			for i, node in ipairs( elevators[worldId] or {} ) do
				if type( node ) == "table" and node.pos then
					marks[#marks + 1] = { key = "elevator_" .. i, label = "Elevator", image = "icon_compass_underground_elevator_01.png",
						x = node.pos.x, y = node.pos.y, z = node.pos.z }
				end
			end
			local list = {}
			for name in pairs( names ) do
				list[#list + 1] = name
			end
			table.sort( list )
			SD.log( "compass: mine " .. worldId .. ": " .. #marks .. " marks; tiles " .. table.concat( list, " " ) )
			return { mine = true, marks = marks }
		end
		local marks = SD.compassScanSurface( terrain, tiles )
		SD.log( "compass: world " .. worldId .. ": " .. #marks .. " places" )
		return { mine = false, marks = marks }
	end )
	if not ok then
		SD.log( "compass: " .. tostring( result ) )
		return { mine = false, marks = {} }
	end
	return result
end

-- Côté serveur : calcule le plan du monde où se trouve l'hôte (une fois par monde)
SD.everyTick( function()
	if ( mineOn or surfaceOn ) and wantedWorld and not scans[wantedWorld] then
		scans[wantedWorld] = scanWorld( wantedWorld )
	end
end )

-- Côté client : les icônes sur la boussole
local shown = {}          -- clé -> true
local gone = {}           -- gemmes ramassées (pour cette session)
local currentWorld = nil
local ticks = 0

local function hud()
	return g_compassHud ~= nil
end

local function show( key, mark )
	local compass = g_compassHud
	local name = PREFIX .. key
	if not shown[key] then
		if mark.image then
			compass:compassAddIcon( name, mark.image )
		else
			compass:compassAddIcon( name )
			compass:setItemIcon( name, ICONS, "ItemIcons", mark.item )
		end
		compass:compassSetIconWorldPosition( name, sm.vec3.new( mark.x, mark.y, mark.z or 0 ) )
		shown[key] = true
	end
	compass:setVisible( name, true )
end

local function hide( key )
	if shown[key] and g_compassHud then
		pcall( function() g_compassHud:compassRemoveIcon( PREFIX .. key ) end )
	end
	shown[key] = nil
end

local function hideAll()
	for key in pairs( shown ) do
		hide( key )
	end
end

-- Une gemme proche est-elle encore là ?
local function gemStillThere( mark, world )
	local contacts = sm.physics.getSphereContacts( sm.vec3.new( mark.x, mark.y, mark.z ), 4, world )
	for _, body in ipairs( contacts and contacts.bodies or {} ) do
		for _, shape in ipairs( body:getShapes() ) do
			if GEM_UUIDS[tostring( shape.uuid )] then
				return true
			end
		end
	end
	return false
end

local function update()
	local player = sm.localPlayer.getPlayer()
	local character = player and player.character
	if not character or not sm.exists( character ) then
		return
	end
	local world = character:getWorld()
	local worldId = world and world.id
	if worldId ~= currentWorld then
		hideAll()
		currentWorld = worldId
	end
	wantedWorld = worldId
	local scan = worldId and scans[worldId]
	if not scan then
		return
	end
	local here = character.worldPosition
	local wanted = {}
	if scan.mine and mineOn then
		for _, mark in ipairs( scan.marks ) do
			if not gone[mark.key] then
				if mark.gem and ( here - sm.vec3.new( mark.x, mark.y, mark.z ) ):length() < GEM_CHECK and not gemStillThere( mark, world ) then
					gone[mark.key] = true
					SD.log( "compass: " .. mark.label .. " at " .. math.floor( mark.x ) .. "," .. math.floor( mark.y ) .. " is gone" )
				else
					wanted[mark.key] = mark
				end
			end
		end
		local contacts = sm.physics.getSphereContacts( here, NEAR_RADIUS, world, sm.physics.filter.harvestable )
		for _, h in ipairs( contacts and contacts.harvestables or {} ) do
			local item = sm.exists( h ) and NEAR_ORES[tostring( h.uuid )]
			if item then
				local p = h.worldPosition
				wanted["ore_" .. h.id] = { item = item, x = p.x, y = p.y, z = p.z }
			end
		end
	elseif not scan.mine and surfaceOn then
		for _, mark in ipairs( scan.marks ) do
			local dx, dy = mark.x - here.x, mark.y - here.y
			if dx * dx + dy * dy <= surfaceRadius * surfaceRadius then
				wanted[mark.key] = { image = mark.image, x = mark.x, y = mark.y, z = here.z }
			end
		end
	end
	for key in pairs( shown ) do
		if not wanted[key] then
			hide( key )
		end
	end
	for key, mark in pairs( wanted ) do
		show( key, mark )
	end
end

SD.everyClientTick( function()
	ticks = ticks + 1
	if ticks % 40 ~= 0 then
		return
	end
	if not ( mineOn or surfaceOn ) then
		if next( shown ) then
			hideAll()
		end
		return
	end
	if not hud() then
		return
	end
	local ok, err = pcall( update )
	if not ok and not logged[tostring( err )] then
		logged[tostring( err )] = true
		SD.log( "compass: " .. tostring( err ) )
	end
end )

local function noCompassText( on, label )
	if on and not hud() then
		return "#ff5555" .. label .. " needs the game's compass (Survival, Compass HUD on in the game settings)"
	end
	return nil
end

SD.toggle( {
	name = "/minecompass",
	label = "Mine compass",
	help = "Toggle gems, structures and rare ores of the mines on your compass",
	get = function() return mineOn end,
	set = function( game, on ) mineOn = on end,
	text = function( on )
		return noCompassText( on, "Mine compass" ) or ( on and "Mine compass on" or "Mine compass off" )
	end
} )

SD.toggle( {
	name = "/surfacecompass",
	label = "Surface compass",
	help = "Toggle the places around you on your compass: /surfacecompass on 300 (distance in meters)",
	get = function() return surfaceOn end,
	set = function( game, on, args )
		local wanted = tonumber( args and args[2] )
		if wanted then
			surfaceRadius = math.max( 50, math.min( 2000, wanted ) )
			if SD_NATIVE_SETTING then
				SD_NATIVE_SETTING( "compass_radius", tostring( surfaceRadius ) )
			end
		elseif not radiusLoaded and SD_NATIVE_SETTING then
			surfaceRadius = math.max( 50, math.min( 2000, tonumber( SD_NATIVE_SETTING( "compass_radius" ) ) or surfaceRadius ) )
		end
		radiusLoaded = true
		surfaceOn = on
	end,
	text = function( on )
		return noCompassText( on, "Surface compass" ) or ( on and ( "Surface compass on (" .. surfaceRadius .. " m)" ) or "Surface compass off" )
	end
} )
