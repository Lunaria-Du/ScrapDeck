-- SPDX-License-Identifier: GPL-3.0-or-later
-- Toggle destructibility

-- Rend toute la création visée indestructible, ou de nouveau destructible. C'est enregistré dans la partie.
SD.simple( {
	name = "/indestructible",
	guest = "all",
	help = "Toggle destructibility of the creation you aim at",
	async = true,
	run = function( game, args, player, reply )
		SD.aim( game, player, 50, function( aim )
			local shape = aim.shape
			if not shape or not sm.exists( shape ) then
				return reply( "#ff5555Aim at a creation (50 m max)" )
			end
			local ok = SD.inWorld( shape.body:getWorld(), function()
				local bodies = SD.creationBodies( shape.body )   -- (les articulations ne sont pas concernées)
				local makeIndestructible = shape.body.destructable
				for _, body in ipairs( bodies ) do
					body:setDestructable( not makeIndestructible )
				end
				reply( string.format( "Creation is now %s (%d bod%s)", makeIndestructible and "indestructible" or "destructible",
					#bodies, #bodies > 1 and "ies" or "y" ) )
			end )
			if not ok then
				reply( "#ff5555World scripts not ready" )
			end
		end )
	end
} )
