-- SPDX-License-Identifier: GPL-3.0-or-later
-- Unlimited render distance
-- Le jeu dessine le monde jusqu'à 672-2048 m selon le réglage graphique ; allumé, jusqu'au bord du monde.
-- Tout est fait par la DLL (groupe "renderdist", voir scrapdeck.cpp) : quelques valeurs du moteur de rendu sont
-- changées en mémoire, comme dans le Toolkit d'origine. Ça ne change que l'écran de l'hôte.
-- Peut demander beaucoup plus à la carte graphique : à éteindre si le jeu rame.

local function state()
	return SD_NATIVE_PATCH and SD_NATIVE_PATCH( "renderdist" ) or "unsupported"
end

SD.toggle( {
	name = "/renderdist",
	guest = "free",
	label = "Unlimited render distance",
	help = "Toggle drawing the world up to its border (your screen only)",
	get = function()
		return state() == "on"
	end,
	set = function( game, on )
		if SD_NATIVE_PATCH then
			SD_NATIVE_PATCH( "renderdist", on )
		end
	end,
	text = function( on )
		if not SD_NATIVE_PATCH then
			return "#ff5555Unlimited render distance needs connector 0.14 or newer"
		end
		if state() == "unsupported" then
			return "#ff5555Unlimited render distance is not supported by this game version (see ScrapDeck.log)"
		end
		return on and "Unlimited render distance on" or "Unlimited render distance off"
	end
} )
