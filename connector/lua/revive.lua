-- SPDX-License-Identifier: GPL-3.0-or-later
-- Revive

SD.simple( {
	name = "/revive",
	guest = "self",
	help = "Get up from a downed state",
	run = function( game, args, player )
		local character = player:getCharacter()
		if not character or not character:isDowned() then
			return "#ff5555You are not downed"
		end
		-- Comme une baguette de réanimation, mais sans en consommer
		sm.event.sendToPlayer( player, "sv_n_revive", { skipRevivalItem = true } )
		return "Revived"
	end
} )
