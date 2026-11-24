-- SPDX-License-Identifier: GPL-3.0-or-later
-- Heure du jour et temps figé (hôte). Survie (SurvivalGame) et Créatif (CreativeGame et ses variantes) ont le
-- même cycle jour / nuit, avec les mêmes fonctions ; pas les Défis.
--   "timeofday [noon|dawn|morning|evening|night|midnight|0..1]"   (0,5 = midi, comme le /timeofday du jeu)
--   "freezetime [on|off]"
-- Le jeu a déjà tout : sv_setTimeOfDay (règle l'heure et l'envoie aux joueurs) et sv_setTimeProgress (le temps
-- avance ou non, enregistré avec la partie). En Survie, chacun affiche un petit message du jeu à tous les
-- joueurs (« Time of day set to… »), on le laisse.

local TIMES = { dawn = 0.21, morning = 0.3, noon = 0.5, evening = 0.75, night = 0.875, midnight = 0 }
local frozen = false

local function available( game )
	return type( game.sv ) == "table" and type( game.sv.time ) == "table"
		and type( game.sv_setTimeOfDay ) == "function" and type( game.sv_setTimeProgress ) == "function"
end

SD.simple( {
	name = "/timeofday",
	help = "Set the time of day: /timeofday noon (dawn, morning, noon, evening, night, midnight, or 0 to 1)",
	params = { { "string", "time", true } },
	run = function( game, args )
		if not available( game ) then
			return "#ff5555This game mode has no day cycle"
		end
		local text = string.lower( tostring( args[1] or "noon" ) )
		local value = TIMES[text] or tonumber( text )
		if not value or value < 0 or value > 1 then
			return "#ff5555Unknown time: " .. text .. " (dawn, morning, noon, evening, night, midnight, or 0 to 1)"
		end
		game:sv_setTimeOfDay( value )
		return "Time of day set to " .. text
	end
} )

SD.toggle( {
	name = "/freezetime",
	label = "Freeze time",
	help = "Stop the day cycle: /freezetime on|off",
	get = function()
		return frozen
	end,
	set = function( game, on )
		if not available( game ) then
			return
		end
		frozen = on
		game:sv_setTimeProgress( not on )
	end,
	text = function( on )
		if on and not frozen then
			return "#ff5555This game mode has no day cycle"
		end
		return on and "Time frozen" or "Time runs again"
	end
} )
