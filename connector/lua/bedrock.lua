-- SPDX-License-Identifier: GPL-3.0-or-later
-- Destructible bedrock
-- Deux verrous à lever :
--  1. Le moteur du jeu refuse de creuser les matières marquées « indestructible » (le bedrock, entre
--     autres) : c'est la DLL qui lève ce verrou, en mémoire (SD_NATIVE_BEDROCK, connecteur 0.9).
--  2. En Survie, les scripts ne demandent pas à creuser toutes les matières : c'est le reste de ce fichier.
-- Les foreuses (PlasmaDrill) et le marteau demandent au MiningManager du jeu quelles matières ils peuvent
-- creuser, et combien à chaque coup. Tant que l'interrupteur est allumé, on élargit sa réponse : toutes les
-- matières (roche dure, « indestructible », bedrock…) se creusent, au même rythme que la plus tendre
-- que l'outil sait déjà creuser.

local on = false
local native = false
-- Nouvelle partie : l'interrupteur repart éteint, donc le verrou du moteur doit être remis
if SD_NATIVE_BEDROCK then
	SD_NATIVE_BEDROCK( false )
end
local wrappedFor = nil        -- table MiningManager déjà enveloppée (le jeu peut la recréer)
local allMaterials = nil

local function everyMaterial()
	if not allMaterials then
		allMaterials = 0
		for i = 0, 7 do
			allMaterials = bit.bor( allMaterials, sm.world.voxelFilter["material" .. i] )
		end
	end
	return allMaterials
end

local logged = {}   -- une ligne de journal par outil à chaque allumage, pour savoir si on est bien appelé

local function widen( result, tool )
	if not on or type( result ) ~= "table" then
		return result
	end
	if not logged[tool] then
		logged[tool] = true
		SD.log( "bedrock: " .. tool .. " asked what it can dig (game mask " .. tostring( result.voxelMaterialMask ) .. " -> " .. tostring( everyMaterial() ) .. ")" )
	end
	local densities = result.maxDensities or {}
	local top = 0
	for _, value in pairs( densities ) do
		if type( value ) == "number" and value > top then
			top = value
		end
	end
	if top <= 0 then
		top = 60
	end
	local wide = {}
	for i = 1, 8 do
		local value = densities[i]
		wide[i] = ( type( value ) == "number" and value > 0 ) and value or top
	end
	return { maxDensities = wide, voxelMaterialMask = everyMaterial() }
end

local function wrap()
	if type( MiningManager ) ~= "table" or wrappedFor == MiningManager then
		return
	end
	local drill, melee = MiningManager.Sv_GetDrillParams, MiningManager.Sv_GetMeleeParams
	if type( drill ) ~= "function" or type( melee ) ~= "function" then
		return
	end
	MiningManager.Sv_GetDrillParams = function( ... )
		return widen( drill( ... ), "drill" )
	end
	MiningManager.Sv_GetMeleeParams = function( ... )
		return widen( melee( ... ), "hammer" )
	end
	wrappedFor = MiningManager
	SD.log( "bedrock: mining wrapped" )
end

-- Le marteau, 2e chemin : on enveloppe aussi la réaction des mondes aux coups (server_onMelee), comme
-- pour le Claygun. Allumé, un coup de marteau d'un joueur sur le terrain creuse toutes les matières.
local wrappedWorlds = {}
local function wrapWorlds()
	local classes = SD.worldClasses()
	for _, class in pairs( classes ) do
		if type( class ) == "table" and not wrappedWorlds[class] and type( class.server_onMelee ) == "function" then
			local original = class.server_onMelee
			class.server_onMelee = function( self, hitPos, attacker, target, ... )
				-- Un joueur qui a le Super Hammer : c'est superhammer.lua qui creuse (plus large, toutes les matières)
				local superHammer = SD.hasSuperHammer and SD.hasSuperHammer( attacker )
				if on and not superHammer and type( target ) == "VoxelTerrain" and type( attacker ) == "Player" and self.world then
					if not logged.melee then
						logged.melee = true
						SD.log( "bedrock: hammer hit on terrain, digging every material" )
					end
					local ok, err = pcall( function()
						self.world:voxelDensitySubtraction( hitPos, sm.vec3.zero(), 2, { 30, 30, 30, 30, 30, 30, 30, 30 }, everyMaterial() )
					end )
					if ok then
						return
					end
					SD.log( "bedrock: " .. tostring( err ) )
				end
				return original( self, hitPos, attacker, target, ... )
			end
			wrappedWorlds[class] = true
		end
	end
end

-- Si le jeu recharge MiningManager (nouveau monde…), on l'enveloppe à nouveau
local ticks = 0
SD.everyTick( function()
	ticks = ticks + 1
	if on and ticks % 40 == 0 then
		wrap()
	end
end )

SD.toggle( {
	name = "/bedrock",
	label = "Destructible bedrock",
	help = "Toggle digging through every kind of terrain",
	get = function()
		return on
	end,
	set = function( game, value )
		native = SD_NATIVE_BEDROCK ~= nil and SD_NATIVE_BEDROCK( value ) == true
		on = value and native
		logged = {}
		if on then
			wrap()
			wrapWorlds()
		end
	end,
	text = function( wanted )
		if wanted and not on then
			return SD_NATIVE_BEDROCK and "#ff5555Destructible bedrock is not supported by this game version (see ScrapDeck.log)"
				or "#ff5555Destructible bedrock needs connector 0.9 or newer"
		end
		return wanted and "Destructible bedrock on" or "Destructible bedrock off"
	end
} )
