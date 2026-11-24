-- SPDX-License-Identifier: GPL-3.0-or-later
-- Infinite ammo

-- Réglages du jeu lui-même : les munitions et le carburant ne sont plus consommés.
-- (Comme l'original : rien ne change pour ce qui est alimenté par un conteneur.)
SD.toggle( {
	name = "/infammo",
	label = "Infinite ammo",
	help = "Toggle ammo consumption",
	get = function()
		return not sm.game.getEnableAmmoConsumption()
	end,
	set = function( game, on )
		sm.game.setEnableAmmoConsumption( not on )
	end
} )
