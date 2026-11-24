-- SPDX-License-Identifier: GPL-3.0-or-later
-- Waypoint teleport (liste des lieux connus)

-- Les lieux connus du monde principal : le jeu garde pour chaque case de la carte (64 m) des étiquettes
-- (entrepôt, Growlab, casse...) et la hauteur du sol. Les cases voisines de même étiquette forment un lieu.
-- Réponse : "<world_id>;<catégorie>|<nom>|x|y|z|distance[|icône|couleur];..." (application seulement)
-- Icône et couleur : seulement pour les balises (numéros du jeu : iconIndex de 0 à 23, colorIndex de 1 à 8).
local PLACES = {
	{ tag = "WAREHOUSE2", category = "Warehouses", name = "Warehouse (2 floors)" },
	{ tag = "WAREHOUSE3", category = "Warehouses", name = "Warehouse (3 floors)" },
	{ tag = "WAREHOUSE4", category = "Warehouses", name = "Warehouse (4 floors)" },
	{ tag = "WAREHOUSE4QUEST", category = "Warehouses", name = "Warehouse (quest)" },
	{ tag = "MINIDUNGEON", category = "Growlabs", name = "Growlab" },
	{ tag = "SCRAPYARD", category = "Misc", name = "Farmbot scrapyard" },
	{ tag = "STARTAREA", category = "Misc", name = "Start area" },
}

-- Lieux enregistrés par la génération du monde (STORAGE_CHANNEL_LOCATIONS, voir terrain_overworld.lua du jeu)
-- Les Growlabs y sont tous les 7 (le 7e est dans la ville en ruines, une case sans étiquette MINIDUNGEON :
-- d'où son absence avant le 15/11). Quand ils y sont, l'étiquette MINIDUNGEON n'est plus utilisée.
local NAMED = {
	hideout = { category = "Misc", name = "Hideout" },
	vegetableStation = { category = "Packing stations", name = "Vegetable Packing Station" },
	fruitStation = { category = "Packing stations", name = "Fruit Packing Station" },
	growlab_01 = { category = "Growlabs", name = "Growlab 1", growlab = true },
	growlab_02 = { category = "Growlabs", name = "Growlab 2", growlab = true },
	growlab_03 = { category = "Growlabs", name = "Growlab 3", growlab = true },
	growlab_04 = { category = "Growlabs", name = "Growlab 4", growlab = true },
	growlab_05 = { category = "Growlabs", name = "Growlab 5", growlab = true },
	growlab_06 = { category = "Growlabs", name = "Growlab 6", growlab = true },
	growlab_07 = { category = "Growlabs", name = "Growlab 7", growlab = true },
}

-- Lieux retrouvés d'après le type de la case de carte (poiType des tuiles du jeu, voir poi_types.lua) :
-- il y en a plusieurs dans le monde, la liste des lieux du jeu n'en garde qu'un.
local POI_PLACES = {
	[109] = { category = "Misc", name = "Mechanic Station" },   -- POI_MECHANICSTATION_MEDIUM
	[124] = { category = "Misc", name = "Mechanic Station" },   -- POI_MECHANICSTATION_QUEST_MEDIUM
}

-- Quêtes secondaires (nom du marqueur -> titre anglais du jeu)
local SIDE_QUESTS = {
	builder_quest_first_car = "Your First Car",
	builder_quest_harvest_car = "Your Work Car",
	builder_quest_advanced_car = "Your Nice Car",
	builder_quest_02 = "Home is Where the Woc Is",
	builder_quest_03 = "Cardboard Munchies",
	builder_quest_04 = "Just a bot in a Cage",
	builder_quest_05 = "Heart of Corn",
	builder_quest_06 = "Home is Where You go to Bed",
	builder_quest_07 = "Make Some Noise",
	builder_quest_08 = "Bee Like Me",
	builder_quest_09 = "If You Can't Take the Heat...",
	builder_quest_10 = "Round She Goes",
	builder_quest_11 = "Onwards and Upwards",
	builder_quest_12 = "Cageball Rock",
	builder_quest_13 = "Any Which Way but Home",
	builder_quest_14 = "Now the Flowers Will Grow",
	builder_quest_15 = "Timber!",
	builder_quest_16 = "The Pop Don't Stop",
	builder_quest_17 = "Itty Bitty Ditty",
	builder_quest_18 = "A Place to Dump Your Scrap",
	builder_quest_19 = "Every Bot Looks Like a Nail",
	builder_quest_20 = "Building Bridges",
	builder_quest_21 = "The Important Meal",
}

-- Regroupe les cases voisines marquées ( marked["x,y"] = { x, y, height } ) : un lieu par groupe,
-- au centre du groupe, 2 m au-dessus du plus haut sol
local function groupCells( marked, onPlace )
	for _, start in pairs( marked ) do
		if not start.done then
			local group, stack = {}, { start }
			start.done = true
			while #stack > 0 do
				local c = table.remove( stack )
				group[#group + 1] = c
				for _, d in ipairs( { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 } } ) do
					local n = marked[( c.x + d[1] ) .. "," .. ( c.y + d[2] )]
					if n and not n.done and n.key == c.key then
						n.done = true
						stack[#stack + 1] = n
					end
				end
			end
			local sx, sy, top = 0, 0, -1000
			for _, c in ipairs( group ) do
				sx = sx + c.x * 64 + 32
				sy = sy + c.y * 64 + 32
				top = math.max( top, c.height )
			end
			onPlace( sm.vec3.new( sx / #group, sy / #group, top + 2 ), start.key )
		end
	end
end

local function heightOf( cells, x, y )
	local row = cells[y]
	local cell = row and row[x]
	return cell and cell.terrainHeight or 0
end

local function findPlaces( worldId, from )
	local cells = GetCellDataStorage and GetCellDataStorage( worldId )
	if not cells then
		return nil
	end
	local places = {}
	local function add( category, name, position )
		places[#places + 1] = { category = category, name = name, position = position, distance = ( position - from ):length() }
	end
	local ok, locations = pcall( sm.storage.load, STORAGE_CHANNEL_LOCATIONS or 37 )
	if not ok or type( locations ) ~= "table" then
		locations = {}
	end
	local function inThisWorld( entry )
		return type( entry ) == "table" and entry.pos and ( not entry.world or entry.world.id == worldId )
	end
	local growlabsKnown = false
	for key, named in pairs( NAMED ) do
		if named.growlab and inThisWorld( locations[key] ) then
			growlabsKnown = true
		end
	end
	for _, place in ipairs( PLACES ) do
		if not ( place.tag == "MINIDUNGEON" and growlabsKnown ) then
			-- Les cases portant cette étiquette
			local marked = {}
			for y, row in pairs( cells ) do
				for x, cell in pairs( row ) do
					for _, tag in ipairs( cell.tags or {} ) do
						if tag == place.tag then
							marked[x .. "," .. y] = { x = x, y = y, height = cell.terrainHeight or 0, key = place.tag }
						end
					end
				end
			end
			groupCells( marked, function( position )
				add( place.category, place.name, position )
			end )
		end
	end
	-- Cases dont la tuile est d'un type connu (POI_PLACES) ; les cases d'une même tuile (même uuid) forment un lieu
	local terrain = GetTerrainData and GetTerrainData( worldId )
	local tiles = GetTileData and GetTileData( worldId )
	if type( terrain ) == "table" and not terrain.uid and type( terrain[2] ) == "table" then
		terrain = terrain[2]   -- monde « terrain_custom »
	end
	if type( terrain ) == "table" and type( terrain.uid ) == "table" and type( tiles ) == "table" then
		local marked = {}
		for y, row in pairs( terrain.uid ) do
			for x, uid in pairs( row ) do
				local tile = tiles[tostring( uid )]
				if type( tile ) == "table" and POI_PLACES[tile.poiType] then
					marked[x .. "," .. y] = { x = x, y = y, height = heightOf( cells, x, y ), key = tostring( uid ), poi = tile.poiType }
				end
			end
		end
		local poiOf = {}
		for _, c in pairs( marked ) do
			poiOf[c.key] = c.poi
		end
		groupCells( marked, function( position, key )
			local place = POI_PLACES[poiOf[key]]
			add( place.category, place.name, position )
		end )
	end
	-- Lieux précis enregistrés par la génération du monde (Hideout, Packing Stations, Growlabs) et marqueurs des
	-- quêtes secondaires (constructions demandées par les fermiers) : le jeu les calcule une fois pour toutes.
	for key, named in pairs( NAMED ) do
		local entry = locations[key]
		if inThisWorld( entry ) then
			add( named.category, named.name, entry.pos + sm.vec3.new( 0, 0, 1 ) )
		end
	end
	local okMarkers, markers = pcall( sm.storage.load, STORAGE_CHANNEL_PRECACHED_MARKERS or 68 )
	if okMarkers and type( markers ) == "table" and type( markers[worldId] ) == "table" then
		for _, marker in ipairs( markers[worldId] ) do
			local params = marker.params or {}
			if params.isSideQuest and marker.pos then
				local position = marker.pos + sm.vec3.new( 0, 0, 1 )
				places[#places + 1] = { category = "Side quests", name = SIDE_QUESTS[params.name] or tostring( params.name ),
					position = position, distance = ( position - from ):length() }
			end
		end
	end
	-- Balises posées par les joueurs
	local beacons = g_beaconManager and g_beaconManager.sv and g_beaconManager.sv.saved and g_beaconManager.sv.saved.beacons
	for _, beacon in pairs( beacons or {} ) do
		if beacon.position and beacon.world and beacon.world.id == worldId then
			local icon = beacon.iconData or {}
			places[#places + 1] = { category = "Beacons", name = "Beacon", position = beacon.position + sm.vec3.new( 0, 0, 1 ),
				distance = ( beacon.position - from ):length(), icon = icon.iconIndex or 0, color = icon.colorIndex or 1 }
		end
	end
	table.sort( places, function( a, b )
		if a.category ~= b.category then
			return a.category < b.category
		end
		return a.distance < b.distance
	end )
	-- Numéros quand plusieurs lieux ont le même nom
	local count, seen = {}, {}
	for _, p in ipairs( places ) do
		count[p.name] = ( count[p.name] or 0 ) + 1
	end
	for _, p in ipairs( places ) do
		seen[p.name] = ( seen[p.name] or 0 ) + 1
		p.label = count[p.name] > 1 and ( p.name .. " #" .. seen[p.name] ) or p.name
	end
	return places
end

SD.register( {
	name = "/waypoints",
	guest = "self",
	quiet = true,
	chat = false,
	remote = function( game, args, player )
		local character = player:getCharacter()
		if not character then
			return "#ff5555No character"
		end
		local world = character:getWorld()
		local overworld = WorldManager and WorldManager.Sv_GetWorld and WorldManager.Sv_GetWorld( "overworld" )
		if overworld and world ~= overworld then
			return "#ff5555Known places are only available in the main world"
		end
		local places = findPlaces( world.id, character.worldPosition )
		if not places then
			return "#ff5555The game has no map data for this world"
		end
		local parts = { tostring( world.id ) }
		for _, p in ipairs( places ) do
			parts[#parts + 1] = string.format( "%s|%s|%.1f|%.1f|%.1f|%.0f", p.category, p.label,
				p.position.x, p.position.y, p.position.z, p.distance )
				.. ( p.icon and string.format( "|%d|%d", p.icon, p.color ) or "" )
		end
		return table.concat( parts, ";" )
	end
} )
