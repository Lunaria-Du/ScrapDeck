-- SPDX-License-Identifier: GPL-3.0-or-later
-- Restore breath
-- Rend son souffle au personnage de l'hôte quand il est sous l'eau (même chemin que la palourde du jeu).

SD.simple( {
	name = "/breath",
	guest = "self",
	help = "Restore your breath while diving",
	run = function( game, args, player )
		if type( SurvivalPlayer ) ~= "table" or type( SurvivalPlayer.sv_e_restoreBreath ) ~= "function" then
			return "#ff5555Restore breath only exists in Survival"
		end
		sm.event.sendToPlayer( player, "sv_e_restoreBreath" )
		return "Breath restored"
	end
} )
