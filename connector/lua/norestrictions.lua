-- SPDX-License-Identifier: GPL-3.0-or-later
-- No building restrictions
-- Réglage du jeu lui-même (celui de la commande /restrictions du mode Créatif) : on peut construire
-- et retirer des pièces là où le mode Survie l'interdit normalement. Le jeu le remet à chaque chargement
-- de partie ; ScrapDeck le rallume tout seul s'il était allumé.

SD.toggle( {
	name = "/norestrictions",
	label = "No building restrictions",
	help = "Toggle building restrictions",
	get = function()
		return not sm.game.getEnableRestrictions()
	end,
	set = function( game, on )
		sm.game.setEnableRestrictions( not on )
	end
} )
