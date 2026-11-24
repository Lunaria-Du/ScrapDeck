-- SPDX-License-Identifier: GPL-3.0-or-later
-- No lift limits
-- 1. Poser le Lift partout. L'outil Lift du jeu est un script (Data/Scripts/game/Lift.lua). En Survie,
--    le jeu utilise une copie, SurvivalLift (Survival/Scripts/game/tools/SurvivalLift.lua) : class()
--    recopie les méthodes, donc il faut envelopper chaque classe, pas seulement Lift.
--    À chaque image, client_interact décide si le Lift peut être posé : surface visée (cl_checkPlaceable),
--    place libre autour (sm.tool.checkLiftCollisionAtLevel), monde qui autorise le Lift (worldAllowsLift).
--    Allumé, la surface et le monde répondent toujours « oui ». Pour la place libre, le vrai contrôle
--    du jeu passe d'abord : le Lift se pose au 1er niveau où la création ne traverse rien, comme
--    d'habitude. Seulement si aucun niveau n'est libre, on le pose au plus haut (au lieu de refuser).
--    Le Lift seul (sans création) se pose partout. Le moteur ne revérifie pas au moment de poser.
-- 2. Monter et descendre : la DLL (groupe "liftlimits", voir scrapdeck.cpp) passe la hauteur maximale
--    de 20 à 250 crans (62,5 m) et laisse bouger le Lift même si la création traverse quelque chose.
-- Le contrôle de pose ne vaut que pour l'hôte ; la hauteur vaut pour tous les Lifts de la partie.

local active = false
local wrapped = {}
local loggedSwap = false

-- Remplaçant de sm.tool.checkLiftCollisionAtLevel pendant le calcul de l'outil
local realCheck = nil
local function smartCheck( bodies, position, rotation, level, ... )
	local ok, free = pcall( realCheck, bodies, position, rotation, level, ... )
	if ok and free then
		return true
	end
	if type( bodies ) ~= "table" or #bodies == 0 then
		return true   -- le Lift seul : partout
	end
	local okMax, maxLevel = pcall( sm.tool.getLiftMaxLevel )
	return level >= ( ( okMax and maxLevel or 20 ) - 1 )   -- rien de libre : au plus haut
end

local function wrapClass( name, class )
	if type( class ) ~= "table" or wrapped[class] then
		return
	end
	if type( class.client_interact ) ~= "function" or type( class.cl_checkPlaceable ) ~= "function" then
		return
	end
	local interact, placeable = class.client_interact, class.cl_checkPlaceable

	class.cl_checkPlaceable = function( self, raycastResult )
		if active and raycastResult and raycastResult.valid then
			return raycastResult.type ~= "lift" and raycastResult.type ~= "character"
		end
		return placeable( self, raycastResult )
	end

	class.client_interact = function( self, ... )
		if not active then
			if self.sdForced then
				self.sdForced = nil
				self.needsWorldUpdate = true   -- le jeu relit si ce monde autorise le Lift
			end
			return interact( self, ... )
		end
		self.sdForced = true
		self.needsWorldUpdate = false
		self.worldAllowsLift = true
		-- Le temps du calcul, le contrôle de place libre du jeu est remplacé par « toujours libre »
		local check = sm.tool.checkLiftCollisionAtLevel
		realCheck = check
		local swapped = pcall( function() sm.tool.checkLiftCollisionAtLevel = smartCheck end )
		swapped = swapped and sm.tool.checkLiftCollisionAtLevel == smartCheck
		if not loggedSwap then
			loggedSwap = true
			SD.log( "liftlimits: " .. name .. " in use, collision check replaced: " .. tostring( swapped ) )
		end
		local results = { pcall( interact, self, ... ) }
		if swapped then
			pcall( function() sm.tool.checkLiftCollisionAtLevel = check end )
		end
		if not results[1] then
			error( results[2], 0 )
		end
		return unpack( results, 2 )
	end
	wrapped[class] = true
	SD.log( "liftlimits: " .. name .. " wrapped" )
end

local function wrapAll()
	-- (pairs et pas ipairs : une classe absente vaut nil et couperait la liste)
	for name, class in pairs( { Lift = Lift, SurvivalLift = SurvivalLift } ) do
		wrapClass( name, class )
	end
end

-- Les classes du Lift peuvent apparaître plus tard (1re fois qu'on sort l'outil) : on réessaie
-- (au tick du jeu du joueur, pour marcher aussi chez un invité, qui n'a pas de serveur chez lui)
local ticks = 0
SD.everyClientTick( function()
	ticks = ticks + 1
	if active and ticks % 40 == 0 then
		wrapAll()
	end
end )

local heightOk = false

SD.toggle( {
	name = "/liftlimits",
	guest = "local",
	label = "No lift limits",
	help = "Toggle placing the Lift anywhere, and raising it up to 62.5 m even through objects",
	get = function()
		return active
	end,
	set = function( game, on )
		active = on
		loggedSwap = false
		if on then
			wrapAll()
		end
		heightOk = SD_NATIVE_PATCH ~= nil and SD_NATIVE_PATCH( "liftlimits", on ) == ( on and "on" or "off" )
	end,
	text = function( on )
		if on and not heightOk then
			return "No lift limits on (place anywhere only: height and movement limits unchanged, see ScrapDeck.log)"
		end
		return on and "No lift limits on" or "No lift limits off"
	end
} )
