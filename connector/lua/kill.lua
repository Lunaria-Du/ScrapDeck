-- SPDX-License-Identifier: GPL-3.0-or-later
-- Kill target et Kill around : tuer ou supprimer des créatures.
--   "kill [kill|delete]"                : la créature visée (150 m)
--   "killaround [kill|delete] [rayon]"  : toutes les créatures autour du joueur (rayon en m, 15 par défaut, 200 au plus)
-- Deux façons (demande de l'auteur, 15/11) :
--  - kill (par défaut) : la créature meurt vraiment, avec son butin et ses pièces, comme en combat. Le jeu n'a pas
--    de fonction « tuer » commune à tous les bots, mais tous réagissent à une explosion (server_onExplosion :
--    dégâts = toute leur vie). On fait donc une toute petite explosion sur la créature, sans souffle (force 0,
--    niveau 1 : seuls les blocs les plus fragiles à moins de 50 cm pourraient casser). Les gros bots (Farmbot,
--    Trashbot, Drillbot…) ignorent les explosions : s'ils sont encore là 10 ticks après, on les supprime ;
--  - delete : la créature disparaît, sans rien laisser (seule façon pour le Baby Woc).
-- Les Wocs ne sont pas visés par Kill around (ce sont les vaches du jeu), seulement par Kill target.

local unitName = SD.unitName
local MAX_RADIUS = 200
local DEFAULT_RADIUS = 15

-- Les vaches du jeu, épargnées par Kill around
local function isWoc( character )
	local typeId = tostring( character:getCharacterType() )
	for name, uuid in pairs( g_unitSpawnNames or {} ) do
		if tostring( uuid ) == typeId and ( name == "woc" or name == "babywoc" ) then
			return true
		end
	end
	return false
end

local function mode( text )
	return string.lower( tostring( text or "" ) ) == "delete" and "delete" or "kill"
end

-- Tue ou supprime une liste d'unités (toutes du même monde). done( killed, removed ) à la fin.
local function dispatch( world, units, how, done )
	local started = SD.inWorld( world, function()
		local pending = {}
		for _, unit in ipairs( units ) do
			if sm.exists( unit ) then
				local character = unit.character
				if how == "kill" and character and sm.exists( character ) then
					local ok, err = pcall( sm.physics.explode, character.worldPosition, 1, 0.5, 0.5, 0 )
					if not ok then
						SD.log( "kill: explode failed: " .. tostring( err ) )
					end
					pending[#pending + 1] = unit
				else
					pcall( unit.destroy, unit )
				end
			end
		end
		if how ~= "kill" then
			return done( 0, #units )
		end
		-- 10 ticks plus tard : ceux qui ont survécu (gros bots) sont supprimés
		SD.after( 10, function()
			SD.inWorld( world, function()
				local removed = 0
				for _, unit in ipairs( pending ) do
					if sm.exists( unit ) then
						pcall( unit.destroy, unit )
						removed = removed + 1
					end
				end
				done( #pending - removed, removed )
			end )
		end )
	end )
	return started
end

local function describe( how, killed, removed, name )
	if how == "delete" then
		return "Removed " .. name
	end
	if killed > 0 and removed == 0 then
		return "Killed " .. name
	end
	if killed == 0 and removed > 0 then
		return "Removed " .. name .. " (could not be killed)"
	end
	return string.format( "Killed %d, removed %d (could not be killed)", killed, removed )
end

-- Le jeu du joueur vise (comme le /spawn du jeu), le serveur agit sur l'unité visée.
function SD.Game.cl_sd_killAim( self, data )
	local hit, result = sm.localPlayer.getRaycast( 150 )
	local target = nil
	if hit and result.type == "character" then
		target = result:getCharacter()
	end
	self.network:sendToServer( "sv_sd_killDo", { token = data.token, how = data.how, target = target } )
end

function SD.Game.sv_sd_killDo( self, data, caller )
	if type( data ) ~= "table" then
		return
	end
	local reply = SD.takeReply( data.token, caller )
	if not reply then
		return
	end
	local target = data.target
	if not target or not sm.exists( target ) then
		return reply( "#ff5555Aim at a creature first (150 m max)" )
	end
	if target:isPlayer() then
		return reply( "#ff5555That is a player" )
	end
	local unit = target:getUnit()
	if not unit or not sm.exists( unit ) then
		return reply( "#ff5555This creature cannot be removed" )
	end
	local name = unitName( target )
	local how = mode( data.how )
	local started = dispatch( target:getWorld(), { unit }, how, function( killed, removed )
		reply( describe( how, killed, removed, name ) )
	end )
	if not started then
		reply( "#ff5555World scripts not ready" )
	end
end

SD.simple( {
	name = "/kill",
	guest = "all",
	help = "Kill the creature you are aiming at: /kill (with loot) or /kill delete (just remove it)",
	params = { { "string", "mode", true } },
	async = true,
	run = function( game, args, player, reply )
		game.network:sendToClient( player, "cl_sd_killAim", { token = SD.keepReply( reply, player ), how = mode( args[1] ) } )
	end
} )

SD.simple( {
	name = "/killaround",
	guest = "all",
	help = "Kill every creature around you (not the Wocs): /killaround [kill|delete] [radius]",
	params = { { "string", "mode", true }, { "int", "radius", true } },
	async = true,
	run = function( game, args, player, reply )
		local character = player:getCharacter()
		if not character or not sm.exists( character ) then
			return reply( "#ff5555No character" )
		end
		local how = mode( args[1] )
		local radius = math.max( 1, math.min( MAX_RADIUS, math.floor( tonumber( args[2] ) or DEFAULT_RADIUS ) ) )
		local world, here = character:getWorld(), character.worldPosition
		-- La liste des unités ne se lit que dans le script du monde (le 15/11, lue depuis le script du jeu, elle
		-- restait vide : « rien »)
		local started = SD.inWorld( world, function()
			local units = {}
			local ok, all = pcall( sm.unit.getAllUnits, world )
			if not ok then
				ok, all = pcall( sm.unit.getAllUnits )
			end
			if not ok then
				SD.log( "killaround: getAllUnits failed: " .. tostring( all ) )
			end
			for _, unit in ipairs( ok and type( all ) == "table" and all or {} ) do
				local c = sm.exists( unit ) and unit.character
				if c and sm.exists( c ) and c:getWorld() == world and not isWoc( c )
					and ( c.worldPosition - here ):length() <= radius then
					units[#units + 1] = unit
				end
			end
			SD.log( string.format( "killaround: %d creature(s) within %d m (%d listed)", #units, radius, ok and type( all ) == "table" and #all or 0 ) )
			if #units == 0 then
				return reply( "No creature within " .. radius .. " m" )
			end
			dispatch( world, units, how, function( killed, removed )
				reply( describe( how, killed, removed, #units .. " creature" .. ( #units > 1 and "s" or "" ) ) )
			end )
		end )
		if not started then
			reply( "#ff5555World scripts not ready" )
		end
	end
} )
