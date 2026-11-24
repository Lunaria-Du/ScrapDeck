-- SPDX-License-Identifier: GPL-3.0-or-later
-- Full bright
-- À chaque image, le jeu règle la lumière et le brouillard (RenderSettingsManager.client_onUpdate).
-- Quand l'interrupteur est allumé, on repasse juste derrière lui : lumière blanche partout et brouillard
-- repoussé très loin (mêmes réglages que le Toolkit d'origine). Éteint, le jeu reprend ses réglages
-- tout seul à l'image suivante. Seulement à l'écran de l'hôte.

local active = false
local wrapped = false

local function applyLighting()
	local white = sm.color.new( 1, 1, 1, 1 )
	local ambient = sm.color.new( 1, 1, 1, 0.8 )
	local clear = sm.color.new( 0, 0, 0, 0 )
	sm.render.setCameraLight( 0.8, 4096, white, 0.8, 4096, white )
	sm.render.setHorizonLight( ambient, ambient, ambient, sm.vec3.new( 0, 0, -1 ), 0, 1, 1 )
	sm.render.setFog( 100000, 100001, 1, clear, clear, 0, 1, 1, 0, 1, clear, clear, 0 )
end

local function wrap()
	if wrapped then
		return true
	end
	if type( RenderSettingsManager ) ~= "table" or type( RenderSettingsManager.client_onUpdate ) ~= "function" then
		return false
	end
	local original = RenderSettingsManager.client_onUpdate
	RenderSettingsManager.client_onUpdate = function( self, dt )
		original( self, dt )
		if active then
			local ok, err = pcall( applyLighting )
			if not ok then
				active = false   -- ne jamais casser la mise à jour du jeu
				SD.log( "fullbright: " .. tostring( err ) )
			end
		end
	end
	wrapped = true
	return true
end

SD.toggle( {
	name = "/fullbright",
	guest = "free",
	label = "Full bright",
	help = "Toggle full lighting without fog (your screen only)",
	get = function()
		return active
	end,
	set = function( game, on )
		active = on and wrap()
	end,
	text = function( on )
		if on and not active then
			return "#ff5555Full bright is not available in this game mode"
		end
		return on and "Full bright on" or "Full bright off"
	end
} )
