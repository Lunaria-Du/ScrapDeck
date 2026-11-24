-- SPDX-License-Identifier: GPL-3.0-or-later
-- Mark position / Recall

-- La position est gardée tant que la partie est ouverte, même après un Recall. Une par joueur.
local markedBy = {}

SD.simple( {
	name = "/mark",
	guest = "self",
	help = "Save your current position",
	run = function( game, args, player )
		local character = player:getCharacter()
		if not character then
			return "#ff5555No character"
		end
		local position = character.worldPosition
		markedBy[player.id] = { world = character:getWorld(), position = position, direction = character.direction }
		return string.format( "Position marked (%.0f, %.0f, %.0f)", position.x, position.y, position.z )
	end
} )

SD.simple( {
	name = "/recall",
	guest = "self",
	help = "Teleport back to the marked position",
	run = function( game, args, player )
		local marked = markedBy[player.id]
		if not marked then
			return "#ff5555No marked position"
		end
		if not sm.exists( marked.world ) then
			return "#ff5555The marked position is in a world that is not loaded"
		end
		local yaw, pitch = SD.angles( marked.direction )
		SD.teleport( player, marked.world, marked.position, yaw, pitch )
		return "Teleported to the marked position"
	end
} )
