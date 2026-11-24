-- SPDX-License-Identifier: GPL-3.0-or-later
-- Infinite fuel

-- Réglages du jeu lui-même : les munitions et le carburant ne sont plus consommés.
-- (Comme l'original : rien ne change pour ce qui est alimenté par un conteneur.)
SD.toggle( {
	name = "/inffuel",
	label = "Infinite fuel",
	help = "Toggle fuel consumption",
	get = function()
		return not sm.game.getEnableFuelConsumption()
	end,
	set = function( game, on )
		sm.game.setEnableFuelConsumption( not on )
	end
} )
