-- SPDX-License-Identifier: GPL-3.0-or-later
-- No raids

-- Pas de nouveau raid en plantant (réglage g_disableRaids du jeu), et les cultures qui attendaient
-- la fin d'un raid deviennent récoltables.
local noRaids = false
local raidsWrapped = false

local function wrapRaids()
	if raidsWrapped or type( RaidManager ) ~= "table" or type( RaidManager.Sv_IsRaidOver ) ~= "function" then
		return
	end
	local original = RaidManager.Sv_IsRaidOver
	RaidManager.Sv_IsRaidOver = function( ... )
		if noRaids then
			return true
		end
		return original( ... )
	end
	raidsWrapped = true
end

SD.toggle( {
	name = "/noraids",
	label = "No raids",
	help = "Toggle raids when planting crops",
	get = function()
		return noRaids
	end,
	set = function( game, on )
		wrapRaids()
		noRaids = on
		g_disableRaids = on or nil
	end
} )
