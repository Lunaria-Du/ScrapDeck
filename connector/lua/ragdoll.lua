-- SPDX-License-Identifier: GPL-3.0-or-later
-- /ragdoll : interrupteur. Le personnage du joueur tombe et reste au sol jusqu'à ce qu'on le désactive.
-- Un interrupteur par joueur (l'hôte, ou un invité qui a ScrapDeck).
-- Marche dans le chat et depuis l'application ScrapDeck (ordre "ragdoll", "ragdoll on", "ragdoll off").
--
-- Qui relève le personnage ? BasePlayer.sv_updateTumbling (Data/Scripts/game/BasePlayer.lua), à chaque
-- tick : il le relève quand il ne bouge plus depuis un moment, ou quand il est au sol depuis trop longtemps.
-- Tant que l'interrupteur d'un joueur est allumé, on remplace cette fonction pour lui : son personnage
-- reste au sol et les minuteries du jeu restent à zéro. Pour les autres joueurs, rien ne change.

local active = {}     -- id du joueur -> le joueur (interrupteur allumé)
local installed = false

local function characterOf( player )
	local character = player and player:getCharacter()
	if character and sm.exists( character ) then
		return character
	end
	return nil
end

local function resetTimers( sv )
	for _, name in ipairs( { "maxTumbleTimer", "tumbleReset", "tumbleSuspendedReset" } ) do
		local timer = sv and sv[name]
		if type( timer ) == "table" and type( timer.reset ) == "function" then
			timer:reset()
		end
	end
end

-- Remplace sv_updateTumbling dans les classes de joueur qui existent (Survie, et Créatif au cas où)
local function install()
	if installed then
		return true
	end
	-- (pas de ipairs ici : une classe absente vaut nil et couperait la liste)
	for _, class in pairs( { survival = SurvivalPlayer, creative = CreativePlayer } ) do
		if type( class.sv_updateTumbling ) == "function" then
			local original = class.sv_updateTumbling
			class.sv_updateTumbling = function( self, ... )
				local character = self.player and self.player:getCharacter()
				if self.player and active[self.player.id] and character and not character:isDowned() then
					if not character:isTumbling() then
						character:setTumbling( true )
					end
					resetTimers( self.sv )
					return
				end
				return original( self, ... )
			end
			installed = true
		end
	end
	if not installed then
		SD.log( "ragdoll: no player class with sv_updateTumbling found" )
	end
	return installed
end

-- Si le personnage tombe K.O. pendant le ragdoll, on éteint l'interrupteur et le jeu reprend la main
SD.everyTick( function()
	for id, player in pairs( active ) do
		local character = sm.exists( player ) and characterOf( player ) or nil
		if not sm.exists( player ) or ( character and character:isDowned() ) then
			active[id] = nil
		end
	end
end )

SD.toggle( {
	name = "/ragdoll",
	guest = "self",
	label = "Ragdoll",
	help = "Toggle ragdoll on your character",
	get = function( player )
		return player ~= nil and active[player.id] ~= nil
	end,
	set = function( game, on, args, player )
		local character = characterOf( player )
		if on and ( not character or character:isDowned() or not install() ) then
			return
		end
		active[player.id] = on and player or nil
		if character then
			character:setTumbling( on )
		end
	end
} )
