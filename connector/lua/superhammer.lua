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
--  - minerais du sous-sol (24/11), tous en 1 coup :
--      coralium, aurumite, quartz, lemonium (GenericDropHarvestable) : cassés tout de suite ;
--      le morceau de quartz ou de lemonium qui tombe ensuite (QuartzHarvest) : 1 coup aussi ;
--      arbre de cristalium (CrystalHarvestable) : 1 coup le casse comme une explosion (le jeu en fait des
--      morceaux, et celui qu'on a frappé part en minerai) ; ses autres morceaux (Crystal) : 1 coup chacun ;
--      dépôts de Matrixium et de Disconite (BlowupHarvestable, qui demandent une explosion) : 1 coup fait
--      comme une explosion (le jeu change le dépôt en morceaux, et celui qu'on a frappé part en minerai) ;
--      ses autres morceaux (BlowupHarvest) : 1 coup chacun.
--    Le 24/11, une 1re version cassait tout l'arbre ou tout le dépôt d'un coup : des minerais se perdaient
--    (rien ne tombait pour les dépôts). Maintenant on passe par le code du jeu, morceau par morceau.
--  - bots : dégâts × DAMAGE_MULT et projetés KNOCKBACK_MULT fois plus loin (chaque bot calcule sa
--    projection d'après la direction du coup : on l'allonge).
-- « Destructible bedrock » allumé : la foreuse creuse aussi la roche dure, donc le Super Hammer aussi.
-- Les deux enveloppent la réaction des mondes aux coups : bedrock.lua laisse passer les coups d'un joueur
-- qui a le Super Hammer (SD.hasSuperHammer), quel que soit l'ordre dans lequel on les a allumés.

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
SD.hasSuperHammer = hasHammer

-- Ces objets n'ont pas de réaction aux coups de marteau dans le jeu (seulement aux explosions) : on les
-- reconnaît par leur uuid (fichiers du jeu, Harvestables/ et Objects/Database/ShapeSets/) quand le monde
-- reçoit le coup, puis on leur envoie la méthode sv_sd_hammer ajoutée à leur classe (plus bas).
local function uuidSet( list )
	local set = {}
	for _, id in ipairs( list ) do
		set[id] = true
	end
	return set
end
local HAMMER_HARVESTABLES = uuidSet( {
	"da59296e-9c61-4ab0-a5ee-ee1715e57128", "22b5db6c-d7d7-4635-8b9d-c700e282e41b",   -- arbres de cristalium
	"4c05950e-31e5-4cfe-a746-f2f6fe65f07f",
	"dd9e449a-8649-4339-b67a-dc6b73c4df79", "e67ebc76-ac0f-474c-bdcb-580d1e15f3d5",   -- dépôts Matrixium, Disconite
} )
local HAMMER_SHAPES = uuidSet( {
	-- morceaux de cristalium (Crystal)
	"ffdfd59f-fdf1-470f-84a9-a9789b48d5c7", "6feb0f77-9a95-4bae-93d4-a2dc98745953", "e85606e7-d602-40b7-9aab-4a79340971e2",
	"5d013e2f-7b7a-4652-a9c7-784123dde5fb", "3d5d61ff-60ea-4546-8df0-496e69f3ea07", "d3c95e21-4608-44eb-8876-ca3f59cb7740",
	"e49a6a73-74a1-4c30-9e32-66dd07b4843c", "4de326f4-e01d-4948-9db6-a0b1b18b8e21", "e7847840-48b9-47ec-8b9c-79dd4c4c3cfd",
	"6bcba46e-12d8-4771-b703-10733224f569", "c91caa70-f9a6-487a-bfe1-16400e5ab482", "b07d0eb7-10cf-489a-9624-2813173bb5e7",
	"778eff91-2dab-4093-8afc-872c9f76b364", "2440d224-8791-4587-b464-e8ccad13d3d8", "d21fc21f-085c-4de7-a6a1-12bddead653a",
	"fd3d0098-9b80-48dd-b82c-4a35c8093cb1", "71341a00-a5db-4b99-a938-b42349eea654",
	-- dépôt Matrixium ou Disconite tombé d'un bloc (BlowupHarvestablePart)
	"11805d14-8dc0-4372-b08d-e1c70392cba8", "1215bcc1-b11f-4787-9bea-ff80641a6d19",
} )

local logged = {}   -- une ligne de journal par sorte d'objet frappé (pour savoir ce que le marteau touche)
local function logTarget( kind, uuid )
	local key = kind .. " " .. tostring( uuid )
	if not logged[key] then
		logged[key] = true
		SD.log( "superhammer: hit " .. key )
	end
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

-- Un coup sur un objet que le jeu ne laisse pas casser au marteau (voir HAMMER_HARVESTABLES)
local function hitObject( target, hitPos )
	local kind = type( target )
	if kind == "Harvestable" then
		local uuid = tostring( target.uuid )
		logTarget( "harvestable", uuid )
		if HAMMER_HARVESTABLES[uuid] then
			sm.event.sendToHarvestable( target, "sv_sd_hammer", hitPos )
		end
	elseif kind == "Shape" then
		local uuid = tostring( target.uuid )
		logTarget( "shape", uuid )
		if HAMMER_SHAPES[uuid] and target.interactable then
			sm.event.sendToInteractable( target.interactable, "sv_sd_hammer", hitPos )
		end
	end
end

local function wrapWorlds()
	for name, class in pairs( SD.worldClasses() ) do
		if type( class ) == "table" and not wrapped[class] and type( class.server_onMelee ) == "function" then
			local original = class.server_onMelee
			class.server_onMelee = function( self, hitPos, attacker, target, damage, power, hitDirection, ... )
				if target ~= nil and type( target ) ~= "VoxelTerrain" and hasHammer( attacker ) and sm.exists( target ) then
					local ok, err = pcall( hitObject, target, hitPos )
					if not ok then
						SD.log( "superhammer: " .. tostring( err ) )
					end
				end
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

-- Une classe qui réagit déjà au marteau : avec le Super Hammer, onHammer remplace sa réaction
local function wrapMelee( class, onHammer )
	if type( class ) ~= "table" or wrapped[class] or type( class.server_onMelee ) ~= "function" then
		return
	end
	local original = class.server_onMelee
	class.server_onMelee = function( self, hitPos, attacker, ... )
		if hasHammer( attacker ) then
			local ok, err = pcall( onHammer, self )
			if ok then
				return
			end
			SD.log( "superhammer: " .. tostring( err ) )
		end
		return original( self, hitPos, attacker, ... )
	end
	wrapped[class] = true
end

local function addMethod( class, fn )
	if type( class ) == "table" then
		class.sv_sd_hammer = fn
	end
end

-- Coralium, aurumite, quartz, lemonium… : comme une explosion (le quartz et le lemonium laissent tomber
-- leur morceau, comme d'habitude)
local function dropNow( self )
	self:sv_dropLootAndDestroy()
end

-- Morceaux qui ont des points de vie (quartz, lemonium, Matrixium, Disconite, cristalium) : tous d'un coup
local function emptyHealth( self )
	if self.sv and type( self.sv.health ) == "number" and self.sv.health > 0 then
		self:sv_onHit( self.sv.health )
	end
end

-- Arbre de cristalium : le code du jeu pour une explosion à l'endroit frappé (CrystalHarvestable.sv_onHit
-- avec une position) : l'arbre devient des morceaux, et seul le plus proche du coup part en minerai
local function crystalTree( self, hitPos )
	if sm.exists( self.harvestable ) and ( self.health or 0 ) > 0 then
		self:sv_onHit( self.health, hitPos or self.harvestable.worldPosition )
	end
end

-- Dépôt Matrixium ou Disconite (et le même dépôt tombé d'un bloc) : le code du jeu pour une explosion à
-- l'endroit frappé (server_onExplosion) : le dépôt devient des morceaux, et le plus proche part en minerai
local function blowupDeposit( self, hitPos )
	local where = hitPos or ( self.harvestable or self.shape ).worldPosition
	self:server_onExplosion( where, 1 )
end

local function wrapOthers()
	wrapMelee( GenericDropHarvestable, dropNow )
	wrapMelee( QuartzHarvest, emptyHealth )
	wrapMelee( BlowupHarvest, emptyHealth )
	addMethod( Crystal, emptyHealth )
	addMethod( CrystalHarvestable, crystalTree )
	addMethod( BlowupHarvestable, blowupDeposit )
	addMethod( BlowupHarvestablePart, blowupDeposit )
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
	help = "Toggle your Super Hammer: digs ore in a big radius, breaks every ore and deposit in one hit, hits bots harder",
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
			logged = {}
			wrapWorlds()
			wrapOthers()
		end
	end
} )
