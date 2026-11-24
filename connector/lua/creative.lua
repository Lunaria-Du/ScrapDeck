-- SPDX-License-Identifier: GPL-3.0-or-later
-- Creative inventory

-- Réglage du jeu "inventaire illimité" (le /unlimited du mode développeur) : inventaire créatif,
-- les objets posés ne sont plus retirés de l'inventaire.
SD.toggle( {
	name = "/creative",
	label = "Creative inventory",
	help = "Toggle the creative (unlimited) inventory",
	get = function()
		return not sm.game.getLimitedInventory()
	end,
	set = function( game, on )
		sm.game.setLimitedInventory( not on )
	end
} )
