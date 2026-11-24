-- SPDX-License-Identifier: GPL-3.0-or-later
-- Waypoint teleport (téléportation sûre)

-- "tpw x y z world_id" : le lieu n'est souvent pas encore chargé, on ne sait donc pas où est le sol.
-- 1. l'hôte devient invulnérable et monte très haut au-dessus du lieu (le jeu charge alors la zone) ;
-- 2. toutes les demi-secondes, le script du monde tire des rayons vers le bas, au centre puis en cercles,
--    et cherche du sol à découvert (le premier objet touché est le terrain, pas un toit ni un rocher) ;
--    tant que rien n'est trouvé, l'hôte est remis en hauteur (il ne tombe jamais de haut) ;
-- 3. il est posé sur ce sol, puis son état d'invulnérabilité revient comme avant 3 secondes plus tard.
local SKY = 150          -- hauteur d'attente au-dessus du sol indiqué par la carte
local TRIES = 16         -- 16 essais, un toutes les demi-secondes : 8 secondes au plus
local RINGS = { 0, 12, 24, 36, 48, 64 }

local function probeGround( center, top )
	local fallback = nil
	for _, radius in ipairs( RINGS ) do
		local steps = radius == 0 and 1 or 12
		for i = 0, steps - 1 do
			local angle = i * 2 * math.pi / steps
			local p = center + sm.vec3.new( math.cos( angle ) * radius, math.sin( angle ) * radius, 0 )
			local hit, result = sm.physics.raycast( sm.vec3.new( p.x, p.y, top + SKY ), sm.vec3.new( p.x, p.y, top - 100 ) )
			if hit then
				if result.type == "terrainSurface" then
					return result.pointWorld, radius
				end
				fallback = fallback or result.pointWorld
			end
		end
	end
	return nil, nil, fallback
end

SD.simple( {
	name = "/tpw",
	guest = "self",
	chat = false,
	async = true,
	timeout = 480,
	run = function( game, args, player, reply )
		local x, y, z, worldId = tonumber( args[1] ), tonumber( args[2] ), tonumber( args[3] ), tonumber( args[4] )
		if not ( x and y and z and worldId ) then
			return reply( "#ff5555Usage: tpw x y z world_id" )
		end
		local character = player:getCharacter()
		if not character then
			return reply( "#ff5555No character" )
		end
		local world = character:getWorld()
		if world.id ~= worldId then
			return reply( "#ff5555This place is in another world" )
		end
		local center = sm.vec3.new( x, y, z )
		local wasInvulnerable = g_godMode
		g_godMode = true
		local function finish( text )
			SD.after( 120, function()
				g_godMode = wasInvulnerable
			end )
			reply( text )
		end
		local function lift()
			SD.teleport( player, world, center + sm.vec3.new( 0, 0, SKY - 10 ), 0, 0 )
		end
		lift()

		local tries = 0
		local function attempt()
			tries = tries + 1
			SD.inWorld( world, function()
				local ground, radius, fallback = probeGround( center, z )
				if ground then
					SD.teleport( player, world, ground + sm.vec3.new( 0, 0, 0.6 ), 0, 0 )
					return finish( radius == 0 and "Teleported" or string.format( "Teleported (open ground %d m from the center)", radius ) )
				end
				if tries < TRIES then
					lift()
					return SD.after( 20, attempt )
				end
				-- Pas de sol à découvert : sur ce qu'on a touché (un toit...), sinon à la hauteur de la carte
				SD.teleport( player, world, ( fallback or center ) + sm.vec3.new( 0, 0, 0.6 ), 0, 0 )
				finish( fallback and "Teleported on top of something (no open ground found)" or "Teleported (the area did not load in time)" )
			end )
		end
		SD.after( 20, attempt )
	end
} )
