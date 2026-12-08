-- SPDX-License-Identifier: GPL-3.0-or-later
-- Unit spawner

-- Le serveur (script du jeu) n'a pas le droit de viser dans le monde : c'est le jeu de l'hôte
-- (côté client) qui vise, comme le /spawn du jeu, puis demande au serveur de créer l'unité.
local MAX_UNITS = 10
local SPAWN_DISTANCE = 10

-- Unités absentes de la liste du /spawn du jeu (g_unitSpawnNames)
-- Bébé Woc : sans « playerToFollow », le jeu le traite comme un bébé Woc sauvage (comme ceux posés
-- dans le monde) ; le compagnon du joueur reste celui du sifflet (BabyWocManager)
local EXTRA_UNITS = {
	babywoc = "4895b33a-ce8f-43d0-8c59-e406d37d8d6b",
}

function SD.Game.cl_sd_spawnAim( self, params )
	local player = sm.localPlayer.getPlayer()
	local character = player and player.character
	if not character then
		return
	end
	-- Là où on regarde, jusqu'à 10 m ; sinon 10 m devant, à hauteur des pieds
	local position
	local hit, result = sm.localPlayer.getRaycast( SPAWN_DISTANCE )
	if hit then
		position = result.pointWorld
	else
		local direction = character.direction
		local flat = sm.vec3.new( direction.x, direction.y, 0 )
		if flat:length() < 0.01 then
			flat = sm.vec3.new( 0, 1, 0 )
		end
		position = character.worldPosition + flat:normalize() * SPAWN_DISTANCE + sm.vec3.new( 0, 0, 0.5 )
	end
	-- En Survie, le jeu a déjà sv_spawnUnit ; ailleurs (Créatif), on passe par le nôtre
	self.network:sendToServer( type( self.sv_spawnUnit ) == "function" and "sv_spawnUnit" or "sv_sd_spawnUnit", {
		uuid = params.uuid,
		world = character:getWorld(),
		position = position,
		yaw = 0,
		amount = params.amount,
		customParams = { tetherPoint = position }
	} )
end

-- Créatif : pas de sv_spawnUnit dans le jeu. On crée les unités nous-mêmes, dans le script du monde.
function SD.Game.sv_sd_spawnUnit( self, params, caller )
	if not caller or type( params ) ~= "table" or not SD.allowed( caller, SD.commands["/spawn"] ) then
		return
	end
	local sent = SD.inWorld( params.world, function()
		for i = 1, params.amount do
			sm.unit.createUnit( params.uuid, params.position, params.yaw, params.customParams )
		end
	end )
	if not sent then
		SD.log( "spawn: no way to reach the world script in this game mode" )
	end
end

SD.simple( {
	name = "/spawn",
	guest = "all",
	help = "Spawn a unit where you look (10 m max), e.g. /spawn totebot 2",
	params = { { "string", "unit", false }, { "int", "amount", true } },
	run = function( game, args, player )
		local name = tostring( args[1] or "" )
		local uuid = g_unitSpawnNames and g_unitSpawnNames[name]
		if not uuid and EXTRA_UNITS[name] then
			uuid = sm.uuid.new( EXTRA_UNITS[name] )
		end
		if not uuid then
			return "#ff5555Unknown unit: " .. name
		end
		local amount = math.max( 1, math.min( MAX_UNITS, math.floor( tonumber( args[2] ) or 1 ) ) )
		game.network:sendToClient( player, "cl_sd_spawnAim", { uuid = uuid, amount = amount } )
		return string.format( "Spawned %d x %s", amount, name )
	end
} )
