-- SPDX-License-Identifier: GPL-3.0-or-later
-- Ore Collector ingots (hôte : réglage de la partie)
-- L'Ore Collector du jeu (classe GravelCollector, Survival/Scripts/game/interactables/GravelCollector.lua)
-- n'aspire que les minerais (liste GravelCollector.AcceptedItems = g_gravelCollectorHarvests). Allumé, il
-- aspire aussi les 5 lingots (Goopite, Aurumite, Crimsonite, Thornite, Disconite : obj_castedpart_t1 à t5),
-- pour les transporter facilement.
-- On donne à la classe une NOUVELLE liste : la liste du jeu sert aussi au broyeur (Ore Crusher), qui ne
-- doit pas recevoir de lingots.
-- Limite : l'aspiration est faite par le serveur (l'hôte), elle marche pour tout le monde. Mettre un lingot
-- dedans à la main (en le portant) passe par le jeu de chaque joueur : ça ne marche pas.

local INGOTS = {
	"127f5ce0-09d1-4e3a-b1ac-a89f6340ddc8",   -- Goopite Ingot
	"88800e74-19b2-4014-90f9-982c2667d932",   -- Aurumite Ingot
	"004da34b-7a9e-4962-b0c3-e48b514fb603",   -- Crimsonite Ingot
	"9f9cd82f-8a5a-406b-b26d-d1adc289c8b4",   -- Thornite Ingot
	"cb3dc4fc-603b-4919-9a71-7ce7cb1593bb",   -- Disconite Ingot
}

local on = false
local originalList = nil   -- la liste du jeu, remise à l'arrêt

local function apply()
	if type( GravelCollector ) ~= "table" then
		return false
	end
	if on then
		if originalList == nil then
			originalList = GravelCollector.AcceptedItems
		end
		local list = {}
		for _, uuid in ipairs( originalList or {} ) do
			list[#list + 1] = uuid
		end
		for _, text in ipairs( INGOTS ) do
			list[#list + 1] = sm.uuid.new( text )
		end
		GravelCollector.AcceptedItems = list
	elseif originalList ~= nil then
		GravelCollector.AcceptedItems = originalList
		originalList = nil
	end
	return true
end

-- La classe n'existe qu'une fois un Ore Collector chargé : on réessaie de temps en temps
local ticks = 0
SD.everyTick( function()
	ticks = ticks + 1
	if on and originalList == nil and ticks % 40 == 0 then
		apply()
	end
end )

SD.toggle( {
	name = "/orecollector",
	label = "Ore Collector ingots",
	help = "Toggle Ore Collectors picking up ingots too",
	get = function()
		return on
	end,
	set = function( game, value )
		on = value
		apply()
	end
} )
