-- SPDX-License-Identifier: GPL-3.0-or-later
-- Quick heal

SD.simple( {
	name = "/heal",
	guest = "self",
	help = "Restore 25 HP",
	run = function( game, args, player )
		-- Même chemin que quand on mange : le jeu ajoute les PV et met l'affichage à jour
		sm.event.sendToPlayer( player, "sv_e_eat", { hpGain = 25 } )
		return "Healed 25 HP"
	end
} )
