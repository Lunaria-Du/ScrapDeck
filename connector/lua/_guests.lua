-- SPDX-License-Identifier: GPL-3.0-or-later
-- Mode invité : un joueur qui a lui aussi ScrapDeck rejoint la partie d'un hôte qui a ScrapDeck.
-- (Chargé juste après _core.lua, avant les fonctions.)
--
-- Chez l'invité, nos scripts tournent seulement « côté client » : le serveur, c'est le jeu de l'hôte.
--  1. Le jeu de l'invité se présente au jeu de l'hôte ("hello"). Si l'hôte a ScrapDeck, il répond avec son
--     nom et le niveau accordé à cet invité ; sinon, pas de réponse (après 3 essais : « pas de ScrapDeck »).
--  2. Chez l'hôte, un invité inconnu est signalé à son application ScrapDeck, qui demande « Allow / Block ».
--     Les niveaux sont retenus par nom de joueur (le jeu ne donne pas l'identifiant Steam aux scripts) :
--     "none" (bloqué), "self" (Self only : sur lui-même), "all" (Everything). Inconnu = bloqué en attendant.
--  3. Les demandes du ScrapDeck de l'invité passent par son jeu, puis par le réseau du jeu jusqu'à l'hôte,
--     qui vérifie le niveau puis lance la commande sur l'invité (player = l'invité). C'est le jeu qui dit qui
--     envoie une demande : un invité ne peut pas se faire passer pour un autre joueur.
--     Les réglages de son écran (guest = "free"/"local", voir SD.simple) restent dans son propre jeu.
--  4. Chaque usage par un invité est signalé à l'application de l'hôte (une ligne dans son journal).
--
-- Messages vers l'application (la DLL les envoie à toutes les applications connectées) :
--   "*guest ok ask|<id>|<nom>"                       : un invité inconnu a ScrapDeck, il attend une réponse
--   "*guest ok used|<nom>|<ordre>|<ok/err>|<texte>"  : un invité a utilisé une fonction

local RANK = { none = 0, self = 1, all = 2 }

local function clean( text )
	return ( tostring( text or "" ):gsub( "[|;\r\n]", " " ) )
end

-- Vrai dans le jeu d'un invité (pas l'hôte)
function SD.isGuest()
	return sm.isHost == false
end

function SD.isHostPlayer( player )
	local host = sm.player.getHostPlayer()
	return player ~= nil and host ~= nil and player.id == host.id
end

-- Envoie un message à l'application (voir plus haut)
function SD.event( kind, text )
	if SD_NATIVE_REPLY then
		SD_NATIVE_REPLY( -1, "*" .. kind .. " ok " .. tostring( text ) )
	end
end

-- ===========================================================================
-- Chez l'hôte
-- ===========================================================================
SD.levels = {}        -- nom du joueur -> "none" | "self" | "all" (envoyé par l'application de l'hôte)
SD.guestsSeen = {}    -- id du joueur -> { player, name } : invités qui ont ScrapDeck

-- "host", "none", "self", "all", ou "ask" (pas encore de réponse de l'hôte)
function SD.levelOf( player )
	if SD.isHostPlayer( player ) then
		return "host"
	end
	return SD.levels[clean( player.name )] or "ask"   -- (nom tel que l'application le reçoit : sans | ni ;)
end

-- Ce joueur peut-il lancer cette commande ? Renvoie true, ou false et la raison (en anglais, pour lui).
function SD.allowed( player, def )
	if SD.isHostPlayer( player ) then
		return true
	end
	local need = def and def.guest
	if need == "read" then
		return true
	end
	if need ~= "self" and need ~= "all" then
		return false, "Only the host can use this"
	end
	local level = SD.levelOf( player )
	if level == "ask" then
		return false, "Waiting for the host to allow ScrapDeck"
	end
	if ( RANK[level] or 0 ) < RANK[need] then
		return false, level == "none" and "The host blocked ScrapDeck for you" or "The host only allows actions on yourself"
	end
	return true
end

function SD.notifyUse( player, order, result )
	local text = tostring( result or "" )
	local failed = string.sub( text, 1, 7 ) == "#ff5555"
	if failed then
		text = string.sub( text, 8 )
	end
	SD.log( "guest " .. tostring( player.name ) .. ": " .. order .. " -> " .. text )
	SD.event( "guest", "used|" .. clean( player.name ) .. "|" .. clean( order ) .. "|" .. ( failed and "err" or "ok" ) .. "|" .. clean( text ) )
end

local function hostName()
	local host = sm.player.getHostPlayer()
	return host and tostring( host.name ) or "host"
end

local function sendState( game, player )
	game.network:sendToClient( player, "cl_sd_guestState", { host = hostName(), level = SD.levelOf( player ) } )
end

-- Le jeu d'un invité nous parle
function SD.Game.sv_sd_guest( self, data, caller )
	if not caller or type( data ) ~= "table" or SD.isHostPlayer( caller ) then
		return
	end
	if not SD.guestsSeen[caller.id] then
		SD.guestsSeen[caller.id] = { player = caller, name = tostring( caller.name ) }
		local level = SD.levelOf( caller )
		SD.log( "guest: " .. tostring( caller.name ) .. " has ScrapDeck (" .. level .. ")" )
		if level == "ask" then
			SD.event( "guest", "ask|" .. caller.id .. "|" .. clean( caller.name ) )
		end
	end
	if data.kind == "hello" then
		sendState( self, caller )
		return
	end
	if data.kind ~= "order" then
		return
	end
	local token = data.token
	local function answer( text )
		self.network:sendToClient( caller, "cl_sd_guestReply", { token = token, text = tostring( text or "done" ) } )
	end
	local name, rest = string.match( tostring( data.line or "" ), "^(%S+)%s*(.*)$" )
	local def = name and SD.commands["/" .. name]
	if not def or not def.remote then
		return answer( "#ff5555Unknown command: " .. tostring( name ) )
	end
	local allowed, why = SD.allowed( caller, def )
	if not allowed then
		return answer( "#ff5555" .. why )
	end
	local args = {}
	for word in string.gmatch( rest, "%S+" ) do
		args[#args + 1] = word
	end
	local function reply( result )
		answer( result )
		if not def.quiet then
			SD.notifyUse( caller, name .. ( rest ~= "" and ( " " .. rest ) or "" ), result )
		end
	end
	local ok, result = pcall( def.remote, self, args, caller, def.async and reply or nil )
	if not ok then
		SD.log( "error in " .. name .. " (guest " .. tostring( caller.name ) .. "): " .. tostring( result ) )
		return reply( "#ff5555" .. tostring( result ) )
	end
	if not def.async then
		reply( result )
	end
end

-- Invités qui ont ScrapDeck et sont encore là : "<id>|<nom>|<niveau>;..."
local function guestList()
	local present = {}
	for _, player in ipairs( sm.player.getAllPlayers() ) do
		present[player.id] = true
	end
	local parts = {}
	for id, guest in pairs( SD.guestsSeen ) do
		if present[id] then
			parts[#parts + 1] = id .. "|" .. clean( guest.name ) .. "|" .. SD.levelOf( guest.player )
		else
			SD.guestsSeen[id] = nil   -- parti : il se représentera s'il revient
		end
	end
	return table.concat( parts, ";" )
end

-- Application de l'hôte : "guests" (la liste) ou "guests set <nom>=<niveau> ..." (tous les niveaux retenus ;
-- le nom est encodé comme dans une adresse web, %20 pour un espace). Les invités présents sont prévenus.
local function decode( text )
	return ( string.gsub( text, "%%(%x%x)", function( hex ) return string.char( tonumber( hex, 16 ) ) end ) )
end

SD.register( {
	name = "/guests",
	chat = false,
	remote = function( game, args )
		if args[1] == "set" then
			local levels = {}
			for i = 2, #args do
				local name, level = string.match( args[i], "^(.+)=(%a+)$" )
				if name and RANK[level] then
					levels[decode( name )] = level
				end
			end
			SD.levels = levels
			for _, guest in pairs( SD.guestsSeen ) do
				if sm.exists( guest.player ) then
					pcall( sendState, game, guest.player )
				end
			end
		end
		return guestList()
	end
} )

-- "role" : "host" chez l'hôte (chez un invité, la réponse vient de SD.guestRemote)
SD.register( {
	name = "/role",
	chat = false,
	remote = function()
		return "host"
	end
} )

-- ===========================================================================
-- Chez l'invité
-- ===========================================================================
SD.guest = {
	state = "starting",   -- "starting", "waiting" (présenté, pas de réponse), "ok" (l'hôte a répondu), "nohost"
	host = nil,           -- nom de l'hôte
	level = nil,          -- niveau accordé par l'hôte
	pending = {},         -- demandes envoyées à l'hôte : jeton -> { reply, time }
	nextToken = 0,
	hellos = 0,
	ticks = 0,
}
local HELLO_TICKS = { 80, 400, 1200 }   -- présentations : ~2 s, 10 s et 30 s après le chargement
local GIVE_UP_TICKS = 1600              -- sans réponse à ce moment : l'hôte n'a pas ScrapDeck
local ANSWER_SECONDS = 20

-- Une fonction "local" (No clip…) est-elle permise par l'hôte ?
function SD.guestLocalAllowed( def )
	if def.guest == "free" then
		return true
	end
	local g = SD.guest
	if g.state ~= "ok" then
		return false, g.state == "nohost" and "The host does not have ScrapDeck" or "Waiting for the host's game"
	end
	if ( RANK[g.level] or 0 ) < RANK.self then
		return false, g.level == "none" and "The host blocked ScrapDeck for you" or "Waiting for the host to allow ScrapDeck"
	end
	return true
end

-- Coupe les fonctions "local" allumées si l'hôte ne les permet plus
local function enforceLocal( game )
	for _, toggle in ipairs( SD.toggles ) do
		local def = SD.commands[toggle.name]
		if def and def.guest == "local" and not SD.guestLocalAllowed( def ) and toggle.set then
			local ok, on = pcall( toggle.get )
			if ok and on then
				pcall( toggle.set, game, false, {} )
				SD.log( "guest: " .. toggle.name .. " turned off (not allowed by the host)" )
			end
		end
	end
end

function SD.Game.cl_sd_guestState( self, data )
	if not SD.isGuest() or type( data ) ~= "table" then
		return
	end
	local g = SD.guest
	local changed = g.state ~= "ok" or g.level ~= data.level
	g.state = "ok"
	g.host = tostring( data.host or "host" )
	g.level = tostring( data.level or "ask" )
	if changed then
		SD.log( "guest: in " .. g.host .. "'s game, level " .. g.level )
	end
	enforceLocal( self )
end

function SD.Game.cl_sd_guestReply( self, data )
	if type( data ) ~= "table" then
		return
	end
	local wait = SD.guest.pending[data.token]
	if wait then
		SD.guest.pending[data.token] = nil
		wait.reply( data.text )
	end
end

-- Présentations à l'hôte et demandes restées sans réponse
SD.everyClientTick( function( game )
	if not SD.isGuest() then
		return
	end
	local g = SD.guest
	g.ticks = g.ticks + 1
	if g.state ~= "ok" then
		if HELLO_TICKS[g.hellos + 1] and g.ticks >= HELLO_TICKS[g.hellos + 1] then
			g.hellos = g.hellos + 1
			g.state = "waiting"
			SD.log( "guest: hello to the host's game (" .. g.hellos .. ")" )
			game.network:sendToServer( "sv_sd_guest", { kind = "hello" } )
		elseif g.ticks == GIVE_UP_TICKS then
			g.state = "nohost"
			SD.log( "guest: no answer, the host does not seem to have ScrapDeck" )
		end
	end
	if g.ticks % 40 == 0 then
		local now = SD.clock()
		for token, wait in pairs( g.pending ) do
			if now - wait.time > ANSWER_SECONDS then
				g.pending[token] = nil
				wait.reply( "#ff5555The host's game did not answer" )
			end
		end
	end
end )

-- État des interrupteurs de ce jeu (pour "state" chez l'invité) : "nom=0/1" des fonctions free/local
local function localStates()
	local states = {}
	for _, toggle in ipairs( SD.toggles ) do
		local def = SD.commands[toggle.name]
		if def and ( def.guest == "free" or def.guest == "local" ) then
			local ok, on = pcall( toggle.get )
			states[string.sub( toggle.name, 2 )] = ( ok and on ) and "1" or "0"
		end
	end
	return states
end

local function roleText()
	local g = SD.guest
	return "guest|" .. g.state .. "|" .. clean( g.host or "" ) .. "|" .. ( g.level or "" )
end

-- Un ordre du ScrapDeck de l'invité. line = "<id> <commande> [arguments...]"
function SD.guestRemote( game, conn, line )
	local id, name, rest = string.match( line, "^(%S+)%s+(%S+)%s*(.*)$" )
	if not id then
		return
	end
	local function reply( result )
		result = tostring( result or "done" )
		if string.sub( result, 1, 7 ) == "#ff5555" then
			SD_NATIVE_REPLY( conn, id .. " err " .. string.sub( result, 8 ) )
		else
			SD_NATIVE_REPLY( conn, id .. " ok " .. result )
		end
	end
	if name == "role" then
		return reply( roleText() )
	end
	local def = SD.commands["/" .. name]
	if not def or not def.remote then
		return reply( "#ff5555unknown command: " .. name )
	end
	local g = SD.guest
	local args = {}
	for word in string.gmatch( rest, "%S+" ) do
		args[#args + 1] = word
	end

	-- Dans le jeu de l'invité lui-même
	if def.guest == "free" or def.guest == "local" then
		local allowed, why = SD.guestLocalAllowed( def )
		if not allowed then
			return reply( "#ff5555" .. why )
		end
		local ok, result = pcall( def.remote, game, args, sm.localPlayer.getPlayer() )
		if not ok then
			SD.log( "error in " .. name .. " (guest): " .. tostring( result ) )
			return reply( "#ff5555" .. tostring( result ) )
		end
		return reply( result )
	end

	-- "state" : ses interrupteurs à lui ; ceux de l'hôte s'il a ScrapDeck
	local mine = name == "state" and localStates() or nil
	local function merged( text )
		local parts = {}
		for entry in string.gmatch( tostring( text or "" ), "%S+" ) do
			local key = string.match( entry, "^([^=]+)=" )
			if key and not mine[key] then
				parts[#parts + 1] = entry
			end
		end
		for key, value in pairs( mine ) do
			parts[#parts + 1] = key .. "=" .. value
		end
		return table.concat( parts, " " )
	end
	if g.state ~= "ok" then
		if mine then
			return reply( merged( "" ) )
		end
		return reply( "#ff5555" .. ( g.state == "nohost" and "The host does not have ScrapDeck" or "Waiting for the host's game" ) )
	end
	if not def.guest then
		return reply( "#ff5555Only the host can use this" )
	end

	-- Chez l'hôte : son jeu vérifie le niveau et répond
	g.nextToken = g.nextToken + 1
	g.pending[g.nextToken] = {
		time = SD.clock(),
		reply = function( text )
			if mine and string.sub( tostring( text ), 1, 7 ) ~= "#ff5555" then
				return reply( merged( text ) )
			end
			reply( text )
		end
	}
	game.network:sendToServer( "sv_sd_guest", { kind = "order", token = g.nextToken, line = name .. " " .. rest } )
end
