-- SPDX-License-Identifier: GPL-3.0-or-later
-- Copy target object
local shapeTitle = SD.shapeTitle

-- Met dans l'inventaire de l'hôte l'objet visé (pièce ou bloc), l'original reste en place.
SD.simple( {
	name = "/copy",
	guest = "self",
	help = "Copy the part or block you aim at into your inventory, e.g. /copy 10",
	params = { { "int", "quantity", true } },
	async = true,
	run = function( game, args, player, reply )
		local quantity = math.max( 1, math.min( 10000, math.floor( tonumber( args[1] ) or 1 ) ) )
		SD.aim( game, player, 50, function( aim )
			if aim.harvestable then
				return reply( "#ff5555Trees, rocks and plants cannot be copied yet (only parts and blocks)" )
			end
			local shape = aim.shape
			if not shape or not sm.exists( shape ) then
				return reply( "#ff5555Aim at a part or a block (50 m max)" )
			end
			local uuid = shape.uuid
			local give = SD.commands["/give"]
			reply( give.server( game, { uuid = tostring( uuid ), quantity = quantity, title = shapeTitle( uuid ) }, player ) )
		end )
	end
} )
