-- SPDX-License-Identifier: GPL-3.0-or-later
-- Bulk paint (refait de zéro le 15/11, à la demande de l'auteur) : repeindre une partie ou toute une création.
-- Interrupteur par joueur (l'hôte, ou un invité qui a ScrapDeck, niveau « Everything »). Allumé : quand le joueur
-- peint un bloc, une pièce ou un roulement au pistolet, le reste suit tout de suite, selon le mode :
--   section      : tout ce qui est soudé à la pièce peinte, sans franchir roulements, pistons, ressorts (= un
--                  « corps » du jeu : le cube d'un côté du roulement, la barre de l'autre)
--   block        : tout ce qui est du même type (même objet) dans TOUTE la création, roulements franchis
--   colour       : tout ce qui avait la même couleur, quel que soit le type, dans toute la création
--   block+colour : même type ET même couleur d'avant, dans toute la création
--   all          : toute la création
-- Roulements, pistons, ressorts (« joints ») : suivent en mode all ; en block / colour / block+colour quand c'est
-- un joint qu'on a peint (ou, pour colour, qu'ils avaient la couleur) ; jamais en section.
-- Undo (« paintundo ») : remet les couleurs d'avant le dernier Bulk paint du joueur (la peinture est gratuite
-- dans le jeu, rien à rendre).
--
-- Comment on sait qu'on a peint : le jeu ne prévient pas les scripts. Quand le joueur tient le pistolet, son jeu
-- signale 20 fois par seconde au serveur ce qu'il vise ; si la couleur à cet ENDROIT a changé, c'est un coup de
-- pistolet. Par endroit (point visé, dans le repère de la création) et non par pièce : peindre un seul cube d'un
-- bloc plus long découpe ce bloc, et le cube peint devient une toute nouvelle pièce.
--   "bulkpaint [on|off] [mode]"   "paintundo"   et dans le chat "/paint <mode> [couleur]" (peint ce qu'on vise)

local MODES = { section = true, block = true, colour = true, ["block+colour"] = true, all = true }
local MODE_ALIASES = { color = "colour", ["block+color"] = "block+colour", blockcolour = "block+colour", blocks = "block" }
local paintModes = {}         -- serveur : id du joueur -> mode (absent = éteint)
local clientMode = nil        -- dans le jeu de chaque joueur : son propre mode (nil = éteint)
local seenColors = {}         -- couleur vue à chaque endroit visé
local undoSteps = {}          -- id du joueur -> { items = { { thing, color } }, count }
local paintTicks = 0

local function normalizeMode( text )
	local mode = string.lower( tostring( text or "" ) )
	mode = MODE_ALIASES[mode] or mode
	return MODES[mode] and mode or nil
end

local function uuidOf( thing )
	local ok, value = pcall( function() return thing.uuid or thing.shapeUuid end )
	return ok and tostring( value ) or ""
end
local function colorOf( thing )
	local ok, value = pcall( function() return thing.color end )
	return ok and value or nil
end
local function setColorOf( thing, color )
	return pcall( thing.setColor, thing, color )
end

-- Ce qui doit suivre : { thing, color d'avant }, d'après la pièce (ou le joint) peinte, sa couleur d'avant et le mode
local function collect( target, targetIsJoint, oldColor, mode )
	local body = targetIsJoint and ( target.shapeA and target.shapeA.body ) or target.body
	if not body then
		return {}
	end
	local bodies, joints = { body }, {}
	if mode ~= "section" then
		bodies, joints = SD.creationBodies( body )
	end
	local uuid = uuidOf( target )
	local function wanted( thing, isJoint )
		if mode == "all" then
			return true
		elseif mode == "section" then
			return not isJoint
		end
		local sameType = uuidOf( thing ) == uuid
		local sameColor = oldColor ~= nil and colorOf( thing ) == oldColor
		if mode == "block" then
			return sameType
		elseif mode == "colour" then
			return sameColor
		end
		return sameType and sameColor
	end
	local items = {}
	-- Tous les joints posés sur les pièces de ces corps, même ceux qui ne portent rien (le 15/11, un roulement
	-- seul n'était jamais peint : SD.creationBodies ne connaît que les joints qui relient deux pièces)
	local seenJoint = {}
	for _, joint in ipairs( joints ) do
		seenJoint[joint.id] = true
	end
	for _, b in ipairs( bodies ) do
		for _, shape in ipairs( b:getShapes() ) do
			if wanted( shape, false ) then
				items[#items + 1] = { thing = shape, color = colorOf( shape ) }
			end
			local okJ, list = pcall( shape.getJoints, shape )
			for _, joint in ipairs( okJ and list or {} ) do
				if sm.exists( joint ) and not seenJoint[joint.id] then
					seenJoint[joint.id] = true
					joints[#joints + 1] = joint
				end
			end
		end
	end
	for _, joint in ipairs( joints ) do
		if wanted( joint, true ) then
			items[#items + 1] = { thing = joint, color = colorOf( joint ) }
		end
	end
	return items
end

-- Affichage (15/11) : les PIÈCES repeintes par script s'affichent tout de suite, mais pas les BLOCS, et seulement
-- chez l'HÔTE (l'ami, lui, voit tout juste). Chez l'hôte, le jeu et le serveur partagent les mêmes pièces en
-- mémoire : la couleur change bien, mais le dessin des blocs n'est jamais refait (chez l'ami, il est refait en
-- recevant la mise à jour par le réseau). Ni poser un bloc à côté, ni bouger la création ne le refont ; un bloc
-- tout NEUF, lui, est dessiné avec sa couleur.
-- Donc, pour chaque bloc repeint : on crée un bloc neuf identique au même endroit (même matière, même taille,
-- forcé : il recouvre l'ancien), on lui donne la couleur, puis on retire l'ancien. La création ne se sépare
-- jamais (le neuf est là avant que l'ancien parte). Les blocs qui touchent un roulement, un piston… (posé dessus ou
-- qui les porte) ne sont pas remplacés (le joint serait détaché) : voir reshapeBlock.
-- Les pièces remplacées sont mises à jour dans la liste d'annulation. Journal : « bulk paint: replaced … ».
local ownColors = {}   -- id d'une pièce -> couleur qu'on vient de lui donner (pour ne pas se redéclencher)
-- Partagé avec mirrorbuild.lua (Construire en miroir) : pièces remplacées (ancien id -> nouvelle pièce) et pièces
-- ajoutées pour le redessin (id -> true), pour que le miroir n'y voie pas des pièces posées ou retirées par le joueur
SD.replacedShapes = SD.replacedShapes or {}
SD.internalShapes = SD.internalShapes or {}
function SD.markOwnColor( id, color )
	ownColors[id] = color
end

local function isBlockShape( thing )
	local ok, value = pcall( function() return thing.isBlock end )
	return ok and value == true
end

-- Pièce -> joints qui la touchent (posés dessus, ou dont elle est la pièce portée), pour tous les corps des pièces
-- données. (Le 15/11, seuls les joints posés dessus étaient vus : un bloc PORTÉ par un roulement était remplacé, et
-- le roulement le lâchait.)
local function jointMap( items )
	local map, bodies = {}, {}
	for _, item in ipairs( items ) do
		local ok, body = pcall( function() return item.thing.body end )
		if ok and body and sm.exists( body ) then
			bodies[body.id] = body
		end
	end
	local function add( shape, joint )
		if shape and sm.exists( shape ) then
			map[shape.id] = map[shape.id] or {}
			table.insert( map[shape.id], joint )
		end
	end
	local okAll, all = pcall( sm.body.getAllBodies )
	for _, body in ipairs( okAll and all or {} ) do
		for _, shape in ipairs( body:getShapes() ) do
			local okJ, list = pcall( shape.getJoints, shape )
			for _, joint in ipairs( okJ and list or {} ) do
				local okA, a = pcall( function() return joint.shapeA end )
				local okB, b = pcall( function() return joint.shapeB end )
				if ( okA and a and bodies[a.body.id] ) or ( okB and b and bodies[b.body.id] ) then
					add( okA and a or nil, joint )
					add( okB and b or nil, joint )
				end
			end
		end
	end
	return map
end

-- Bloc qui touche des joints : on ne peut pas le remplacer (le joint serait détaché). Essai : s'il fait plus d'une
-- case, on retire la case de coin la plus loin des joints (jamais coupé en deux : c'est un coin), puis on la remet
-- aussitôt (bloc neuf d'une case, même matière, même couleur). Le bloc d'origine change de forme : le jeu le
-- redessine, avec sa nouvelle couleur. Si un joint est à moins de 0,4 m de tous les coins : on ne touche à rien.
local function reshapeBlock( shape, joints, color )
	local okBox, bb = pcall( function() return shape.localRotation * shape:getBoundingBox() * 4 end )
	local okPos, localPos = pcall( function() return shape.localPosition end )
	if not ( okBox and okPos and bb and localPos ) then
		return false, "no size"
	end
	local lo = localPos + sm.vec3.min( bb, sm.vec3.zero() )
	local size = bb:abs()
	local sx, sy, sz = math.floor( size.x + 0.5 ), math.floor( size.y + 0.5 ), math.floor( size.z + 0.5 )
	if sx * sy * sz < 2 then
		return false, "single cell"
	end
	local x0, y0, z0 = math.floor( lo.x + 0.5 ), math.floor( lo.y + 0.5 ), math.floor( lo.z + 0.5 )
	local body = shape.body
	local best, bestDist = nil, -1
	for _, cx in ipairs( { x0, x0 + sx - 1 } ) do
		for _, cy in ipairs( { y0, y0 + sy - 1 } ) do
			for _, cz in ipairs( { z0, z0 + sz - 1 } ) do
				local cell = sm.vec3.new( cx, cy, cz )
				local world = body:transformPoint( ( cell + sm.vec3.new( 0.5, 0.5, 0.5 ) ) * 0.25 )
				local nearest = math.huge
				for _, joint in ipairs( joints ) do
					local okW, jw = pcall( function() return joint.worldPosition end )
					if okW and jw then
						nearest = math.min( nearest, ( jw - world ):length() )
					end
				end
				if nearest > bestDist then
					best, bestDist = cell, nearest
				end
			end
		end
	end
	if not best or bestDist < 0.4 then
		return false, "a joint is next to every corner"
	end
	local okGone, err = pcall( shape.destroyBlock, shape, best, sm.vec3.new( 1, 1, 1 ) )
	if not okGone then
		return false, tostring( err )
	end
	local okNew, new = pcall( body.createBlock, body, shape.uuid, sm.vec3.new( 1, 1, 1 ), best, true )
	if okNew and new and sm.exists( new ) then
		pcall( new.setColor, new, color )
		ownColors[new.id] = color
		SD.internalShapes[new.id] = true
	end
	return true
end

-- Remplace un bloc par un bloc neuf identique de la couleur voulue ; renvoie le neuf, ou nil
local function replaceBlock( shape, color )
	local body = shape.body
	local okBox, bb = pcall( function() return shape.localRotation * shape:getBoundingBox() * 4 end )
	local okPos, localPos = pcall( function() return shape.localPosition end )
	if not ( okBox and okPos and bb and localPos ) then
		return nil, "no size"
	end
	local pos = localPos + sm.vec3.min( bb, sm.vec3.zero() )
	local size = bb:abs()
	size = sm.vec3.new( math.floor( size.x + 0.5 ), math.floor( size.y + 0.5 ), math.floor( size.z + 0.5 ) )
	pos = sm.vec3.new( math.floor( pos.x + 0.5 ), math.floor( pos.y + 0.5 ), math.floor( pos.z + 0.5 ) )
	local okNew, new = pcall( body.createBlock, body, shape.uuid, size, pos, true )
	if not okNew then
		return nil, tostring( new )
	end
	if not new or not sm.exists( new ) then
		-- Certaines versions ne renvoient pas la pièce : on la cherche au même endroit
		new = nil
		for _, other in ipairs( body:getShapes() ) do
			if other ~= shape and other.isBlock and other.uuid == shape.uuid and other.localPosition == shape.localPosition then
				new = other
				break
			end
		end
	end
	if not new then
		return nil, "the new block was not found"
	end
	pcall( new.setColor, new, color )
	pcall( shape.destroyShape, shape, 0 )
	return new
end

-- items : { { thing, color } } ; les blocs repeints sont remplacés, et la liste pointe ensuite vers les neufs
-- (aussi utilisé par mirrorbuild.lua : SD.refreshBlocks)
local function refreshBlocks( items )
	local replaced, kept, failed, lastError = 0, 0, 0, nil
	local reshapedCount, keptWhy = 0, nil
	local map = jointMap( items )
	for _, item in ipairs( items ) do
		local shape = item.thing
		if sm.exists( shape ) and isBlockShape( shape ) then
			local joints = map[shape.id]
			if joints and #joints > 0 then
				local okShape, reshaped, why = pcall( reshapeBlock, shape, joints, shape.color )
				if okShape and reshaped then
					reshapedCount = reshapedCount + 1
				else
					kept = kept + 1
					keptWhy = okShape and why or tostring( reshaped )
				end
			else
				local color = shape.color
				local oldId = shape.id
				local new, err = replaceBlock( shape, color )
				if new then
					SD.replacedShapes[oldId] = new
					item.thing = new
					ownColors[new.id] = color
					replaced = replaced + 1
				else
					failed = failed + 1
					lastError = err
				end
			end
		end
	end
	if replaced + kept + failed + reshapedCount > 0 then
		SD.log( string.format( "bulk paint: replaced %d block(s), reshaped %d block(s) with joints, %d kept%s, %d failed%s",
			replaced, reshapedCount, kept, keptWhy and ( " (" .. keptWhy .. ")" ) or "", failed, lastError and ( " (" .. lastError .. ")" ) or "" ) )
	end
end

SD.refreshBlocks = function( items ) return refreshBlocks( items ) end

-- Peint (dans le script du monde) ; garde de quoi annuler pour ce joueur
local function applyPaint( player, target, targetIsJoint, oldColor, newColor, mode, done )
	local world = targetIsJoint and target.shapeA and target.shapeA.body:getWorld() or target.body:getWorld()
	return SD.inWorld( world, function()
		local items = collect( target, targetIsJoint, oldColor, mode )
		local count = 0
		for _, item in ipairs( items ) do
			if sm.exists( item.thing ) and setColorOf( item.thing, newColor ) then
				count = count + 1
			end
		end
		if player and count > 0 then
			undoSteps[player.id] = { items = items, count = count }
		end
		for _, item in ipairs( items ) do
			if sm.exists( item.thing ) then
				ownColors[item.thing.id] = newColor
			end
		end
		if count > 0 then
			refreshBlocks( items )
		end
		if done then
			done( count )
		end
	end )
end

function SD.Game.cl_sd_paintMode( self, mode )
	clientMode = mode ~= "off" and mode or nil
end

-- Côté client du joueur : que vise-t-il avec le pistolet à peinture ?
SD.everyClientTick( function( game )
	if not clientMode then
		return
	end
	paintTicks = paintTicks + 1
	if paintTicks % 2 ~= 0 or sm.localPlayer.getActiveItem() ~= ITEMS.tool_paint then
		return
	end
	local hit, result = sm.localPlayer.getRaycast( 15 )
	if hit and result.type == "body" then
		game.network:sendToServer( "sv_sd_paintSeen", { shape = result:getShape(), point = result.pointWorld, normal = result.normalWorld } )
	elseif hit and result.type == "joint" then
		game.network:sendToServer( "sv_sd_paintSeen", { joint = result:getJoint() } )
	end
end )

function SD.Game.sv_sd_paintSeen( self, data, caller )
	local mode = caller and paintModes[caller.id]
	if not mode or type( data ) ~= "table" or not SD.allowed( caller, SD.commands["/bulkpaint"] ) then
		return
	end
	local target, isJoint = data.shape, false
	local key
	if data.joint then
		target, isJoint = data.joint, true
		key = "joint" .. tostring( target.id )
	elseif target then
		key = "shape" .. tostring( target.id )
	end
	if not target or not sm.exists( target ) then
		return
	end
	if not isJoint and data.point and data.normal then
		-- L'endroit visé, dans le repère du corps (un peu à l'intérieur de la surface), arrondi au cube de 0,25 m
		local ok, localPoint = pcall( function()
			local body = target.body
			return sm.quat.inverse( body.worldRotation ) * ( data.point - data.normal * 0.05 - body.worldPosition )
		end )
		if ok and localPoint then
			key = string.format( "%d:%d:%d:%d", target.body.id, math.floor( localPoint.x * 4 ), math.floor( localPoint.y * 4 ), math.floor( localPoint.z * 4 ) )
		end
	end
	local now = colorOf( target )
	local before = seenColors[key]
	seenColors[key] = now
	if before == nil or now == nil or before == now then
		return
	end
	-- Une couleur qu'on vient de donner nous-mêmes (Bulk paint, Undo) : ce n'est pas un coup de pistolet
	local ok, id = pcall( function() return target.id end )
	if ok and ownColors[id] == now then
		return
	end
	-- Un coup de pistolet. On attend quelques ticks : le pistolet est encore en train de modifier la création
	-- (découpe du bloc). Un 2e passage un peu plus tard rattrape ce que le jeu aurait changé entre-temps.
	local player = caller
	SD.after( 4, function()
		if not sm.exists( target ) then
			return
		end
		applyPaint( player, target, isJoint, before, now, mode, function( count )
			SD.log( string.format( "bulk paint (%s): %d painted", mode, count ) )
		end )
	end )
end

local function modeLabel( mode )
	return ( { section = "this section", block = "same block type", colour = "same colour", ["block+colour"] = "same type and colour", all = "everything" } )[mode]
end

SD.simple( {
	name = "/bulkpaint",
	guest = "all",
	help = "Bulk paint: painting one part paints the rest. /bulkpaint on section|block|colour|block+colour|all",
	params = { { "string", "state", true }, { "string", "mode", true } },
	run = function( game, args, player )
		local on = args[1] == "on" or ( args[1] ~= "off" and paintModes[player.id] == nil )
		local mode = on and ( normalizeMode( args[2] ) or paintModes[player.id] or "section" ) or nil
		paintModes[player.id] = mode
		game.network:sendToClient( player, "cl_sd_paintMode", mode or "off" )
		if on then
			seenColors = {}
			return string.format( "Bulk paint on (%s)", modeLabel( mode ) )
		end
		return "Bulk paint off"
	end
} )
SD.toggles[#SD.toggles + 1] = { name = "/bulkpaint", get = function( player ) return player ~= nil and paintModes[player.id] ~= nil end }

-- Annule le dernier Bulk paint du joueur
SD.simple( {
	name = "/paintundo",
	guest = "all",
	help = "Undo your last bulk paint",
	async = true,
	run = function( game, args, player, reply )
		local step = undoSteps[player.id]
		if not step then
			return reply( "#ff5555Nothing to undo" )
		end
		undoSteps[player.id] = nil
		local first = nil
		for _, item in ipairs( step.items ) do
			if sm.exists( item.thing ) then
				first = item.thing
				break
			end
		end
		if not first then
			return reply( "#ff5555Those parts no longer exist" )
		end
		local world = first.body and first.body:getWorld() or ( first.shapeA and first.shapeA.body:getWorld() )
		local started = world and SD.inWorld( world, function()
			local count = 0
			for _, item in ipairs( step.items ) do
				if item.color and sm.exists( item.thing ) and setColorOf( item.thing, item.color ) then
					count = count + 1
				end
			end
			for _, item in ipairs( step.items ) do
				if item.color and sm.exists( item.thing ) then
					ownColors[item.thing.id] = item.color
				end
			end
			if count > 0 then
				refreshBlocks( step.items )
			end
			reply( string.format( "Undone: %d part%s back to their colour", count, count > 1 and "s" or "" ) )
		end )
		if not started then
			reply( "#ff5555World scripts not ready" )
		end
	end
} )

-- Peindre d'un coup ce qu'on vise (chat seulement) : /paint all ff8800, ou sans couleur = celle de la pièce visée
SD.simple( {
	name = "/paint",
	guest = "all",
	help = "Paint the creation you aim at now: /paint section|block|colour|block+colour|all [rrggbb]",
	params = { { "string", "mode", true }, { "string", "color", true } },
	async = true,
	run = function( game, args, player, reply )
		local mode = normalizeMode( args[1] ) or "all"
		local hex = args[2] and string.match( tostring( args[2] ), "^#?(%x%x%x%x%x%x)$" )
		if args[2] and not hex then
			return reply( "#ff5555Color must be 6 hex digits, e.g. ff8800" )
		end
		SD.aim( game, player, 50, function( aim )
			local target = aim.shape
			if not target or not sm.exists( target ) then
				return reply( "#ff5555Aim at a creation (50 m max)" )
			end
			local oldColor = colorOf( target )
			local color = hex and sm.color.new( hex .. "ff" ) or oldColor
			local started = applyPaint( player, target, false, oldColor, color, mode, function( count )
				reply( string.format( "Painted %d part%s (%s)", count, count > 1 and "s" or "", modeLabel( mode ) ) )
			end )
			if not started then
				reply( "#ff5555World scripts not ready" )
			end
		end )
	end
} )
