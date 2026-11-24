-- SPDX-License-Identifier: GPL-3.0-or-later
-- Positions enregistrées dans la base de ScrapDeck (application seulement, pas de commande de chat).
--   "where"                         -> "x y z yaw pitch world_id" : où est l'hôte
--   "tp x y z yaw pitch world_id"  -> téléporte l'hôte, si la position est dans le monde où il se trouve

SD.register( {
	name = "/where",
	guest = "self",
	quiet = true,
	chat = false,
	remote = function( game, args, player )
		local character = player:getCharacter()
		if not character then
			return "#ff5555No character"
		end
		local p = character.worldPosition
		local yaw, pitch = SD.angles( character.direction )
		return string.format( "%.3f %.3f %.3f %.4f %.4f %d", p.x, p.y, p.z, yaw, pitch, character:getWorld().id )
	end
} )

SD.register( {
	name = "/tp",
	guest = "self",
	chat = false,
	remote = function( game, args, player )
		local n = {}
		for i = 1, 6 do
			n[i] = tonumber( args[i] )
			if not n[i] then
				return "#ff5555Usage: tp x y z yaw pitch world_id"
			end
		end
		local character = player:getCharacter()
		if not character then
			return "#ff5555No character"
		end
		local world = character:getWorld()
		-- On ne téléporte que dans le monde actuel (le monde principal, une mine, un entrepôt...)
		if world.id ~= n[6] then
			return string.format( "#ff5555This position is in another world (%d), you are in world %d", n[6], world.id )
		end
		SD.teleport( player, world, sm.vec3.new( n[1], n[2], n[3] ), n[4], n[5] )
		return "Teleported"
	end
} )
