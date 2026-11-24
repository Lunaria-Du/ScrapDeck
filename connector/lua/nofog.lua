-- SPDX-License-Identifier: GPL-3.0-or-later
-- No fog
-- À chaque image, le jeu calcule l'ambiance de l'endroit (heure, zone, intérieur...) puis l'envoie au
-- moteur (RenderSettingsManager.client_onUpdate, qui appelle sm.render.setFog et
-- sm.render.setVolumetricFog). Allumé, on remplace ces deux fonctions le temps de cet appel seulement :
-- le brouillard de distance est repoussé très loin, le brouillard au ras du sol et le brouillard
-- « volumétrique » sont mis à zéro. Le reste (lumière, couleurs) est gardé, contrairement à Full bright.
-- Éteint, le jeu reprend ses réglages à l'image suivante. Seulement à l'écran de l'hôte.

local active = false
local wrapped = false

local function fogArgs( start, finish, falloff, startColor, endColor, vOpacity, ... )
	return 100000, 100001, falloff, startColor, endColor, 0, ...
end

local function wrap()
	if wrapped then
		return true
	end
	if type( RenderSettingsManager ) ~= "table" or type( RenderSettingsManager.client_onUpdate ) ~= "function"
		or type( sm.render ) ~= "table" or type( sm.render.setFog ) ~= "function" then
		return false
	end
	local original = RenderSettingsManager.client_onUpdate
	RenderSettingsManager.client_onUpdate = function( self, dt )
		if not active then
			return original( self, dt )
		end
		local realFog = sm.render.setFog
		local realVolumetric = sm.render.setVolumetricFog
		sm.render.setFog = function( ... )
			return realFog( fogArgs( ... ) )
		end
		if type( realVolumetric ) == "function" then
			sm.render.setVolumetricFog = function( min, max, loopSpeed, scrollSpeed, scale, intensity )
				return realVolumetric( min, max, loopSpeed, scrollSpeed, scale, 0 )
			end
		end
		local ok, err = pcall( original, self, dt )
		-- toujours remettre les vraies fonctions, même si le jeu a planté
		sm.render.setFog = realFog
		sm.render.setVolumetricFog = realVolumetric
		if not ok then
			error( err, 0 )   -- erreur du jeu lui-même : on la laisse passer comme avant
		end
	end
	wrapped = true
	return true
end

SD.toggle( {
	name = "/nofog",
	guest = "free",
	label = "No fog",
	help = "Toggle removing the fog, keeping the normal lighting (your screen only)",
	get = function()
		return active
	end,
	set = function( game, on )
		active = on and wrap()
	end,
	text = function( on )
		if on and not active then
			return "#ff5555No fog is not available in this game mode"
		end
		return on and "No fog on" or "No fog off"
	end
} )
