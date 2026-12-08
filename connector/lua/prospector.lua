-- SPDX-License-Identifier: GPL-3.0-or-later
-- Easy Prospector (hôte : réglage de la partie, pour tous les Prospectors du monde)
-- Le Prospector du jeu (Survival/Scripts/game/interactables/Prospector.lua) lave un Residue Ore en 40 à 60 s
-- (1600 à 2400 ticks, tirés au hasard) et boit 1 eau toutes les 2,4 s (96 ticks) tant qu'il a du minerai :
-- environ 20 eaux pour un minerai seul. Allumé :
--  - chaque minerai est lavé en 15 s (600 ticks) au plus (20 s avant le 24/11) ;
--  - 1 eau dure 4 s au lieu de 2,4 s, soit 4 eaux pour un minerai seul (moins s'il y en a plusieurs).
-- Comment : on enveloppe Prospector.server_onFixedUpdate (méthode de la classe, vue par tous les Prospectors).
-- Juste après chaque tick du jeu, on raccourcit les lavages en cours et on allonge l'eau qui vient d'être bue.
-- Limite : quand personne n'est près du Prospector, le jeu le fait tourner autrement (sans script) : là,
-- il garde sa vitesse normale.

local WASH_TICKS = 15 * 40      -- 15 s par minerai
local EXTRA_WATER_TICKS = 64    -- 96 + 64 = 160 ticks (4 s) par eau

local on = false
local wrappedFor = nil

local function speedUp( self )
	local saved = self.sv and self.sv.saved
	if not saved or type( saved.productionSlotsData ) ~= "table" then
		return
	end
	local changed = false
	for _, slot in pairs( saved.productionSlotsData ) do
		if type( slot ) == "table" and type( slot.ticksLeft ) == "number" and slot.ticksLeft > 0
			and ( slot.ticksLeft > WASH_TICKS or ( slot.originalTicks or 0 ) > WASH_TICKS ) then
			slot.ticksLeft = math.min( slot.ticksLeft, WASH_TICKS )
			slot.originalTicks = WASH_TICKS   -- pour la barre de progression des joueurs
			changed = true
		end
	end
	if changed and type( self.sv_saveAndSync ) == "function" then
		self:sv_saveAndSync()
	end
end

local function wrap()
	if type( Prospector ) ~= "table" or type( Prospector.server_onFixedUpdate ) ~= "function" then
		return false
	end
	if wrappedFor == Prospector then
		return true
	end
	local original = Prospector.server_onFixedUpdate
	Prospector.server_onFixedUpdate = function( self, ... )
		local before = self.sv and self.sv.saved and self.sv.saved.waterTicks
		local result = original( self, ... )
		if on then
			local ok, err = pcall( function()
				local saved = self.sv.saved
				-- Une eau vient d'être bue (le compteur est remonté) : elle dure plus longtemps
				if type( before ) == "number" and type( saved.waterTicks ) == "number" and saved.waterTicks > before then
					saved.waterTicks = saved.waterTicks + EXTRA_WATER_TICKS
				end
				speedUp( self )
			end )
			if not ok then
				SD.log( "prospector: " .. tostring( err ) )
			end
		end
		return result
	end
	wrappedFor = Prospector
	SD.log( "prospector: wrapped" )
	return true
end

-- La classe n'existe qu'une fois un Prospector chargé : on réessaie de temps en temps
local ticks = 0
SD.everyTick( function()
	ticks = ticks + 1
	if on and ticks % 40 == 0 then
		wrap()
	end
end )

SD.toggle( {
	name = "/prospector",
	label = "Easy Prospector",
	help = "Toggle faster Prospectors: 15 s per ore, much less water",
	get = function()
		return on
	end,
	set = function( game, value )
		on = value
		if on then
			wrap()
		end
	end
} )
