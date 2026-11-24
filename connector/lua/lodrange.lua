-- SPDX-License-Identifier: GPL-3.0-or-later
-- Unlimited LOD range
-- LOD = niveaux de détail : de loin, le jeu simplifie ou cache les objets. Allumé, il les garde.
-- Tout est fait par la DLL (groupe "lodrange", voir scrapdeck.cpp) : quelques valeurs du moteur de rendu sont
-- changées en mémoire, comme dans le Toolkit d'origine. Ça ne change que l'écran de l'hôte.
-- Peut demander beaucoup plus à la carte graphique : à éteindre si le jeu rame.

local function state()
	return SD_NATIVE_PATCH and SD_NATIVE_PATCH( "lodrange" ) or "unsupported"
end

SD.toggle( {
	name = "/lodrange",
	guest = "free",
	label = "Unlimited LOD range",
	help = "Toggle keeping distant objects visible (your screen only)",
	get = function()
		return state() == "on"
	end,
	set = function( game, on )
		if SD_NATIVE_PATCH then
			SD_NATIVE_PATCH( "lodrange", on )
		end
	end,
	text = function( on )
		if not SD_NATIVE_PATCH then
			return "#ff5555Unlimited LOD range needs connector 0.14 or newer"
		end
		if state() == "unsupported" then
			return "#ff5555Unlimited LOD range is not supported by this game version (see ScrapDeck.log)"
		end
		return on and "Unlimited LOD range on" or "Unlimited LOD range off"
	end
} )
