-- SPDX-License-Identifier: GPL-3.0-or-later
-- Disable Seeker Bot

-- Tant que c'est allumé, le gestionnaire du Seeker Bot (ScannerbotManager) est mis en pause
-- et le Seeker Bot présent est retiré.
local noSeeker = false
local seekerWrapped = false

local function wrapSeeker()
	if seekerWrapped then
		return true
	end
	if type( ScannerbotManager ) ~= "table" or type( ScannerbotManager.server_onFixedUpdate ) ~= "function" then
		return false
	end
	local original = ScannerbotManager.server_onFixedUpdate
	ScannerbotManager.server_onFixedUpdate = function( self, ... )
		if noSeeker then
			local unit = self.sv and self.sv.scannerbotUnit
			if unit and sm.exists( unit ) then
				unit:destroy()
			end
			if self.sv then
				self.sv.scannerbotUnit = nil
			end
			return
		end
		return original( self, ... )
	end
	seekerWrapped = true
	return true
end

SD.toggle( {
	name = "/noseeker",
	label = "Seeker Bot disabled",
	help = "Toggle the Seeker Bot",
	get = function()
		return noSeeker
	end,
	set = function( game, on )
		if on and not wrapSeeker() then
			error( "Seeker Bot manager not found" )
		end
		noSeeker = on
	end
} )
