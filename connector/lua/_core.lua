-- SPDX-License-Identifier: GPL-3.0-or-later
-- ScrapDeck : noyau.
-- Chargé par ScrapDeck.dll dans l'environnement du script de jeu (Survie, Créatif ou Défis),
-- chez l'hôte seulement. SD_GAME_CLASS dit lequel ("SurvivalGame", "CreativeGame", "ChallengeGame").
-- Chaque autre fichier .lua de ce dossier ajoute ses commandes avec SD.register.

SD = {
	commands = {},
	order = {},
	bindCount = 0
}

-- ---------------------------------------------------------------------------
-- La classe du jeu. En Créatif, le jeu utilise une variante (CreativeTerrainGame…) qui a copié
-- les fonctions de CreativeGame : nos méthodes doivent donc être ajoutées à toutes les variantes.
-- function SD.Game.nom(...) : méthode ajoutée à toutes les classes de jeu présentes
-- (recopiée au démarrage, par SD.start)
-- ---------------------------------------------------------------------------
SD.gameClasses = {}
do
	local candidates = {
		SurvivalGame = { SurvivalGame },
		CreativeGame = { CreativeGame, CreativeFlatGame, ClassicCreativeGame, CreativeCustomGame, CreativeTerrainGame },
		ChallengeGame = { ChallengeGame },
	}
	local wanted = candidates[SD_GAME_CLASS or "SurvivalGame"] or candidates.SurvivalGame
	for i = 1, 5 do
		if type( wanted[i] ) == "table" then
			SD.gameClasses[#SD.gameClasses + 1] = wanted[i]
		end
	end
	SD.mode = ( { SurvivalGame = "survival", CreativeGame = "creative", ChallengeGame = "challenge" } )[SD_GAME_CLASS or "SurvivalGame"] or "survival"
end
SD.Game = {}   -- (pas de setmetatable dans le Lua du jeu : simple table, recopiée par SD.start)

-- Recopie les méthodes de SD.Game dans toutes les classes de jeu présentes
function SD.installGameMethods()
	local count = 0
	for name, fn in pairs( SD.Game ) do
		for _, class in ipairs( SD.gameClasses ) do
			class[name] = fn
		end
		count = count + 1
	end
	return count
end

local function pack( ... )
	return { n = select( "#", ... ), ... }
end

-- Enveloppe une méthode du jeu dans chaque classe de jeu : wrapper( original, self, ... ).
-- Si une méthode en rappelle une autre enveloppée (variante -> CreativeGame), on ne passe qu'une fois.
function SD.wrapGame( name, wrapper )
	local busy = false
	local count = 0
	for _, class in ipairs( SD.gameClasses ) do
		local original = class[name]
		if type( original ) == "function" then
			class[name] = function( self, ... )
				if busy then
					return original( self, ... )
				end
				busy = true
				local results = pack( pcall( wrapper, original, self, ... ) )
				busy = false
				if not results[1] then
					error( results[2], 0 )
				end
				return unpack( results, 2, results.n )
			end
			count = count + 1
		end
	end
	return count
end

-- Écrit une ligne dans DLLModules/ScrapDeck.log
function SD.log( text )
	if SD_NATIVE_LOG then
		SD_NATIVE_LOG( tostring( text ) )
	end
end

-- Horloge précise en secondes (pour mesurer des durées)
function SD.clock()
	if SD_NATIVE_CLOCK then
		return SD_NATIVE_CLOCK()
	end
	return 0
end

-- Affiche un message dans le chat (côté client)
function SD.chat( text )
	sm.gui.chatMessage( tostring( text ) )
end

-- Ajoute une commande.
-- def = {
--   name = "/nom",
--   params = { ... } ou une fonction qui renvoie les params (format de sm.game.bindChatCommand),
--   help = "texte d'aide",
--   client = function( game, args ) ... end,        -- lancé chez l'hôte quand il tape la commande
--   server = function( game, args, player ) ... end -- lancé côté serveur via SD.toServer ; peut renvoyer un texte pour le chat
-- }
function SD.register( def )
	if SD.commands[def.name] == nil then
		SD.order[#SD.order + 1] = def.name
	end
	SD.commands[def.name] = def
end

-- Raccourci pour une fonction simple, identique dans le chat et depuis l'application.
-- def = { name = "/nom", help = "...", params = { ... }, run = function( game, args, player ) return texte end }
-- player = le joueur qui demande (l'hôte, ou un invité autorisé : voir _guests.lua).
-- guest = ce qu'un invité qui a ScrapDeck peut en faire (sans ce champ : réservé à l'hôte) :
--   "free"  : lancé dans le jeu de l'invité lui-même, toujours permis (réglages de son écran)
--   "local" : lancé dans le jeu de l'invité, si l'hôte lui permet au moins "Self only" (No clip…)
--   "self"  : lancé chez l'hôte, sur l'invité, s'il a au moins "Self only"
--   "all"   : lancé chez l'hôte, s'il a "Everything"
--   "read"  : lancé chez l'hôte, toujours permis (lecture seule, ex. état des interrupteurs)
-- quiet = true : ne pas signaler chaque usage par un invité dans le journal de l'hôte (lectures)
-- Avec async = true, run reçoit un 4e argument reply( texte ) à appeler plus tard (une seule fois).
-- Sans réponse au bout de 3 secondes, une erreur est renvoyée à sa place.
function SD.simple( def )
	local run = def.run
	if def.async then
		run = function( game, args, player, reply )
			local answered = false
			local function once( text )
				if not answered then
					answered = true
					reply( text )
				end
			end
			SD.after( def.timeout or 120, function()
				once( "#ff5555The game world did not answer" )
			end )
			def.run( game, args, player, once )
		end
	end
	SD.register( {
		name = def.name,
		help = def.help,
		params = def.params,
		async = def.async,
		chat = def.chat,
		guest = def.guest,
		quiet = def.quiet,
		client = function( game, args )
			SD.toServer( game, def.name, args )
		end,
		server = run,
		remote = run
	} )
end

-- Jetons pour retrouver une réponse en attente (aller-retour serveur -> client d'un joueur -> serveur).
-- player : le joueur dont le jeu doit répondre ; une réponse venue d'un autre joueur est ignorée.
SD.waiting = {}
SD.nextToken = 0
function SD.keepReply( reply, player )
	SD.nextToken = SD.nextToken + 1
	SD.waiting[SD.nextToken] = { reply = reply, player = player and player.id }
	return SD.nextToken
end
-- Renvoie la réponse en attente, ou nil si le jeton est inconnu ou si caller n'est pas le bon joueur
function SD.takeReply( token, caller )
	local wait = SD.waiting[token]
	if not wait or ( wait.player and ( not caller or caller.id ~= wait.player ) ) then
		return nil
	end
	SD.waiting[token] = nil
	return wait.reply
end

-- Exécute une fonction dans le script d'un monde (Overworld, mine...), qui a le droit d'agir sur les
-- objets du monde (le script du jeu, lui, ne l'a pas). fn( worldScript ) est appelée au prochain tick.
--
-- Comment : chaque monde charge sa propre copie de ses classes, donc on ne peut pas simplement ajouter
-- une méthode à BaseWorld. On passe par sv_e_spawnUnit, un appel que le jeu envoie déjà aux mondes
-- (pour le /spawn) : on l'enveloppe dans toutes les classes de monde connues, et un appel qui porte
-- "sdTask" exécute notre fonction au lieu de faire apparaître une unité.
-- En Créatif, sv_e_spawnUnit n'existe pas : on passe de la même façon par sv_e_onChatCommand.
SD.worldTasks = {}
SD.nextWorldTask = 0
local wrappedWorlds = {}

local function runWorldTask( worldScript, taskId )
	local task = SD.worldTasks[taskId]
	SD.worldTasks[taskId] = nil
	if task then
		SD.log( "world task #" .. tostring( taskId ) .. " running" )
		local ok, err = pcall( task, worldScript )
		if not ok then
			SD.log( "world task error: " .. tostring( err ) )
		end
	end
end

-- L'appel du jeu qui nous sert de passage vers les mondes, selon le mode de jeu
function SD.worldEvent()
	return SD_GAME_CLASS == "CreativeGame" and "sv_e_onChatCommand" or "sv_e_spawnUnit"
end

-- Toutes les classes de monde du jeu (Survie et Créatif), par nom. Chaque classe fille a recopié les
-- méthodes de sa base (class( Base ) copie) : pour changer une méthode partout, il faut toutes les prendre.
-- (Les niveaux de la mine, Drill1 / Station1 / Drill2 / Station2, ajoutés le 15/11.)
function SD.worldClasses()
	return {
		BaseWorld = BaseWorld, Overworld = Overworld, WarehouseWorld = WarehouseWorld, DungeonWorld = DungeonWorld,
		DrillbotWorld = DrillbotWorld, UndergroundWorld = UndergroundWorld,
		UndergroundWorldMiningHub = UndergroundWorldMiningHub, UndergroundWorldScrapyard = UndergroundWorldScrapyard,
		UndergroundWorldTutorial = UndergroundWorldTutorial, UndergroundWorldFinalBossLobby = UndergroundWorldFinalBossLobby,
		UndergroundWorldDrill1 = UndergroundWorldDrill1, UndergroundWorldStation1 = UndergroundWorldStation1,
		UndergroundWorldDrill2 = UndergroundWorldDrill2, UndergroundWorldStation2 = UndergroundWorldStation2,
		CreativeBaseWorld = CreativeBaseWorld, CreativeTerrainWorld = CreativeTerrainWorld,
		CreativeFlatWorld = CreativeFlatWorld, CreativeCustomWorld = CreativeCustomWorld,
		ClassicCreativeTerrainWorld = ClassicCreativeTerrainWorld
	}
end

local function wrapWorldClasses()
	local classes = SD.worldClasses()
	local event = SD.worldEvent()
	local count = 0
	for name, class in pairs( classes ) do
		if type( class ) == "table" and not wrappedWorlds[class] and type( class[event] ) == "function" then
			local original = class[event]
			class[event] = function( self, params, ... )
				if type( params ) == "table" and params.sdTask then
					return runWorldTask( self, params.sdTask )
				end
				return original( self, params, ... )
			end
			class.sv_sd_run = function( self, taskId )
				runWorldTask( self, taskId )
			end
			wrappedWorlds[class] = true
			count = count + 1
			SD.log( "world bridge: " .. name .. " ready" )
		end
	end
	return count
end

function SD.inWorld( world, fn )
	wrapWorldClasses()
	if next( wrappedWorlds ) == nil then
		return false
	end
	SD.nextWorldTask = SD.nextWorldTask + 1
	SD.worldTasks[SD.nextWorldTask] = fn
	SD.log( "world task #" .. SD.nextWorldTask .. " sent" )
	sm.event.sendToWorld( world, SD.worldEvent(), { sdTask = SD.nextWorldTask } )
	return true
end

-- Fonction à interrupteur (on / off).
-- def = { name = "/nom", label = "Nom affiché", help = "...", guest = (voir SD.simple),
--         get = function( player ) return true/false end, set = function( game, on, args, player ) ... end,
--         (player : celui qui demande ; à utiliser pour un interrupteur propre à chaque joueur, ex. Ragdoll)
--         text = function( on ) ... end (facultatif : texte de réponse, doit finir par " on" ou " off") }
-- Sans argument elle bascule ; avec "on" ou "off" elle prend cet état.
SD.toggles = {}
function SD.toggle( def )
	SD.toggles[#SD.toggles + 1] = def
	SD.simple( {
		name = def.name,
		help = def.help,
		guest = def.guest,
		-- Dans le chat : « /nom », « /nom on|off », et jusqu'à 2 réglages en plus (ex. « /noclip on 8 32 »).
		-- Sans ces paramètres déclarés, le jeu refusait tout argument (« Too many parameters provided »).
		params = def.params or { { "string", "state", true }, { "string", "setting", true }, { "string", "setting2", true } },
		run = function( game, args, player )
			local on = not def.get( player )
			if args[1] == "on" or args[1] == true then
				on = true
			elseif args[1] == "off" or args[1] == false then
				on = false
			end
			def.set( game, on, args, player )
			if def.text then
				return def.text( on, player )
			end
			return def.label .. ( on and " on" or " off" )
		end
	} )
end

-- Ordre "state" (application seulement) : l'état de tous les interrupteurs, ex. "invulnerable=1 noaggro=0"
-- (pour un invité : ses interrupteurs à lui, voir _guests.lua)
SD.register( {
	name = "/state",
	chat = false,
	guest = "read",
	quiet = true,
	remote = function( game, args, player )
		local parts = {}
		for _, def in ipairs( SD.toggles ) do
			local ok, on = pcall( def.get, player )
			parts[#parts + 1] = string.sub( def.name, 2 ) .. "=" .. ( ok and on and "1" or "0" )
		end
		return table.concat( parts, " " )
	end
} )

-- Demande au serveur de lancer la partie "server" d'une commande
function SD.toServer( game, name, args )
	game.network:sendToServer( "sv_sd_call", { name = name, args = args or {} } )
end

-- Enregistre toutes nos commandes dans le chat du jeu
function SD.bindAll()
	local t0 = SD.clock()
	for _, name in ipairs( SD.order ) do
		local def = SD.commands[name]
		if def.chat ~= false then
			local params = def.params or {}
			if type( params ) == "function" then
				params = params()
			end
			local ok, err = pcall( sm.game.bindChatCommand, name, params, "cl_sd_onChatCommand", def.help or "" )
			if not ok then
				SD.log( "bind failed for " .. name .. ": " .. tostring( err ) )
			end
		end
	end
	SD.bindCount = SD.bindCount + 1
	SD.log( string.format( "commands bound (pass %d, %d commands, %.2f ms)", SD.bindCount, #SD.order, ( SD.clock() - t0 ) * 1000 ) )
end

-- ---------------------------------------------------------------------------
-- Ordres venus de l'application ScrapDeck (par la DLL)
-- Une commande accepte les ordres extérieurs si elle a une fonction "remote" :
--   remote = function( game, args, player ) ... return texte end
--   (args = liste de mots, player = l'hôte). Un texte qui commence par "#ff5555" = erreur.
-- ---------------------------------------------------------------------------

-- Traite un ordre, côté serveur. line = "<id> <commande> [arguments...]"
function SD.handleRemote( game, conn, line )
	local id, name, rest = string.match( line, "^(%S+)%s+(%S+)%s*(.*)$" )
	if not id then
		return
	end
	local def = SD.commands["/" .. name]
	if not def or not def.remote then
		SD_NATIVE_REPLY( conn, id .. " err unknown command: " .. name )
		return
	end
	local args = {}
	for word in string.gmatch( rest, "%S+" ) do
		args[#args + 1] = word
	end
	local function reply( result )
		result = tostring( result or "done" )
		if string.sub( result, 1, 7 ) == "#ff5555" then
			SD_NATIVE_REPLY( conn, id .. " err " .. string.sub( result, 8 ) )
		else
			SD_NATIVE_REPLY( conn, id .. " ok " .. result )
		end
	end
	local ok, result = pcall( def.remote, game, args, sm.player.getHostPlayer(), def.async and reply or nil )
	if not ok then
		SD.log( "error in " .. name .. " (remote): " .. tostring( result ) )
		reply( "#ff5555" .. tostring( result ) )
		return
	end
	if not def.async then
		reply( result )
	end
end

-- Lance une fonction plus tard, côté serveur. 40 ticks = 1 seconde.
SD.timers = {}
function SD.after( ticks, callback )
	SD.timers[#SD.timers + 1] = { ticks = ticks, callback = callback }
end

-- Fonctions lancées à chaque tick serveur (40 fois par seconde). À garder très légères.
SD.tickHandlers = {}
function SD.everyTick( callback )
	SD.tickHandlers[#SD.tickHandlers + 1] = callback
end

-- Pareil côté client de l'hôte (callback( game ) ; pour ce qui demande la caméra ou l'objet en main)
SD.clientTickHandlers = {}
function SD.everyClientTick( callback )
	SD.clientTickHandlers[#SD.clientTickHandlers + 1] = callback
end

-- Tous les corps d'une création, et ses articulations (roulements, pistons...).
-- Une articulation n'est rattachée qu'à une des deux parties qu'elle relie : depuis l'autre partie, on ne la
-- voit pas. On fait donc la liste des articulations de tous les corps du monde, puis on suit les liens dans
-- les deux sens. À appeler dans le script du monde (SD.inWorld). Renvoie bodies, joints.
function SD.creationBodies( start )
	local links = {}            -- id d'un corps -> liste de { corps, articulation }
	local function link( a, b, joint )
		links[a.id] = links[a.id] or {}
		links[a.id][#links[a.id] + 1] = { body = b, joint = joint }
	end
	local okAll, allBodies = pcall( sm.body.getAllBodies )
	for _, body in ipairs( okAll and allBodies or { start } ) do
		for _, shape in ipairs( body:getShapes() ) do
			local okJoints, joints = pcall( shape.getJoints, shape )
			for _, joint in ipairs( okJoints and joints or {} ) do
				local okA, a = pcall( function() return joint.shapeA end )
				local okB, b = pcall( function() return joint.shapeB end )
				if okA and okB and a and b and sm.exists( a ) and sm.exists( b ) then
					link( a.body, b.body, joint )
					link( b.body, a.body, joint )
				end
			end
		end
	end
	local seen, seenJoints, bodies, joints, queue = {}, {}, {}, {}, { start }
	while #queue > 0 do
		local body = table.remove( queue )
		if sm.exists( body ) and not seen[body.id] then
			seen[body.id] = true
			bodies[#bodies + 1] = body
			local ok, others = pcall( body.getCreationBodies, body )
			for _, other in ipairs( ok and others or {} ) do
				queue[#queue + 1] = other
			end
			for _, l in ipairs( links[body.id] or {} ) do
				queue[#queue + 1] = l.body
				if not seenJoints[l.joint.id] then
					seenJoints[l.joint.id] = true
					joints[#joints + 1] = l.joint
				end
			end
		end
	end
	return bodies, joints
end

function SD.runTimers()
	for _, callback in ipairs( SD.tickHandlers ) do
		local ok, err = pcall( callback )
		if not ok then
			SD.log( "tick error: " .. tostring( err ) )
		end
	end
	for i = #SD.timers, 1, -1 do
		local timer = SD.timers[i]
		timer.ticks = timer.ticks - 1
		if timer.ticks <= 0 then
			table.remove( SD.timers, i )
			local ok, err = pcall( timer.callback )
			if not ok then
				SD.log( "timer error: " .. tostring( err ) )
			end
		end
	end
end

-- Va chercher les ordres en attente dans la DLL (appelé à chaque tick du jeu)
-- side = "server" : on les traite tout de suite ; "client" : on les envoie au serveur
function SD.pump( game, side )
	for _ = 1, 8 do
		local conn, line = SD_NATIVE_POLL()
		if not conn then
			return
		end
		if side == "server" then
			SD.handleRemote( game, conn, line )
		elseif SD.isGuest() then
			-- Invité : son ScrapDeck parle à son jeu, qui passe les demandes au jeu de l'hôte (_guests.lua)
			SD.guestRemote( game, conn, line )
		else
			game.network:sendToServer( "sv_sd_remote", { conn = conn, line = line } )
		end
	end
end

function SD.start()
	SD.log( "starting (trigger: " .. tostring( SD_TRIGGER ) .. ", " .. #SD.order .. " commands)" )

	-- Le jeu relance bindChatCommands à chaque arrivée de joueur : on s'y accroche
	-- pour que nos commandes soient toujours réenregistrées en même temps que les siennes.
	-- (En Créatif et en Défis, le jeu enregistre ses commandes dans client_onCreate : on refait les
	-- nôtres un peu après, voir le tick client plus bas.)
	SD.wrapGame( "bindChatCommands", function( original, self, ... )
		local results = pack( original( self, ... ) )
		local ok, err = pcall( SD.bindAll )
		if not ok then
			SD.log( "bindAll error: " .. tostring( err ) )
		end
		return unpack( results, 1, results.n )
	end )

	-- Le jeu appelle cette fonction quand on tape une de nos commandes
	function SD.Game.cl_sd_onChatCommand( self, params )
		local def = SD.commands[params[1]]
		if not def or not def.client then
			return
		end
		local args = {}
		for i = 2, 16 do
			args[i - 1] = params[i]
		end
		-- Invité : les réglages de son écran (et No clip…) se font dans son propre jeu
		if SD.isGuest() and ( def.guest == "free" or def.guest == "local" ) and def.remote then
			local allowed, why = SD.guestLocalAllowed( def )
			if not allowed then
				SD.chat( "#ff5555" .. why )
				return
			end
			local ok, result = pcall( def.remote, self, args, sm.localPlayer.getPlayer() )
			SD.chat( ok and tostring( result or "done" ) or ( "#ff5555" .. params[1] .. " failed, see ScrapDeck.log" ) )
			if not ok then
				SD.log( "error in " .. params[1] .. " (guest): " .. tostring( result ) )
			end
			return
		end
		local ok, err = pcall( def.client, self, args )
		if not ok then
			SD.log( "error in " .. params[1] .. " (client): " .. tostring( err ) )
			SD.chat( "#ff5555" .. params[1] .. " failed, see ScrapDeck.log" )
		end
	end

	-- Côté serveur : pour l'hôte, et pour un invité qui a ScrapDeck s'il en a le droit (_guests.lua)
	function SD.Game.sv_sd_call( self, data, caller )
		if not caller or type( data ) ~= "table" then
			return
		end
		local def = SD.commands[data.name]
		if not def or not def.server then
			return
		end
		local allowed, why = SD.allowed( caller, def )
		if not allowed then
			self.network:sendToClient( caller, "cl_sd_reply", "#ff5555" .. why )
			return
		end
		if not SD.isHostPlayer( caller ) and not def.quiet then
			SD.notifyUse( caller, string.sub( data.name, 2 ) .. " (chat)", "" )
		end
		if def.async then
			local ok, err = pcall( def.server, self, data.args or {}, caller, function( text )
				self.network:sendToClient( caller, "cl_sd_reply", tostring( text ) )
			end )
			if not ok then
				SD.log( "error in " .. tostring( data.name ) .. " (server): " .. tostring( err ) )
			end
			return
		end
		local ok, result = pcall( def.server, self, data.args or {}, caller )
		if not ok then
			SD.log( "error in " .. tostring( data.name ) .. " (server): " .. tostring( result ) )
			result = "#ff5555" .. tostring( data.name ) .. " failed, see ScrapDeck.log"
		end
		if type( result ) == "string" then
			self.network:sendToClient( caller, "cl_sd_reply", result )
		end
	end

	function SD.Game.cl_sd_reply( self, text )
		SD.chat( text )
	end

	-- Quand la partie se ferme, on demande à la DLL de se rebrancher pour la partie suivante
	-- (La DLL le détecte aussi toute seule : plus aucun tick depuis 3 s.)
	local function wrapRearm( callbackName )
		SD.wrapGame( callbackName, function( original, self, ... )
			if not SD.rearmed and SD_NATIVE_REARM then
				SD.rearmed = true
				SD.log( callbackName .. ": asking the DLL to hook again" )
				SD_NATIVE_REARM()
			end
			return original( self, ... )
		end )
	end
	wrapRearm( "server_onDestroy" )
	wrapRearm( "server_onUnload" )
	wrapRearm( "client_onDestroy" )

	-- Ordres de l'application : on s'accroche aux ticks du jeu pour aller les chercher.
	-- Normalement c'est le tick serveur qui s'en charge ; si on ne le voit pas passer,
	-- le tick client prend le relais et transmet au serveur.
	function SD.Game.sv_sd_remote( self, data, caller )
		local host = sm.player.getHostPlayer()
		if not caller or not host or caller.id ~= host.id or type( data ) ~= "table" then
			return
		end
		SD.handleRemote( self, data.conn, tostring( data.line ) )
	end

	local clientTicks = 0
	local function wrapTick( callbackName, side )
		if not SD_NATIVE_POLL then
			return 0
		end
		local seen = false
		local count = SD.wrapGame( callbackName, function( original, self, ... )
			if not seen then
				seen = true
				SD.log( "remote: first " .. callbackName )
			end
			local now = SD.clock()
			if side == "server" then
				SD.lastServerTick = now
				SD.runTimers()
			else
				-- Créatif / Défis : nos commandes de chat sont réenregistrées après celles du jeu
				clientTicks = clientTicks + 1
				if clientTicks == 20 and SD.mode ~= "survival" then
					pcall( SD.bindAll )
				end
				for _, callback in ipairs( SD.clientTickHandlers ) do
					local ok, err = pcall( callback, self )
					if not ok then
						SD.log( "client tick error: " .. tostring( err ) )
					end
				end
			end
			if side == "server" or now - ( SD.lastServerTick or 0 ) > 1 then
				local ok, err = pcall( SD.pump, self, side )
				if not ok then
					SD.log( "remote: pump error (" .. side .. "): " .. tostring( err ) )
				end
			end
			return original( self, ... )
		end )
		if count == 0 then
			SD.log( "remote: cannot hook " .. callbackName )
		end
		return count
	end
	wrapTick( "server_onFixedUpdate", "server" )
	-- Les Défis n'ont pas de client_onFixedUpdate : on prend alors client_onUpdate (à chaque image)
	if wrapTick( "client_onFixedUpdate", "client" ) == 0 then
		wrapTick( "client_onUpdate", "client" )
	end

	-- Nos méthodes (fichiers de fonctions + ci-dessus) dans les classes de jeu
	SD.log( string.format( "game methods: %d added to %d game class(es) (%s)", SD.installGameMethods(), #SD.gameClasses, tostring( SD_GAME_CLASS ) ) )

	-- Essai : enregistrer les commandes tout de suite, sans attendre le jeu
	local ok, err = pcall( SD.bindAll )
	SD.log( "immediate bind: " .. ( ok and "ok" or ( "failed: " .. tostring( err ) ) ) )
end
