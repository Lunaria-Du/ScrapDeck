-- SPDX-License-Identifier: GPL-3.0-or-later
-- Invulnerable

-- Utilise le "god mode" du jeu. Attention : il vaut pour tous les joueurs de la partie.
SD.toggle( {
	name = "/invulnerable",
	label = "Invulnerable",
	help = "Toggle invulnerability (all players)",
	get = function()
		return g_godMode == true
	end,
	set = function( game, on )
		g_godMode = on
	end
} )
