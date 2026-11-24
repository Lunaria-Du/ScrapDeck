-- SPDX-License-Identifier: GPL-3.0-or-later
-- Activate target object
local shapeTitle = SD.shapeTitle

-- Pour chaque type d'objet activable connu, une méthode "sv_sd_activate" est ajoutée à sa classe :
-- elle fait ce que ferait le joueur avec la bonne clé ou au bon moment.
local ACTIVATE = {
	{ name = "Keycard reader", get = function() return KeycardReader end, run = function( self )
		self:sv_e_forceUnlock()
	end },
	{ name = "Growlab keycard reader", get = function() return MinidungeonKeycardReader end, run = function( self )
		-- Comme le vrai lecteur : 1re fois il se déverrouille, ensuite il appelle l'ascenseur
		if self.sv.saved.unlocked then
			self:sv_n_callElevator()
			self.network:sendToClients( "cl_n_tryPlayUseAnimation" )
		else
			self.sv.saved.unlocked = true
			self.interactable:setPublicData( { unlocked = true } )
			pcall( QuestManager.Sv_SendEvent, QuestEvent.GrowlabUnlocked, { poiType = self.sv.poiType } )
			self:sv_setClientData()
			self.sv.saved.fullAnimation = false
			self.storage:save( self.sv.saved )
		end
	end },
	{ name = "Elevator button", get = function() return ElevatorButton end, run = function( self, params )
		self:sv_n_push( nil, params.player )
	end },
	{ name = "Elevator call button", get = function() return ElevatorCallButton end, run = function( self )
		self:sv_push( true )
	end },
	{ name = "Bridge button", get = function() return BridgeButton end, run = function( self )
		if self.sv_e_unlockButton then
			self:sv_e_unlockButton()
		end
		self.sv.saved.locked = false
		self:sv_n_activate()
	end },
	{ name = "Locked button", get = function() return LockedActivationButton end, run = function( self )
		self.sv.saved.locked = false
		self:sv_n_activate()
	end },
	{ name = "Underground elevator button", get = function() return UndergroundElevatorCallButton end, run = function( self )
		self.sv.saved.unlocked = true
		self:sv_n_onInteract()
	end },
	{ name = "Button", get = function() return BlendPoseButtonBase end, run = function( self, params )
		self:sv_n_push( nil, params.player )
	end },
}
local activateInstalled = {}

local function installActivate()
	for _, entry in ipairs( ACTIVATE ) do
		local class = entry.get()
		if type( class ) == "table" and not activateInstalled[class] then
			class.sv_sd_activate = function( self, params )
				SD.activated = entry.name
				entry.run( self, params )
			end
			activateInstalled[class] = true
		end
	end
end

SD.simple( {
	name = "/activate",
	guest = "all",
	help = "Activate the scripted object you aim at (keycard readers, elevator buttons...)",
	async = true,
	run = function( game, args, player, reply )
		SD.aim( game, player, 30, function( aim )
			local shape = aim.shape
			if not shape or not sm.exists( shape ) or not shape.interactable then
				return reply( "#ff5555Aim at a button, a keycard reader or an elevator panel (30 m max)" )
			end
			local ok = SD.inWorld( shape.body:getWorld(), function()
				installActivate()
				SD.activated = nil
				pcall( sm.event.sendToInteractable, shape.interactable, "sv_sd_activate", { player = player }, sm.event.types.instant )
				if SD.activated then
					reply( "Activated: " .. SD.activated )
				else
					reply( "#ff5555" .. shapeTitle( shape.uuid ) .. " cannot be activated" )
				end
			end )
			if not ok then
				reply( "#ff5555World scripts not ready" )
			end
		end )
	end
} )
