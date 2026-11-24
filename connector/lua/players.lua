-- SPDX-License-Identifier: GPL-3.0-or-later
-- Multijoueur : la liste des joueurs connectés et des actions sur chacun (application seulement).
-- L'hôte agit sur tout le monde ; rien à installer chez les autres joueurs. Un invité qui a ScrapDeck (voir
-- _guests.lua) voit la liste et peut seulement aller vers un joueur ("player tpto").
--   "players"                         -> "<id>|<nom>|<hôte 0/1>|<monde>|<lieu>|<distance>|<pv>|<pv max>|<à terre 0/1>|<scrapdeck>|<moi 0/1>;..."
--                                        lieu = "main" (monde principal) ou "other" (entrepôt, mine…),
--                                        distance = -1 si le joueur n'est pas dans le même monde que celui qui
--                                        demande, pv vides si inconnus,
--                                        scrapdeck = "" (pas de ScrapDeck), "host", ou le niveau accordé à cet
--                                        invité : "ask" (pas encore de réponse), "none", "self", "all"
--   "player tpto <id>"                -> l'hôte va à côté du joueur
--   "player tphere <id>"              -> le joueur vient à côté de l'hôte
--   "player revive <id>" / "player heal <id>" / "player perk <id> [all|bonus_health|…]" (buffs du burger)
--   "player bags <id> [here]"         -> ses sacs de mort devant lui (ou devant l'hôte avec "here")
--   "player give <id> <objet> [nombre]"
--   "regroup"                         -> tous les autres joueurs viennent à côté de l'hôte
local hostCharacter = SD.hostCharacter

-- PV d'un joueur : seulement le script du joueur (Survie) les connaît. On lui ajoute une méthode qui les
-- recopie dans une table partagée (les globales sont communes à tous les scripts), appelée tout de suite.
local function installStats()
	if type( SurvivalPlayer ) ~= "table" or SurvivalPlayer.sv_sd_stats then
		return
	end
	function SurvivalPlayer.sv_sd_stats( self )
		local saved = self.sv and self.sv.saved
		local stats = saved and saved.stats
		if stats then
			SD.playerStats[self.player.id] = { hp = stats.hp, maxhp = stats.maxhp, conscious = saved.isConscious ~= false }
		end
	end
end

local function readStats( player )
	installStats()
	SD.playerStats = SD.playerStats or {}
	SD.playerStats[player.id] = nil
	if type( SurvivalPlayer ) == "table" and SurvivalPlayer.sv_sd_stats then
		pcall( sm.event.sendToPlayer, player, "sv_sd_stats", nil, sm.event.types.instant )
	end
	return SD.playerStats[player.id]
end

local function findPlayer( id )
	id = tonumber( id )
	for _, player in ipairs( sm.player.getAllPlayers() ) do
		if player.id == id then
			return player
		end
	end
	return nil
end

local function overworldOf( game )
	return game and game.sv and game.sv.saved and game.sv.saved.overworld
end

local function clean( text )
	return ( tostring( text or "" ):gsub( "[|;\r\n]", " " ) )
end

-- Met "player" à côté de "destination" (un personnage). Place n° "slot" en cercle autour, pour ne pas
-- poser tout le monde au même endroit. Dans un autre monde : comme le jeu le fait pour les ascenseurs.
local function moveNextTo( game, player, destination, slot )
	local angle = ( slot or 0 ) * 2 * math.pi / 6
	local offset = sm.vec3.new( math.cos( angle ) * 1.5, math.sin( angle ) * 1.5, 0.3 )
	local position = destination.worldPosition + offset
	local look = destination.worldPosition - position
	look = sm.vec3.new( look.x, look.y, 0 )
	if look:length() < 0.01 then
		look = sm.vec3.new( 0, 1, 0 )
	end
	look = look:normalize()
	local world = destination:getWorld()
	local current = player:getCharacter()
	if current and sm.exists( current ) and current:getWorld() == world then
		local yaw, pitch = SD.angles( look )
		SD.teleport( player, world, position, yaw, pitch )
		return true
	end
	if game and type( game.sv_e_recreatePlayerInWorld ) == "function" then
		game:sv_e_recreatePlayerInWorld( { world = world, pos = position, dir = look, player = player } )
		return true
	end
	return false, "#ff5555This player is in another world (only possible in Survival)"
end

SD.register( {
	name = "/players",
	guest = "self",
	quiet = true,
	chat = false,
	remote = function( game, args, me )
		local myChar = hostCharacter( me )
		local overworld = overworldOf( game )
		local parts = {}
		for _, player in ipairs( sm.player.getAllPlayers() ) do
			local character = hostCharacter( player )
			local worldId, place, distance, downed = -1, "none", -1, 0
			if character then
				local world = character:getWorld()
				worldId = world.id
				place = ( not overworld or world == overworld ) and "main" or "other"
				if myChar and myChar:getWorld() == world then
					distance = ( character.worldPosition - myChar.worldPosition ):length()
				end
				downed = character:isDowned() and 1 or 0
			end
			local stats = readStats( player )
			if stats and not stats.conscious then
				downed = 1
			end
			local isHost = SD.isHostPlayer( player )
			local scrapdeck = isHost and "host" or ( SD.guestsSeen[player.id] and SD.levelOf( player ) or "" )
			parts[#parts + 1] = string.format( "%d|%s|%d|%d|%s|%.0f|%s|%s|%d|%s|%d", player.id, clean( player.name ),
				isHost and 1 or 0, worldId, place, distance,
				stats and string.format( "%.0f", stats.hp ) or "", stats and string.format( "%.0f", stats.maxhp ) or "", downed,
				scrapdeck, player.id == me.id and 1 or 0 )
		end
		return table.concat( parts, ";" )
	end
} )

-- Actions sur un joueur
local ACTIONS = {}

function ACTIONS.tpto( game, host, target, args, reply )
	local destination = hostCharacter( target )
	if not destination then
		return reply( "#ff5555This player has no character right now" )
	end
	if not hostCharacter( host ) then
		return reply( "#ff5555You have no character right now" )
	end
	local ok, err = moveNextTo( game, host, destination, 0 )
	reply( ok and ( "Teleported to " .. clean( target.name ) ) or err )
end

function ACTIONS.tphere( game, host, target, args, reply )
	local destination = hostCharacter( host )
	if not destination then
		return reply( "#ff5555You have no character right now" )
	end
	if target.id == host.id then
		return reply( "#ff5555That is you" )
	end
	local ok, err = moveNextTo( game, target, destination, 0 )
	reply( ok and ( clean( target.name ) .. " was brought to you" ) or err )
end

function ACTIONS.revive( game, host, target, args, reply )
	local character = hostCharacter( target )
	local stats = readStats( target )
	local downed = ( character and character:isDowned() ) or ( stats and not stats.conscious )
	if not downed then
		return reply( "#ff5555" .. clean( target.name ) .. " is not downed" )
	end
	sm.event.sendToPlayer( target, "sv_n_revive", { skipRevivalItem = true } )
	reply( clean( target.name ) .. " was revived" )
end

function ACTIONS.heal( game, host, target, args, reply )
	-- Même chemin que quand on mange ; le jeu limite aux PV max
	sm.event.sendToPlayer( target, "sv_e_eat", { hpGain = 1000 } )
	reply( clean( target.name ) .. " was healed" )
end

function ACTIONS.perk( game, host, target, args, reply )
	if not SD.givePerks then
		return reply( "#ff5555Perks are not available" )
	end
	local result = SD.givePerks( target, args[3] )
	if string.sub( result, 1, 1 ) ~= "#" then
		result = clean( target.name ) .. ": " .. result
	end
	reply( result )
end

function ACTIONS.bags( game, host, target, args, reply )
	if not SD.bringBags then
		return reply( "#ff5555Death bags are not available" )
	end
	local toHost = args[3] == "here"
	local destination = hostCharacter( toHost and host or target )
	if not destination then
		return reply( "#ff5555No character to bring the bags to" )
	end
	SD.bringBags( target, destination, function( text )
		if text:sub( 1, 1 ) == "#" then
			reply( text )
		else
			reply( text .. ( toHost and " (to you)" or ( " (to " .. clean( target.name ) .. ")" ) ) )
		end
	end )
end

function ACTIONS.give( game, host, target, args, reply )
	local give = SD.commands["/give"]
	local text = args[3]
	if not give or not text then
		return reply( "#ff5555Usage: player give <id> <item> [quantity]" )
	end
	local quantity = math.floor( tonumber( args[4] ) or 1 )
	if quantity < 1 or quantity > 100000 then
		return reply( "#ff5555Quantity must be between 1 and 100000" )
	end
	local item, matches = SD.findItem( text )
	if not item then
		if #matches == 0 then
			return reply( "#ff5555No item matches '" .. text .. "'" )
		end
		return reply( "#ff5555Several items match '" .. text .. "': " .. SD.formatNames( matches, 8 ) )
	end
	local result = give.server( game, { uuid = tostring( item.uuid ), quantity = quantity, title = item.title }, target )
	if type( result ) == "string" and result:sub( 1, 1 ) ~= "#" then
		result = result .. " to " .. clean( target.name )
	end
	reply( result )
end

SD.simple( {
	name = "/player",
	guest = "self",
	chat = false,
	async = true,
	run = function( game, args, host, reply )
		local action = ACTIONS[args[1] or ""]
		if not action then
			return reply( "#ff5555Usage: player tpto|tphere|revive|heal|perk|bags|give <id> ..." )
		end
		local target = findPlayer( args[2] )
		if not target then
			return reply( "#ff5555This player is no longer in the game" )
		end
		-- Un invité peut seulement aller vers quelqu'un (ici "host" = celui qui demande)
		if not SD.isHostPlayer( host ) and args[1] ~= "tpto" then
			return reply( "#ff5555Only the host can do this to other players" )
		end
		if target.id == host.id and args[1] == "tpto" then
			return reply( "#ff5555That is you" )
		end
		action( game, host, target, args, reply )
	end
} )

SD.simple( {
	name = "/regroup",
	chat = false,
	run = function( game, args, host )
		local destination = hostCharacter( host )
		if not destination then
			return "#ff5555You have no character right now"
		end
		local moved, failed, slot = 0, 0, 0
		for _, player in ipairs( sm.player.getAllPlayers() ) do
			if player.id ~= host.id and hostCharacter( player ) then
				slot = slot + 1
				if moveNextTo( game, player, destination, slot ) then
					moved = moved + 1
				else
					failed = failed + 1
				end
			end
		end
		if moved == 0 and failed == 0 then
			return "#ff5555Nobody else is in the game"
		end
		return string.format( "Brought %d player%s to you", moved, moved > 1 and "s" or "" )
			.. ( failed > 0 and string.format( " (%d in another world could not be moved)", failed ) or "" )
	end
} )
