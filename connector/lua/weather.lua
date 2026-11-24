-- SPDX-License-Identifier: GPL-3.0-or-later
-- Météo (hôte) : "weather rain|thunder|clear|cloudy|drizzle"
-- Le jeu a un gestionnaire de météo (WeatherManager.lua, commun à la Survie et au Créatif) ; le Créatif a une
-- commande /weather qui appelle WeatherManager.Sv_StartCondition avec le nom interne de la météo. On fait pareil
-- (mêmes noms que la commande du jeu). La météo demandée dure quelques « tours » de météo, puis le jeu reprend
-- ses prévisions au hasard. Sans gestionnaire de météo dans ce monde (Défis…), on le dit.

local CONDITIONS = {
	rain = "Rain",
	thunder = "ThunderRain",
	clear = "Clear",
	cloudy = "Clouds01",
	drizzle = "Drizzle",
}
local ORDER = { "rain", "thunder", "clear", "cloudy", "drizzle" }

SD.simple( {
	name = "/weather",
	help = "Change the weather: /weather rain (rain, thunder, clear, cloudy, drizzle)",
	params = { { "string", "condition", true } },
	run = function( game, args )
		if type( WeatherManager ) ~= "table" or type( WeatherManager.Sv_StartCondition ) ~= "function" or not W_weatherManagerServer then
			return "#ff5555This world has no weather"
		end
		local wanted = string.lower( tostring( args[1] or "clear" ) )
		local condition = CONDITIONS[wanted]
		if not condition then
			return "#ff5555Unknown weather: " .. wanted .. " (" .. table.concat( ORDER, ", " ) .. ")"
		end
		local ok, err = pcall( WeatherManager.Sv_StartCondition, condition )
		if not ok then
			SD.log( "weather: " .. tostring( err ) )
			return "#ff5555The game refused to change the weather (see ScrapDeck.log)"
		end
		return "Weather: " .. wanted
	end
} )
