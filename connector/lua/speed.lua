-- SPDX-License-Identifier: GPL-3.0-or-later
-- Speed hack : marcher / courir plus vite, à la vitesse choisie (× 1.5, 2, 3, 5…).
--   "speed [on|off] [multiplicateur]"   (chat : /speed on 3)
-- Chacun le sien : lancé dans le jeu du joueur lui-même (un invité qui a ScrapDeck : niveau « Self only »).
-- La vitesse d'un personnage est un réglage du personnage, movementSpeedFraction (1 = normal), que le jeu
-- de chaque joueur règle pour son propre personnage. En Survie, le script du personnage
-- (MechanicCharacter.client_onUpdate) le remet à chaque image (eau, slime) : on l'enveloppe et on multiplie
-- son résultat. Ailleurs (Créatif), personne ne le remet : on l'écrit à chaque tick.
-- Validé en jeu le 15/11 (le moteur accepte plus de 1 ; à × 10 le personnage s'enfonce parfois dans le sol).

local on = false
local factor = 2
local factorLoaded = false
local wrappedFor = nil

local function myCharacter()
	local ok, player = pcall( sm.localPlayer.getPlayer )
	local character = ok and player and player.character
	if character and sm.exists( character ) then
		return character
	end
	return nil
end

local function wrap()
	if type( MechanicCharacter ) ~= "table" or type( MechanicCharacter.client_onUpdate ) ~= "function" then
		return false
	end
	if wrappedFor == MechanicCharacter then
		return true
	end
	local original = MechanicCharacter.client_onUpdate
	MechanicCharacter.client_onUpdate = function( self, ... )
		local result = original( self, ... )
		if on and self.character and self.character == myCharacter() then
			pcall( function()
				self.character.movementSpeedFraction = ( self.character.movementSpeedFraction or 1 ) * factor
			end )
		end
		return result
	end
	wrappedFor = MechanicCharacter
	SD.log( "speed: character script wrapped" )
	return true
end

local lastWritten = nil
SD.everyClientTick( function()
	if wrap() then
		return
	end
	-- Sans script de personnage qui remet la vitesse : on l'écrit nous-mêmes
	local character = myCharacter()
	if not character then
		return
	end
	if on then
		pcall( function() character.movementSpeedFraction = factor end )
		lastWritten = factor
	elseif lastWritten then
		pcall( function() character.movementSpeedFraction = 1 end )
		lastWritten = nil
	end
end )

SD.toggle( {
	name = "/speed",
	guest = "local",
	label = "Speed hack",
	help = "Move faster: /speed on 3 (speed multiplier, 1.5 to 10)",
	get = function()
		return on
	end,
	set = function( game, value, args )
		local wanted = tonumber( args and args[2] )
		if wanted then
			factor = math.max( 1.1, math.min( 10, wanted ) )
			if SD_NATIVE_SETTING then
				SD_NATIVE_SETTING( "speed_factor", tostring( factor ) )
			end
		elseif not factorLoaded and SD_NATIVE_SETTING then
			-- Sans choix : le dernier choisi (retenu d'un lancement à l'autre par la DLL)
			local saved = tonumber( SD_NATIVE_SETTING( "speed_factor" ) )
			if saved then
				factor = math.max( 1.1, math.min( 10, saved ) )
			end
		end
		factorLoaded = true
		on = value
	end,
	text = function( value )
		return value and ( "Speed hack on (x" .. factor .. ")" ) or "Speed hack off"
	end
} )
