-- SPDX-License-Identifier: GPL-3.0-or-later
-- Outils partagés par plusieurs fonctions (chargé juste après _core.lua, avant les fonctions).
-- Téléportation, personnage de l'hôte, nom d'une unité, viser un objet, nom d'une pièce.

-- Angles (yaw, pitch) d'une direction de regard, dans le format de createCharacter
function SD.angles( direction )
	local yaw = math.atan2( direction.y, direction.x ) - math.pi / 2
	local pitch = math.asin( math.max( -1, math.min( 1, direction.z ) ) )
	return yaw, pitch
end

-- Le jeu téléporte un joueur en lui recréant un personnage à l'endroit voulu
function SD.teleport( player, world, position, yaw, pitch )
	local character = sm.character.createCharacter( player, world, position, yaw, pitch )
	player:setCharacter( character )
end

function SD.hostCharacter( player )
	local character = player and player:getCharacter()
	if character and sm.exists( character ) then
		return character
	end
	return nil
end

-- Nom lisible d'une unité, d'après la liste des noms du /spawn du jeu
function SD.unitName( character )
	local typeId = tostring( character:getCharacterType() )
	for name, uuid in pairs( g_unitSpawnNames or {} ) do
		if tostring( uuid ) == typeId and #name > 2 then
			return name
		end
	end
	return "unit"
end

-- Le serveur demande au jeu du joueur ce qu'il vise (lui seul a sa caméra), puis continue avec la réponse.
-- callback( result ) avec result = { type, shape, character, harvestable, point } (ou type = nil si rien)
function SD.aim( game, player, range, callback )
	game.network:sendToClient( player, "cl_sd_aim", { token = SD.keepReply( callback, player ), range = range } )
end

function SD.Game.cl_sd_aim( self, data )
	local hit, result = sm.localPlayer.getRaycast( data.range or 50 )
	-- L'objet tenu en main (pour Block replacement)
	local answer = { token = data.token, item = sm.localPlayer.getActiveItem() }
	if hit then
		answer.type = result.type
		answer.point = result.pointWorld
		if result.type == "body" then
			answer.shape = result:getShape()
		elseif result.type == "character" then
			answer.character = result:getCharacter()
		elseif result.type == "harvestable" then
			answer.harvestable = result:getHarvestable()
		end
	end
	self.network:sendToServer( "sv_sd_aimResult", answer )
end

function SD.Game.sv_sd_aimResult( self, data, caller )
	if type( data ) ~= "table" then
		return
	end
	local callback = SD.takeReply( data.token, caller )
	if callback then
		callback( data )
	end
end

function SD.shapeTitle( uuid )
	local ok, title = pcall( sm.shape.getShapeTitle, uuid )
	return ok and title or tostring( uuid )
end
