-- SPDX-License-Identifier: GPL-3.0-or-later
-- Claygun material
-- Quand une boule du Claygun touche le sol, le monde ajoute de la terre en matière n°0 (l'argile).
-- On enveloppe cette réaction (server_onProjectile des classes de monde) : avec une autre matière
-- choisie, on ajoute nous-mêmes la terre dans cette matière, et le jeu ne fait pas sa version.
-- Les matières 0 à 7 dépendent du monde (sous terre : argile, roches, minerais, bedrock).

local MATERIALS = { clay = 0, rock1 = 1, rock2 = 2, rock3 = 3, rich = 4, ore1 = 5, ore2 = 6, bedrock = 7 }
local NAMES = { [0] = "clay", "rock1", "rock2", "rock3", "rich", "ore1", "ore2", "bedrock" }
local material = 0
local wrapped = {}
local CLAY = sm.uuid.new( "0ab670bb-5969-4ab4-87a3-435795392d5a" )   -- projectile_clay

local function makeWrapper( original )
	return function( self, hitPos, hitTime, hitVelocity, unused, attacker, damage, userData, hitNormal, target, projectileUuid, ... )
		if material ~= 0 and projectileUuid == CLAY and self.world then
			pcall( function()
				self.world:voxelDensityAddition( hitPos, hitNormal, 2.5, 5, material, sm.world.voxelFilter.all, attacker )
			end )
			projectileUuid = sm.uuid.getNil()   -- le jeu ne remet pas d'argile par-dessus
		end
		return original( self, hitPos, hitTime, hitVelocity, unused, attacker, damage, userData, hitNormal, target, projectileUuid, ... )
	end
end

local function wrapWorlds()
	-- Chaque famille de mondes a sa propre version : Survie (BaseWorld) et Créatif (CreativeBaseWorld).
	-- Les classes filles ont recopié celle de leur base : on les enveloppe aussi.
	local bases = { BaseWorld, CreativeBaseWorld }
	local classes = SD.worldClasses()
	classes.BaseWorld, classes.CreativeBaseWorld = nil, nil
	-- (pairs et pas ipairs : une classe absente vaut nil et couperait la liste)
	for _, baseClass in pairs( bases ) do
		if type( baseClass ) == "table" and type( baseClass.server_onProjectile ) == "function" then
			local base = wrapped[baseClass] or baseClass.server_onProjectile
			if not wrapped[baseClass] then
				wrapped[baseClass] = base
				baseClass.server_onProjectile = makeWrapper( base )
			end
			for _, class in pairs( classes ) do
				if type( class ) == "table" and not wrapped[class] and class.server_onProjectile == base then
					wrapped[class] = base
					class.server_onProjectile = makeWrapper( base )
				end
			end
		end
	end
end

SD.toggle( {
	name = "/claygun",
	label = "Claygun material",
	help = "Choose what the Claygun shoots: /claygun on rock1 (clay, rock1, rock2, rock3, rich, ore1, ore2, bedrock)",
	get = function()
		return material ~= 0
	end,
	set = function( game, on, args )
		if on then
			local wanted = args and MATERIALS[tostring( args[2] or "" )]
			material = ( wanted and wanted ~= 0 ) and wanted or 1
			wrapWorlds()
		else
			material = 0
		end
	end,
	text = function( on )
		return on and ( "Claygun material (" .. NAMES[material] .. ") on" ) or "Claygun material off"
	end
} )
