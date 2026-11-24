-- SPDX-License-Identifier: GPL-3.0-or-later
-- Faire apparaître un blueprint directement sur le Lift (écran Blueprints de ScrapDeck, hôte seulement).
--   "blueprint [rotation 0-3]"
-- L'application copie le blueprint.json choisi dans DLLModules (ScrapDeck.blueprint.json) ; la DLL le lit
-- (SD_NATIVE_BLUEPRINT). Le jeu de l'hôte dit où il vise (sol ou Lift, 30 m max ; sinon 6 m devant lui).
-- Dans le script du monde : la création est importée très haut au-dessus de ce point
-- (sm.creation.importFromString) ; le jeu du joueur cherche une hauteur libre pour le Lift (comme l'outil Lift),
-- puis la création est posée sur le Lift du joueur à cet endroit
-- (sm.player.placeLift, comme l'outil Lift) : elle ne tombe jamais et n'entre en collision avec rien, ce qui
-- évite les ralentissements des grosses créations. Le Lift du joueur est déplacé là s'il était ailleurs.

-- Toutes les parties d'une création importée, ou nil si elle n'existe plus
local function creationOf( bodies )
	for _, body in ipairs( bodies ) do
		if sm.exists( body ) then
			local ok, all = pcall( body.getCreationBodies, body )
			return ok and all or bodies
		end
	end
	return nil
end

-- Retire une création importée qui n'a pas pu être posée (sinon elle tombe de 200 m)
local function removeCreation( bodies )
	for _, body in ipairs( bodies or {} ) do
		if sm.exists( body ) then
			for _, shape in ipairs( body:getShapes() ) do
				pcall( shape.destroyShape, shape, 0 )
			end
		end
	end
end

-- Côté client du joueur : la 1re hauteur du Lift où la création ne touche rien (comme l'outil Lift)
function SD.Game.cl_sd_liftLevel( self, data )
	local level, note = -1, "no free level"
	local okMax, maxLevel = pcall( sm.tool.getLiftMaxLevel )
	maxLevel = okMax and tonumber( maxLevel ) or 20
	local tick = sm.game.getCurrentTick()
	for l = 0, maxLevel - 1 do
		local ok, free = pcall( sm.tool.checkLiftCollisionAtLevel, data.bodies, data.liftPos, data.rotation, l, tick )
		if not ok then
			note = "check failed: " .. tostring( free )
			break
		end
		if free then
			level, note = l, "max " .. maxLevel
			break
		end
	end
	self.network:sendToServer( "sv_sd_liftLevel", { token = data.token, level = level, note = note } )
end

function SD.Game.sv_sd_liftLevel( self, data, caller )
	if type( data ) ~= "table" then
		return
	end
	local callback = SD.takeReply( data.token, caller )
	if callback then
		callback( data )
	end
end

SD.simple( {
	name = "/blueprint",
	chat = false,
	async = true,
	timeout = 400,
	run = function( game, args, player, reply )
		if not SD_NATIVE_BLUEPRINT then
			return reply( "#ff5555Spawning blueprints needs connector 0.16 or newer" )
		end
		local json = SD_NATIVE_BLUEPRINT()
		if not json then
			return reply( "#ff5555No blueprint was sent by ScrapDeck" )
		end
		local rotation = math.max( 0, math.min( 3, math.floor( tonumber( args[1] ) or 0 ) ) )
		SD.aim( game, player, 30, function( aim )
			local character = player:getCharacter()
			if not character or not sm.exists( character ) then
				return reply( "#ff5555No character" )
			end
			local point = aim.point
			if not point then
				local d = character.direction
				local flat = sm.vec3.new( d.x, d.y, 0 )
				if flat:length() < 0.01 then
					flat = sm.vec3.new( 0, 1, 0 )
				end
				point = character.worldPosition + flat:normalize() * 6 - sm.vec3.new( 0, 0, 0.7 )
			end
			-- Position du Lift : en quarts de bloc, comme l'outil Lift du jeu
			local liftPos = sm.vec3.new( math.floor( point.x * 4 + 0.5 ), math.floor( point.y * 4 + 0.5 ), math.floor( point.z * 4 + 0.5 ) )
			local world = character:getWorld()
			local started = SD.inWorld( world, function()
				local ok, bodies = pcall( sm.creation.importFromString, world, json, point + sm.vec3.new( 0, 0, 200 ), sm.quat.identity() )
				if not ok or type( bodies ) ~= "table" or #bodies == 0 then
					SD.log( "blueprint: import failed: " .. tostring( bodies ) )
					return reply( "#ff5555The game could not import this blueprint (see ScrapDeck.log)" )
				end
				SD.log( string.format( "blueprint: imported %d bodies, putting them on the Lift in a few ticks", #bodies ) )
				-- Essais du 14/11 : posée tout de suite (ou 3 ticks après) au niveau 0, le Lift bougeait mais restait
				-- vide. Comme l'outil Lift du jeu, on fait d'abord chercher au jeu du joueur une hauteur où la
				-- création ne touche rien (sm.tool.checkLiftCollisionAtLevel, côté client), puis on pose.
				-- (le message au jeu du joueur part du script du jeu : d'abord un délai, pas une tâche du monde)
				SD.after( 10, function()
					do
						local all = creationOf( bodies )
						if not all then
							return reply( "#ff5555The imported creation disappeared" )
						end
						local token = SD.keepReply( function( answer )
							SD.inWorld( world, function()
								local level = type( answer ) == "table" and tonumber( answer.level ) or -1
								SD.log( string.format( "blueprint: free Lift level %d (%s)", level, tostring( answer and answer.note ) ) )
								if level < 0 then
									removeCreation( all )
									return reply( "#ff5555No free height on the Lift there: aim at a more open place (nothing was spawned)" )
								end
								local placed, err = pcall( sm.player.placeLift, player, all, liftPos, level, rotation )
								if placed and SD.recordLift then
									pcall( SD.recordLift, player, liftPos, level, rotation )   -- milieu du Lift pour Construire en miroir
								end
								SD.log( string.format( "blueprint: placeLift with %d bodies at level %d: %s", #all, level, placed and "ok" or tostring( err ) ) )
								if not placed then
									removeCreation( all )
									return reply( "#ff5555Could not put the creation on your Lift (nothing was spawned)" )
								end
								-- Vérification : la création doit être sur le Lift (elle n'est plus à 200 m de haut)
								SD.after( 10, function()
									SD.inWorld( world, function()
										local first = all[1]
										local high = first and sm.exists( first ) and ( first.worldPosition.z - point.z ) > 100
										SD.log( "blueprint: after placing, creation " .. ( high and "still high up" or "on the Lift" ) )
										if high then
											removeCreation( all )
											return reply( "#ff5555The game did not put the creation on the Lift (removed, see ScrapDeck.log)" )
										end
										reply( string.format( "Spawned on your Lift (%d bod%s)", #all, #all > 1 and "ies" or "y" ) )
									end )
								end )
							end )
						end, player )
						game.network:sendToClient( player, "cl_sd_liftLevel", { token = token, bodies = all, liftPos = liftPos, rotation = rotation } )
					end
				end )
			end )
			if not started then
				reply( "#ff5555World scripts not ready" )
			end
		end )
	end
} )
