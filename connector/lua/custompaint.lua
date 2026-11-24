-- SPDX-License-Identifier: GPL-3.0-or-later
-- Custom paint swatch
-- Remplace la dernière case de la palette du pistolet à peinture (en bas à droite) par une couleur au
-- choix. Le travail est fait par la DLL (SD_NATIVE_SWATCH, voir scrapdeck.cpp). Seulement pour l'hôte
-- (c'est sa palette) ; la couleur peinte, elle, est vue par tout le monde.
-- Si la case affiche encore l'ancienne couleur, ranger puis ressortir le pistolet.
-- Éteint, ou à la fermeture d'une partie (nouveau chargement des scripts), la case d'origine revient.

local color = nil   -- "rrggbb" quand c'est allumé

-- Nouvelle partie : l'interrupteur repart éteint, la palette doit l'être aussi
if SD_NATIVE_SWATCH then
	SD_NATIVE_SWATCH()
end

SD.toggle( {
	name = "/custompaint",
	guest = "local",
	label = "Custom paint swatch",
	help = "Put your own color in the last paint swatch: /custompaint on ff8800",
	get = function()
		return color ~= nil
	end,
	set = function( game, on, args )
		if not SD_NATIVE_SWATCH then
			return
		end
		if on then
			local hex = string.match( tostring( args and args[2] or "" ), "^#?(%x%x%x%x%x%x)$" ) or color or "ff8800"
			local r, g, b = tonumber( hex:sub( 1, 2 ), 16 ), tonumber( hex:sub( 3, 4 ), 16 ), tonumber( hex:sub( 5, 6 ), 16 )
			color = SD_NATIVE_SWATCH( r, g, b ) and string.lower( hex ) or nil
		else
			SD_NATIVE_SWATCH()
			color = nil
		end
	end,
	text = function( on )
		if not SD_NATIVE_SWATCH then
			return "#ff5555Custom paint swatch needs connector 0.13 or newer"
		end
		if on and not color then
			return "#ff5555Custom paint swatch is not supported by this game version (see ScrapDeck.log)"
		end
		return on and ( "Custom paint swatch (" .. color .. ") on" ) or "Custom paint swatch off"
	end
} )
