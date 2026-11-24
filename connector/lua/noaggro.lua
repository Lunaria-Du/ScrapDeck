-- SPDX-License-Identifier: GPL-3.0-or-later
-- No aggro

SD.toggle( {
	name = "/noaggro",
	label = "No aggro",
	help = "Toggle bots targeting players",
	get = function()
		return not sm.game.getEnableAggro()
	end,
	set = function( game, on )
		sm.game.setEnableAggro( not on )
	end
} )
