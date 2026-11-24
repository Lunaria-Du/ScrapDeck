-- SPDX-License-Identifier: GPL-3.0-or-later
-- Super Hammer : un interrupteur par joueur (l'hôte, ou un invité qui a ScrapDeck, mode invité « Self only »).
-- Tout se passe chez l'hôte (le serveur), quand le jeu reçoit le coup de marteau d'un joueur qui l'a allumé :
--  - sur le terrain creusable (mines, et la roche de surface) : le jeu creuse une boule de rayon 2 et seulement
--    la roche et l'argile (BaseWorld.server_onMelee). Ici : une boule de rayon 4,5 (RADIUS), minerais compris
--    (toutes les matières) et sans limite de force (le
--    15/11, « force × 3 » ne suffisait pas : on ne creusait qu'un peu plus large, pas plus profond). Les
--    minerais tombent au sol en morceaux à ramasser, comme ceux que le jeu fait tomber quand un bout de
--    roche se détache (BaseWorld.server_onVoxelDestruction). La boule est remontée au-dessus du point visé,
--    pour ne pas creuser sous les pieds en visant droit devant (voir digCenter) ;
--  - gisements de minerai (MineableDeposit) : cassés en 1 coup ;
--  - bots : dégâts × DAMAGE_MULT et projetés KNOCKBACK_MULT fois plus loin (chaque bot calcule sa
--    projection d'après la direction du coup : on l'allonge).
-- « Destructible bedrock » allumé : la foreuse creuse aussi la roche dure, donc le Super Hammer aussi.

local RADIUS = 4.5      -- 6 au début, 4,5 à la demande de l'auteur (15/11)
local UP_OFFSET = 2.75   -- boule remontée d'autant au-dessus du point visé (voir digCenter)
local DAMAGE_MULT = 5
local KNOCKBACK_MULT = 3
local STRENGTH = 100000  -- quantité retirée au plus par matière (la foreuse : 90 par passage) : toute la boule
local CHUNK_MAX = 1500   -- au plus par morceau (comme le jeu)
local CHUNKS_MAX = 8     -- au plus par matière et par coup (au-delà, les morceaux sont plus gros)

local active = {}        -- id du joueur -> true
local wrapped = {}       -- classe -> true
local anyOn = false

-- (pas de _G dans le jeu : on retrouve les classes par leur nom avec ces fonctions)
local UNIT_CLASSES = {
	CablebotUnit = function() return CablebotUnit end, DrillbotLegsUnit = function() return DrillbotLegsUnit end,
	DrillbotUnit = function() return DrillbotUnit end, FarmbotUnit = function() return FarmbotUnit end,
	GlobUnit = function() return GlobUnit end, HaybotUnit = function() return HaybotUnit end,
	LootbotUnit = function() return LootbotUnit end, MinerbotUnit = function() return MinerbotUnit end,
	ScannerbotUnit = function() return ScannerbotUnit end, SeedbotUnit = function() return SeedbotUnit end,
	TapebotUnit = function() return TapebotUnit end, TotebotBlueUnit = function() return TotebotBlueUnit end,
	TotebotGreenUnit = function() return TotebotGreenUnit end, TotebotRedUnit = function() return TotebotRedUnit end,
	TotebotYellowUnit = function() return TotebotYellowUnit end, TrashBallUnit = function() return TrashBallUnit end,
	TrashbotUnit = function() return TrashbotUnit end, WocUnit = function() return WocUnit end,
}

local function hasHammer( attacker )
	return type( attacker ) == "Player" and sm.exists( attacker ) and active[attacker.id] == true
end

-- Toutes les matières, sans limite de force. (Avant le 15/11 : seulement celles de la foreuse niveau 3 de ce
-- monde ; la roche dure et les matières « indestructibles » du Mining hub restaient.) Ce que le moteur refuse de
-- creuser (roche dure…) le reste tant que « Destructible bedrock » est éteint : lui seul lève ce refus.
local function digParams( world )
	local filter = sm.world and sm.world.voxelFilter
	if type( filter ) ~= "table" then
		return nil
	end
	local strength = {}
	for i = 1, 8 do
		strength[i] = STRENGTH
	end
	local mask = filter.all or 255
	return strength, mask
end

-- Réponse du jeu après avoir creusé : les minerais retirés tombent au sol en morceaux
local function onDug( self, destruction, params )
	if type( destruction ) ~= "table" or type( destruction.densities ) ~= "table" then
		return
	end
	local center = params and params.center
	SD.log( "superhammer: dug " .. table.concat( destruction.densities, " " ) )
	for i = 1, 8 do
		local density = destruction.densities[i] or 0
		local chunkSize = math.max( CHUNK_MAX, math.ceil( density / CHUNKS_MAX ) )
		local itemUuid = density > 0 and MiningManager.Sv_GetVoxelMaterialItemUuid( self.world, i ) or nil
		if itemUuid then
			local where = ( destruction.avgPositions and destruction.avgPositions[i] ) or center
			while density > 0 do
				local amount = math.min( density, chunkSize )
				density = density - amount
				local chunkUuid = MiningManager.Sv_GetVoxelMaterialChunkItemUuid( self.world, i, amount )
					or ( ITEMS and ITEMS.obj_voxelmaterialchunk_t1_small )
				if chunkUuid and where then
					local offset = sm.vec3.new( math.random() - 0.5, math.random() - 0.5, math.random() ) * 0.5
					local ok, err = pcall( function()
						local part = sm.shape.createPart( chunkUuid, where + offset, sm.quat.identity(), true, true )
						part:getInteractable():setParams( { uuid = itemUuid, quantity = amount } )
					end )
					if not ok then
						SD.log( "superhammer: could not drop ore: " .. tostring( err ) )
					end
				end
			end
		end
	end
end

-- Centre de la boule creusée : le point visé, remonté de UP_OFFSET (comme le marteau du jeu, mais plus haut).
-- En visant droit devant, on frappe à hauteur des yeux (~1,6 m au-dessus des pieds) : le bas de la boule
-- tombe alors à peine sous les pieds (1,6 + 2,75 - 4,5 = -0,15 m), on ne monte pas et on ne s'enfonce pas.
-- En visant plus bas, ça creuse plus bas, petit à petit (pas de bascule d'un coup comme le 15/11 au matin).
local function digCenter( hitPos )
	return hitPos + sm.vec3.new( 0, 0, UP_OFFSET )
end

local function wrapWorlds()
	for name, class in pairs( SD.worldClasses() ) do
		if type( class ) == "table" and not wrapped[class] and type( class.server_onMelee ) == "function" then
			local original = class.server_onMelee
			class.server_onMelee = function( self, hitPos, attacker, target, damage, power, hitDirection, ... )
				if type( target ) == "VoxelTerrain" and hasHammer( attacker ) and self.world then
					local strength, mask = digParams( self.world )
					if strength then
						local ok, err = pcall( function()
							local center = digCenter( hitPos )
							self.world:voxelDensitySubtraction( center, sm.vec3.zero(), RADIUS, strength, mask, false,
								"sv_sd_hammerDug", { center = center } )
						end )
						if ok then
							return
						end
						SD.log( "superhammer: " .. tostring( err ) )
					end
				end
				return original( self, hitPos, attacker, target, damage, power, hitDirection, ... )
			end
			class.sv_sd_hammerDug = onDug
			wrapped[class] = true
			SD.log( "superhammer: world " .. name .. " ready" )
		end
	end
end

local function wrapOthers()
	-- Gisements de minerai : 1 coup suffit
	if type( MineableDeposit ) == "table" and not wrapped[MineableDeposit] and type( MineableDeposit.server_onMelee ) == "function" then
		local original = MineableDeposit.server_onMelee
		MineableDeposit.server_onMelee = function( self, hitPos, attacker, damage, ... )
			if hasHammer( attacker ) then
				local needed = ( self.data and tonumber( self.data.destructionTime ) or 2 ) / 0.035
				damage = math.max( tonumber( damage ) or 0, needed + 1 )
			end
			return original( self, hitPos, attacker, damage, ... )
		end
		wrapped[MineableDeposit] = true
	end
	-- Bots : plus de dégâts, projetés plus loin
	for _, get in pairs( UNIT_CLASSES ) do
		local class = get()
		if type( class ) == "table" and not wrapped[class] and type( class.server_onMelee ) == "function" then
			local original = class.server_onMelee
			class.server_onMelee = function( self, hitPos, attacker, damage, power, hitDirection, ... )
				if hasHammer( attacker ) then
					damage = ( tonumber( damage ) or 0 ) * DAMAGE_MULT
					local ok, longer = pcall( function() return hitDirection * KNOCKBACK_MULT end )
					if ok and longer ~= nil then
						hitDirection = longer
					end
				end
				return original( self, hitPos, attacker, damage, power, hitDirection, ... )
			end
			wrapped[class] = true
		end
	end
end

-- Les classes des bots et des gisements n'existent qu'une fois chargées : on réessaie de temps en temps
local ticks = 0
SD.everyTick( function()
	ticks = ticks + 1
	if anyOn and ticks % 40 == 0 then
		wrapWorlds()
		wrapOthers()
		for id in pairs( active ) do
			local found = false
			for _, player in ipairs( sm.player.getAllPlayers() ) do
				if player.id == id then
					found = true
				end
			end
			if not found then
				active[id] = nil
			end
		end
		anyOn = next( active ) ~= nil
	end
end )

SD.toggle( {
	name = "/superhammer",
	guest = "self",
	label = "Super Hammer",
	help = "Toggle your Super Hammer: digs ore in a big radius, breaks deposits in one hit, hits bots harder",
	get = function( player )
		return player ~= nil and active[player.id] == true
	end,
	set = function( game, on, args, player )
		if not player then
			return
		end
		active[player.id] = on or nil
		anyOn = next( active ) ~= nil
		if on then
			wrapWorlds()
			wrapOthers()
		end
	end
} )
