-- SPDX-License-Identifier: GPL-3.0-or-later
-- No clip (lot 3, fonction « mémoire »)
-- Le personnage de l'hôte vole librement et traverse murs et terrain.
-- Tout le travail est fait par la DLL (voir « No clip » dans scrapdeck.cpp) : elle retire les collisions
-- du personnage et le déplace elle-même d'après les touches (avancer / reculer / gauche / droite,
-- Espace = monter, Ctrl = descendre, Maj = vite). Ici, on lui donne seulement, à chaque tick, la
-- position et la direction du regard de l'hôte. Si on arrête de lui parler, elle remet tout en place.
-- Vitesses réglables : /noclip on 8 32  (normale, rapide, en mètres par seconde)

local active = false
local speed, fastSpeed = 8, 32
local loaded = false

-- Vitesses retenues d'un lancement du jeu à l'autre (par la DLL, fichier ScrapDeck.settings)
local function loadSpeeds()
	if loaded or not SD_NATIVE_SETTING then
		return
	end
	loaded = true
	local text = SD_NATIVE_SETTING( "noclip_speeds" )
	local a, b = string.match( tostring( text or "" ), "^([%d%.]+) ([%d%.]+)$" )
	if tonumber( a ) and tonumber( b ) and tonumber( a ) > 0 and tonumber( b ) > 0 then
		speed, fastSpeed = tonumber( a ), tonumber( b )
	end
end
local searchingSince = nil
local lastState = "off"

-- Dans la mine (terrain creusable plein de roche), le moteur renvoie en arrière un personnage enfoncé
-- dans la roche : pendant le No clip, la DLL coupe ce retour en arrière (groupe « voxelrescue »).
-- À l'arrêt, il revient : arrêter le No clip dans la roche ramène donc au dernier endroit libre.
local function rescue( on )
	if SD_NATIVE_PATCH then
		local state = SD_NATIVE_PATCH( "voxelrescue", on )
		if on and state ~= "on" then
			SD.log( "noclip: could not turn off the push-back out of rock (" .. tostring( state ) .. ")" )
		end
	end
end

local function stop( why )
	active = false
	searchingSince = nil
	if SD_NATIVE_NOCLIP then
		SD_NATIVE_NOCLIP( false )
	end
	rescue( false )
	if why then
		SD.log( "noclip: " .. why )
	end
end

-- Chez l'hôte, au tick du serveur (comme validé en jeu) ; chez un invité (pas de serveur chez lui),
-- au tick de son jeu, avec son propre personnage.
local function step( character )
	if not active then
		return
	end
	if not character then
		return   -- pas de personnage pour l'instant (changement de monde...) : la DLL se met en attente toute seule
	end
	if character:isDowned() then
		stop( "your character is down" )
		return
	end
	local p = character:getWorldPosition()
	local d = character:getDirection()
	local state = SD_NATIVE_NOCLIP( true, p.x, p.y, p.z, d.x, d.y, d.z, speed, fastSpeed )
	if state ~= lastState then
		SD.log( "noclip: " .. tostring( state ) )
		lastState = state
	end
	if state == "failed" then
		stop( "could not change your character's collisions" )
	elseif state == "unsupported" then
		stop( "not supported by this game version (see ScrapDeck.log)" )
	elseif state == "searching" then
		local now = SD.clock()
		searchingSince = searchingSince or now
		if now - searchingSince > 3 then
			stop( "could not find your character" )
		end
	else
		searchingSince = nil
	end
end

SD.everyTick( function()
	if active then
		step( SD.hostCharacter( sm.player.getHostPlayer() ) )
	end
end )

SD.everyClientTick( function()
	if active and SD.isGuest() then
		local player = sm.localPlayer.getPlayer()
		local character = player and player.character
		step( character and sm.exists( character ) and character or nil )
	end
end )

SD.toggle( {
	name = "/noclip",
	guest = "local",
	label = "No clip",
	help = "Fly through everything: /noclip [on|off] [speed] [fast speed]  (Space up, Ctrl down, Shift fast)",
	get = function()
		return active
	end,
	set = function( game, on, args )
		if not SD_NATIVE_NOCLIP then
			return
		end
		loadSpeeds()
		if on then
			local a, b = tonumber( args and args[2] ), tonumber( args and args[3] )
			if a and a > 0 then speed = a end
			if b and b > 0 then fastSpeed = b end
			if ( a or b ) and SD_NATIVE_SETTING then
				SD_NATIVE_SETTING( "noclip_speeds", speed .. " " .. fastSpeed )
			end
			active = true
			searchingSince = nil
			lastState = "off"
			rescue( true )
		else
			stop()
		end
	end,
	text = function( on )
		if not SD_NATIVE_NOCLIP then
			return "#ff5555No clip needs connector 0.8 or newer"
		end
		return on and ( "No clip on (speed " .. speed .. ", fast " .. fastSpeed .. ")" ) or "No clip off"
	end
} )
