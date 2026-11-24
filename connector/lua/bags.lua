-- SPDX-License-Identifier: GPL-3.0-or-later
-- Retrieve death bag
local hostCharacter = SD.hostCharacter

-- Un sac de mort est une pièce "kobag" avec le script LostItems, qui garde son propriétaire.
-- On ajoute à LostItems une méthode qui recrée le sac devant l'hôte (même contenu) puis détruit l'ancien.
-- Seuls les sacs du joueur demandé bougent, et seulement ceux du monde visé et assez proches pour être chargés.
local function installBagMover()
	if type( LostItems ) ~= "table" or LostItems.sv_sd_retrieve then
		return
	end
	function LostItems.sv_sd_retrieve( self, params )
		local owner = self.sv and self.sv.saved and self.sv.saved.owner
		if not owner or owner.id ~= params.player.id then
			return
		end
		local old = self.shape.interactable:getContainer( 0 )
		if not old then
			return
		end
		local index = SD.bagsMoved
		local shape = sm.shape.createPart( self.shape.uuid, params.position + sm.vec3.new( 0, 0, index * 0.7 ), sm.quat.identity(), true, true )
		shape.interactable:setParams( { owner = owner } )
		local new = shape.interactable:addContainer( 0, old:getSize() )
		if not sm.container.beginTransaction() then
			shape:destroyShape()
			return
		end
		for slot = 0, old:getSize() - 1 do
			local item = old:getItem( slot )
			if item and not item.uuid:isNil() then
				sm.container.spendFromSlot( old, slot, item.uuid, item.quantity, true )
				sm.container.collectToSlot( new, slot, item.uuid, item.quantity, true )
			end
		end
		if not sm.container.endTransaction() then
			shape:destroyShape()
			return
		end
		SD.bagsMoved = SD.bagsMoved + 1
		self.shape:destroyShape()
	end
end

-- Ramène les sacs de mort de "owner" devant le personnage "destination" (le sien ou celui d'un autre joueur).
-- Les sacs doivent être dans le monde où se trouve "destination". reply( texte ) à la fin.
function SD.bringBags( owner, destination, reply )
	local direction = destination.direction
	local flat = sm.vec3.new( direction.x, direction.y, 0 )
	if flat:length() < 0.01 then
		flat = sm.vec3.new( 0, 1, 0 )
	end
	local position = destination.worldPosition + flat:normalize() * 2 + sm.vec3.new( 0, 0, 0.5 )

	-- Sacs trop loin (non chargés) : le jeu les garde dans sa liste, on peut seulement les compter
	local far = 0
	local saved = g_respawnManager and g_respawnManager.sv and g_respawnManager.sv.savedBags
	local list = saved and saved.players and saved.players[tostring( owner.id )]
	for _, bag in ipairs( list or {} ) do
		if bag.world == destination:getWorld() then
			far = far + 1
		end
	end
	local farText = far > 0 and string.format( ", %d too far away (go closer and try again)", far ) or ""

	local started = SD.inWorld( destination:getWorld(), function()
		installBagMover()
		SD.bagsMoved = 0
		for _, body in ipairs( sm.body.getAllBodies() ) do
			for _, shape in ipairs( body:getShapes() ) do
				if shape.uuid == obj_survivalobject_kobag and shape.interactable then
					sm.event.sendToInteractable( shape.interactable, "sv_sd_retrieve",
						{ player = owner, position = position }, sm.event.types.instant )
				end
			end
		end
		if SD.bagsMoved == 0 then
			reply( ( far > 0 and "#ff5555No death bag close enough" or "#ff5555No death bag found" ) .. farText )
		else
			reply( string.format( "Brought %d death bag%s", SD.bagsMoved, SD.bagsMoved > 1 and "s" or "" ) .. farText )
		end
	end )
	if not started then
		reply( "#ff5555World scripts not ready" )
	end
end

SD.simple( {
	name = "/bags",
	guest = "self",
	help = "Bring your death bags in front of you",
	async = true,
	run = function( game, args, player, reply )
		local character = hostCharacter( player )
		if not character then
			return reply( "#ff5555No character" )
		end
		if character:isDowned() then
			return reply( "#ff5555Not available while downed" )
		end
		SD.bringBags( player, character, reply )
	end
} )
