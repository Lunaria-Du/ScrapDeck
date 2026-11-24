-- SPDX-License-Identifier: GPL-3.0-or-later
-- Full detail
-- Les objets gardent leur modèle le plus détaillé même de loin.
-- Tout est fait par la DLL (groupe "fulldetail", voir scrapdeck.cpp) : quelques valeurs du moteur de rendu sont
-- changées en mémoire, comme dans le Toolkit d'origine. Ça ne change que l'écran de l'hôte.
-- Peut demander beaucoup plus à la carte graphique : à éteindre si le jeu rame.

local function state()
	return SD_NATIVE_PATCH and SD_NATIVE_PATCH( "fulldetail" ) or "unsupported"
end

SD.toggle( {
	name = "/fulldetail",
	guest = "free",
	label = "Full detail",
	help = "Toggle the most detailed models at any distance (your screen only)",
	get = function()
		return state() == "on"
	end,
	set = function( game, on )
		if SD_NATIVE_PATCH then
			SD_NATIVE_PATCH( "fulldetail", on )
		end
	end,
	text = function( on )
		if not SD_NATIVE_PATCH then
			return "#ff5555Full detail needs connector 0.14 or newer"
		end
		if state() == "unsupported" then
			return "#ff5555Full detail is not supported by this game version (see ScrapDeck.log)"
		end
		return on and "Full detail on" or "Full detail off"
	end
} )
