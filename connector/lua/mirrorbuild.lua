-- SPDX-License-Identifier: GPL-3.0-or-later
-- Construire en miroir (idée de l'auteur, faite le 15/11) : sur son Lift, poser une pièce d'un côté pose aussi son
-- reflet de l'autre côté du milieu du Lift. Un interrupteur par joueur (invité : « Self only »), sur son propre Lift.
--   "mirrorbuild [on|off] [x|y|xy]"   x : plan qui coupe le Lift en travers de l'axe X du monde ; y : pareil en Y ;
--                                     xy : les deux, 4 exemplaires (pratique pour une voiture)
-- Ce qui suit le miroir :
--  - poser un bloc, une pièce, un roulement / piston / ressort : le reflet est posé (pièce retournée comme dans
--    Mirror creation : faces collantes, voir app/src/mirror.js) et pris dans l'inventaire en Survie (s'il n'y en a
--    plus : pas posé, sans message) ; place prise : pas posé, avec un message ;
--  - retirer une pièce : ses reflets sont retirés et rendus à l'inventaire (pas les roulements : le jeu n'a pas de
--    fonction pour en retirer un) ;
--  - peindre : les reflets prennent la couleur (blocs redessinés comme dans Bulk paint) ;
--  - câbler : un câble entre deux pièces est recopié entre leurs reflets (une pièce au milieu, sans reflet, reste la
--    même : ex. un interrupteur au centre commande les deux phares). Les réglages (vitesse d'un moteur…) ne peuvent pas
--    être lus par un autre script : pas recopiés. Les câbles retirés ne sont pas retirés en miroir.
--  - une pièce posée à cheval sur le plan (son reflet tomberait sur elle) : rien.
-- Comment : le jeu ne prévient pas quand on construit. Toutes les 4 ticks, on compare les pièces des créations posées
-- sur le Lift du joueur (Body:isOnLift / getLift) avec la fois d'avant. Le milieu du Lift : le jeu ne le donne pas aux
-- scripts ; on le note quand le Lift est posé (Lift.server_placeLift, et notre « Spawn on Lift »). Si on ne le connaît
-- pas encore : « reposez votre Lift ». Une plaque fantôme (verre teinté) montre le plan dans le jeu du joueur.
-- Les pièces qui se correspondent forment un groupe ; chacune y a une « étiquette » : 0 = pièce de départ, 1 = reflet
-- en X, 2 = reflet en Y, 3 = les deux (le reflet d'un membre par r est le membre d'étiquette bxor( étiquette, r )).

local GLASS = "5f41af56-df4c-4837-9b3c-10781335757f"
local SCAN_TICKS = 4
local WIRE_TICKS = 20
local REFLECTIONS = { x = { 1 }, y = { 2 }, xy = { 1, 2, 3 } }
local AXIS_LABEL = { x = "X", y = "Y", xy = "X and Y" }

SD.lifts = SD.lifts or {}       -- id du joueur -> { pos (en quarts de case), level, rotation }
local states = {}                     -- id du joueur -> état (voir newState)

-- ------------------------------------------------------------------ petits calculs (tableaux { x, y, z })
local function arr( v ) return { math.floor( v.x + 0.5 ), math.floor( v.y + 0.5 ), math.floor( v.z + 0.5 ) } end
local function vec( a ) return sm.vec3.new( a[1], a[2], a[3] ) end
local function cross( a, b ) return { a[2] * b[3] - a[3] * b[2], a[3] * b[1] - a[1] * b[3], a[1] * b[2] - a[2] * b[1] } end
local function neg( a ) return { -a[1], -a[2], -a[3] } end
local function key3( a ) return a[1] .. "," .. a[2] .. "," .. a[3] end

-- Cases occupées par une pièce (coin min et max), voir mirror.js : décalage de -1 sur chaque axe où la pièce
-- s'étend vers le négatif (pièces : oui ; joints : non)
local function box( pos, X, Z, size, shifted )
	local Y = cross( Z, X )
	local L = { X, Y, Z }
	local mn, mx = { pos[1], pos[2], pos[3] }, { pos[1], pos[2], pos[3] }
	for d = 1, 3 do
		local sign = 0
		for l = 1, 3 do
			local step = L[l][d] * ( size[l] - 1 )
			if step < 0 then mn[d] = mn[d] + step else mx[d] = mx[d] + step end
			sign = sign + L[l][d]
		end
		if shifted and sign < 0 then
			mn[d] = mn[d] - 1
			mx[d] = mx[d] - 1
		end
	end
	return mn, mx
end
local function posFor( mn, X, Z, size, shifted )
	local zmn = box( { 0, 0, 0 }, X, Z, size, shifted )
	return { mn[1] - zmn[1], mn[2] - zmn[2], mn[3] - zmn[3] }
end

-- Faces collantes (« sticky » des fichiers du jeu, ex. "+X-Y"), lues une fois dans les shapesets
local stickies = nil
local function stickyOf( uuid )
	if not stickies then
		stickies = {}
		for _, list in ipairs( { "$GAME_DATA/Objects/Database/shapesets.json", "$SURVIVAL_DATA/Objects/Database/shapesets.json" } ) do
			local ok, data = pcall( sm.json.open, list )
			for _, file in ipairs( ok and type( data ) == "table" and data.shapeSetList or {} ) do
				local okSet, set = pcall( sm.json.open, file )
				for _, part in ipairs( okSet and type( set ) == "table" and set.partList or {} ) do
					if part.uuid and part.sticky then
						stickies[string.lower( part.uuid )] = string.upper( part.sticky )
					end
				end
			end
		end
	end
	return stickies[string.lower( tostring( uuid ) )]
end
local function stickyFaces( sticky, X, Z )
	local L = { X = X, Y = cross( Z, X ), Z = Z }
	local faces = {}
	for sign, axis in string.gmatch( sticky, "([%+%-])([XYZ])" ) do
		local v = L[axis]
		faces[#faces + 1] = key3( sign == "-" and neg( v ) or v )
	end
	table.sort( faces )
	return table.concat( faces, " " )
end
local function flipAxisFor( sticky )
	if not sticky then return 1 end
	for i, a in ipairs( { "X", "Y", "Z" } ) do
		if ( string.find( sticky, "+" .. a, 1, true ) ~= nil ) == ( string.find( sticky, "-" .. a, 1, true ) ~= nil ) then
			return i
		end
	end
	return 1
end
local AXES = { { 1, 0, 0 }, { -1, 0, 0 }, { 0, 1, 0 }, { 0, -1, 0 }, { 0, 0, 1 }, { 0, 0, -1 } }

-- ------------------------------------------------------------------ repères
-- Repère d'un corps : position (m) de sa case 0 et rotation
local function frame( body )
	return body:transformPoint( sm.vec3.zero() ), body.worldRotation
end
local function cellToWorld( body, c )
	return body:transformPoint( vec( c ) * 0.25 + sm.vec3.new( 0.125, 0.125, 0.125 ) )
end
local function worldToCell( body, w )
	local t, q = frame( body )
	local l = sm.quat.inverse( q ) * ( w - t ) * 4 - sm.vec3.new( 0.5, 0.5, 0.5 )
	return arr( l )
end
local function dirToWorld( body, d ) return body.worldRotation * vec( d ) end
local function dirToLocal( body, w ) return arr( sm.quat.inverse( body.worldRotation ) * w ) end

-- Reflet d'un point / d'une direction du monde par r (1 = X, 2 = Y, 3 = les deux) autour du milieu du Lift
local function reflectPoint( st, p, r )
	local x, y = p.x, p.y
	if bit.band( r, 1 ) ~= 0 then x = 2 * st.center.x - x end
	if bit.band( r, 2 ) ~= 0 then y = 2 * st.center.y - y end
	return sm.vec3.new( x, y, p.z )
end
local function reflectDir( d, r )
	return sm.vec3.new( bit.band( r, 1 ) ~= 0 and -d.x or d.x, bit.band( r, 2 ) ~= 0 and -d.y or d.y, d.z )
end
local function odd( r ) return r ~= 3 end

-- ------------------------------------------------------------------ état d'un joueur
local function newState( player, game, axis )
	return {
		player = player, game = game, axis = axis, ready = false,
		known = {},        -- id -> { shape, color } (pièces vues au dernier passage)
		knownJoints = {},  -- id -> joint
		member = {},       -- id -> { group, tag }
		jmember = {},      -- id d'un joint -> { group, tag }
		ownRemoved = {}, ownCreated = {}, ownJoints = {},
		ticks = 0, busy = false, lastMessage = -1000,
	}
end

local function message( st, text )
	local now = sm.game.getCurrentTick()
	if now - st.lastMessage < 40 or not st.game then
		return
	end
	st.lastMessage = now
	pcall( function() st.game.network:sendToClient( st.player, "cl_sd_mirrorMessage", text ) end )
end

function SD.Game.cl_sd_mirrorMessage( self, text )
	SD.chat( "#ffcc44Mirror build: #ffffff" .. tostring( text ) )
end

-- ------------------------------------------------------------------ plaque fantôme (dans le jeu du joueur)
local plates = {}
function SD.Game.cl_sd_mirrorPlate( self, data )
	for _, effect in ipairs( plates ) do
		if sm.exists( effect ) then
			effect:destroy()
		end
	end
	plates = {}
	if type( data ) ~= "table" or not data.center then
		return
	end
	for _, axis in ipairs( data.axes or {} ) do
		local ok, effect = pcall( sm.effect.createEffect, "ShapeRenderable" )
		if ok and effect then
			effect:setParameter( "uuid", sm.uuid.new( GLASS ) )
			effect:setParameter( "Color", sm.color.new( 0.3, 1, 0.6, 1 ) )
			effect:setPosition( data.center )
			-- un bloc fait 0,25 m : plaque de 4 m × 3 m, épaisseur 4 cm
			effect:setScale( axis == "x" and sm.vec3.new( 0.15, 16, 12 ) or sm.vec3.new( 16, 0.15, 12 ) )
			effect:start()
			plates[#plates + 1] = effect
		end
	end
end

local function sendPlate( st, on )
	local lift = SD.lifts[st.player.id]
	local data = nil
	if on and lift then
		local axes = st.axis == "xy" and { "x", "y" } or { st.axis }
		data = { center = sm.vec3.new( lift.pos.x * 0.25, lift.pos.y * 0.25, lift.pos.z * 0.25 + ( lift.level or 0 ) * 0.25 + 2 ), axes = axes }
	end
	pcall( function() st.game.network:sendToClient( st.player, "cl_sd_mirrorPlate", data ) end )
end

-- ------------------------------------------------------------------ le Lift
function SD.recordLift( player, liftPos, level, rotation )
	if not player or not liftPos then
		return
	end
	SD.lifts[player.id] = { pos = liftPos, level = level or 0, rotation = rotation or 0 }
	local st = states[player.id]
	if st then
		st.ready = false   -- tout est relu au prochain passage (le Lift a pu bouger)
		sendPlate( st, true )
	end
end

local liftWrapped = {}
local function wrapLift()
	for _, class in pairs( { lift = Lift, survival = SurvivalLift } ) do
		if type( class ) == "table" and not liftWrapped[class] and type( class.server_placeLift ) == "function" then
			local original = class.server_placeLift
			class.server_placeLift = function( self, params, ... )
				if type( params ) == "table" then
					pcall( SD.recordLift, params.player, params.liftPos, params.liftLevel, params.rotationIndex )
				end
				return original( self, params, ... )
			end
			liftWrapped[class] = true
		end
	end
end
wrapLift()

-- ------------------------------------------------------------------ inventaire
local function limited()
	local ok, value = pcall( sm.game.getLimitedInventory )
	return ok and value == true
end
local function canTake( st, uuid, count )
	if not limited() then return true end
	local inventory = st.player:getInventory()
	local ok, enough = pcall( sm.container.canSpend, inventory, uuid, count )
	return ok and enough
end
local function take( st, uuid, count )
	if not limited() then return end
	local inventory = st.player:getInventory()
	sm.container.beginTransaction()
	sm.container.spend( inventory, uuid, count, true )
	sm.container.endTransaction()
end
local function giveBack( st, uuid, count )
	if not limited() then return end
	local inventory = st.player:getInventory()
	sm.container.beginTransaction()
	sm.container.collect( inventory, uuid, count, true )
	sm.container.endTransaction()
end

-- ------------------------------------------------------------------ une pièce : où, et quel reflet
local function isBlock( shape )
	local ok, value = pcall( function() return shape.isBlock end )
	return ok and value == true
end

-- Description d'une pièce dans le repère de son corps : { uuid, block, lo, hi, size, X, Z }
local function describe( shape )
	local d = { uuid = shape.uuid, block = isBlock( shape ) }
	if d.block then
		local bb = shape.localRotation * shape:getBoundingBox() * 4
		local lo = shape.localPosition + sm.vec3.min( bb, sm.vec3.zero() )
		d.lo = arr( lo )
		d.size = arr( bb:abs() )
		d.hi = { d.lo[1] + d.size[1] - 1, d.lo[2] + d.size[2] - 1, d.lo[3] + d.size[3] - 1 }
	else
		d.X, d.Z = arr( shape.xAxis ), arr( shape.zAxis )
		local ok, size = pcall( sm.item.getShapeSize, shape.uuid )
		d.size = ok and size and arr( size ) or { 1, 1, 1 }
		d.lo, d.hi = box( arr( shape.localPosition ), d.X, d.Z, d.size, true )
	end
	return d
end

-- Corps d'arrivée du reflet par r : le même corps (la partie principale est à cheval sur le plan), ou pour une pièce
-- portée par un roulement, le corps porté par le reflet de ce roulement
local function targetBody( st, body, r, childJoint )
	local joint = childJoint[body.id]
	if not joint then
		return body
	end
	local m = st.jmember[joint.id]
	local other = m and m.group[bit.bxor( m.tag, r )]
	if not other or not sm.exists( other ) then
		return nil, "mirror the bearing first"
	end
	local okB, b = pcall( function() return other.shapeB end )
	if not okB or not b or not sm.exists( b ) then
		return nil, "first piece on a mirrored bearing: place it yourself on the other side"
	end
	return b.body
end

-- Reflet d'une pièce par r : { body, uuid, block, lo, size, pos, X, Z } ; nil = pas de reflet (à cheval sur le plan)
local function mirrorOf( st, shape, d, r, childJoint )
	local body = shape.body
	local target, why = targetBody( st, body, r, childJoint )
	if not target then
		return nil, why
	end
	local a = worldToCell( target, reflectPoint( st, cellToWorld( body, d.lo ), r ) )
	local b = worldToCell( target, reflectPoint( st, cellToWorld( body, d.hi ), r ) )
	local lo = { math.min( a[1], b[1] ), math.min( a[2], b[2] ), math.min( a[3], b[3] ) }
	local hi = { math.max( a[1], b[1] ), math.max( a[2], b[2] ), math.max( a[3], b[3] ) }
	if target == body then
		local overlap = true
		for i = 1, 3 do
			if hi[i] < d.lo[i] or lo[i] > d.hi[i] then overlap = false end
		end
		if overlap then
			return nil, "centre"
		end
	end
	local m = { body = target, uuid = d.uuid, block = d.block, lo = lo, size = { hi[1] - lo[1] + 1, hi[2] - lo[2] + 1, hi[3] - lo[3] + 1 } }
	if not d.block then
		local function mdir( v ) return dirToLocal( target, reflectDir( dirToWorld( body, v ), r ) ) end
		local X, Y, Z = mdir( d.X ), mdir( cross( d.Z, d.X ) ), mdir( d.Z )
		local sticky = stickyOf( d.uuid )
		if odd( r ) then
			-- Une rotation ne fait pas un miroir : on retourne aussi un axe local de la pièce (voir mirror.js)
			local L = { X, Y, Z }
			local i = flipAxisFor( sticky )
			L[i] = neg( L[i] )
			X, Z = L[1], L[3]
			if sticky then
				local want = {}
				for face in string.gmatch( stickyFaces( sticky, d.X, d.Z ), "%S+" ) do
					local x, y, z = string.match( face, "(-?%d+),(-?%d+),(-?%d+)" )
					want[#want + 1] = key3( mdir( { tonumber( x ), tonumber( y ), tonumber( z ) } ) )
				end
				table.sort( want )
				want = table.concat( want, " " )
				local function extents( x, z ) local mn, mx = box( { 0, 0, 0 }, x, z, d.size, true ) return key3( { mx[1] - mn[1], mx[2] - mn[2], mx[3] - mn[3] } ) end
				local function fits( x, z ) return stickyFaces( sticky, x, z ) == want and extents( x, z ) == key3( { m.size[1] - 1, m.size[2] - 1, m.size[3] - 1 } ) end
				if not fits( X, Z ) then
					for _, x in ipairs( AXES ) do
						for _, z in ipairs( AXES ) do
							if x[1] * z[1] + x[2] * z[2] + x[3] * z[3] == 0 and fits( x, z ) then
								X, Z = x, z
							end
						end
					end
				end
			end
		end
		m.X, m.Z = X, Z
		m.pos = posFor( lo, X, Z, d.size, true )
	end
	return m
end

-- Pose le reflet ; renvoie la pièce, ou nil et la raison
local function create( st, m, color )
	local count = m.block and ( m.size[1] * m.size[2] * m.size[3] ) or 1
	if not canTake( st, m.uuid, count ) then
		return nil, "inventory"
	end
	local ok, new
	if m.block then
		ok, new = pcall( m.body.createBlock, m.body, m.uuid, vec( m.size ), vec( m.lo ), false )
	else
		ok, new = pcall( m.body.createPart, m.body, m.uuid, vec( m.pos ), vec( m.Z ), vec( m.X ), false )
	end
	if not ok or not new or not sm.exists( new ) then
		return nil, ok and "in the way" or tostring( new )
	end
	take( st, m.uuid, count )
	pcall( new.setColor, new, color )
	if SD.markOwnColor then SD.markOwnColor( new.id, color ) end
	st.ownCreated[new.id] = true
	return new
end

-- ------------------------------------------------------------------ un passage (dans le script du monde)
local function liftShapes( st )
	local shapes, joints, childJoint = {}, {}, {}
	local okAll, all = pcall( sm.body.getAllBodies )
	for _, body in ipairs( okAll and all or {} ) do
		local okLift, onLift = pcall( body.isOnLift, body )
		local okOwner, owner = pcall( body.getLift, body )
		if okLift and onLift and okOwner and owner and owner.id == st.player.id then
			for _, shape in ipairs( body:getShapes() ) do
				shapes[shape.id] = shape
				local okJ, list = pcall( shape.getJoints, shape )
				for _, joint in ipairs( okJ and list or {} ) do
					joints[joint.id] = joint
					local okB, b = pcall( function() return joint.shapeB end )
					if okB and b and sm.exists( b ) then
						childJoint[b.body.id] = joint
					end
				end
			end
		end
	end
	return shapes, joints, childJoint
end

-- Groupes des pièces déjà là à l'allumage : pour chaque pièce, cherche une pièce identique à l'endroit du reflet
local function linkExisting( st, shapes, childJoint )
	local at = {}
	for id, shape in pairs( shapes ) do
		local ok, d = pcall( describe, shape )
		if ok then
			at[shape.body.id .. ":" .. tostring( shape.uuid ) .. ":" .. key3( d.lo ) .. ":" .. key3( d.hi )] = shape
		end
	end
	for id, shape in pairs( shapes ) do
		if not st.member[id] then
			local group = { [0] = shape }
			st.member[id] = { group = group, tag = 0 }
			local okD, d = pcall( describe, shape )
			for _, r in ipairs( okD and REFLECTIONS[st.axis] or {} ) do
				local okM, m = pcall( mirrorOf, st, shape, d, r, childJoint )
				if okM and m then
					local hi = { m.lo[1] + m.size[1] - 1, m.lo[2] + m.size[2] - 1, m.lo[3] + m.size[3] - 1 }
					local found = at[m.body.id .. ":" .. tostring( m.uuid ) .. ":" .. key3( m.lo ) .. ":" .. key3( hi )]
					if found and found ~= shape and not st.member[found.id] then
						group[r] = found
						st.member[found.id] = { group = group, tag = r }
					end
				end
			end
		end
	end
end

local function scan( st )
	local shapes, joints, childJoint = liftShapes( st )
	if not st.ready then
		st.known, st.knownJoints, st.member, st.jmember = {}, {}, {}, {}
		for id, shape in pairs( shapes ) do st.known[id] = { shape = shape, color = shape.color } end
		for id, joint in pairs( joints ) do st.knownJoints[id] = joint; st.jmember[id] = { group = { [0] = joint }, tag = 0 } end
		linkExisting( st, shapes, childJoint )
		st.ready = true
		return
	end
	local reflections = REFLECTIONS[st.axis]

	-- Pièces disparues
	for id, info in pairs( st.known ) do
		if not shapes[id] and info.shape and sm.exists( info.shape ) then
			-- Toujours là, mais plus sur le Lift (création sortie du Lift) : on l'oublie, sans rien retirer
			st.known[id] = nil
			st.member[id] = nil
		elseif not shapes[id] then
			local replaced = SD.replacedShapes and SD.replacedShapes[id]
			local m = st.member[id]
			if replaced and sm.exists( replaced ) then
				-- Remplacée pour le redessin (Bulk paint) : même place dans le groupe
				if m then
					m.group[m.tag] = replaced
					st.member[replaced.id] = m
				end
				st.known[replaced.id] = { shape = replaced, color = replaced.color }
			elseif not st.ownRemoved[id] and m then
				-- Retirée par le joueur : ses reflets aussi, rendus à l'inventaire
				for tag, other in pairs( m.group ) do
					if tag ~= m.tag and sm.exists( other ) then
						local okD, d = pcall( describe, other )
						st.ownRemoved[other.id] = true
						if pcall( other.destroyShape, other, 0 ) and okD then
							giveBack( st, d.uuid, d.block and ( d.size[1] * d.size[2] * d.size[3] ) or 1 )
						end
					end
					m.group[tag] = nil
				end
			end
			st.known[id] = nil
			st.member[id] = nil
			st.ownRemoved[id] = nil
		end
	end

	-- Pièces nouvelles et couleurs changées
	local toRefresh = {}
	for id, shape in pairs( shapes ) do
		local info = st.known[id]
		if not info then
			st.known[id] = { shape = shape, color = shape.color }
			if st.ownCreated[id] or ( SD.internalShapes and SD.internalShapes[id] ) then
				st.ownCreated[id] = nil
			elseif not st.member[id] then
				local group = { [0] = shape }
				st.member[id] = { group = group, tag = 0 }
				local okD, d = pcall( describe, shape )
				for _, r in ipairs( okD and reflections or {} ) do
					local okM, m, why = pcall( mirrorOf, st, shape, d, r, childJoint )
					if okM and m then
						local new, err = create( st, m, shape.color )
						if new then
							group[r] = new
							st.member[new.id] = { group = group, tag = r }
							st.known[new.id] = { shape = new, color = new.color }
						elseif err ~= "inventory" then
							message( st, "could not place the mirrored piece: something is in the way" )
							SD.log( "mirrorbuild: " .. tostring( err ) )
						end
					elseif okM and why and why ~= "centre" then
						message( st, why )
					elseif not okM then
						SD.log( "mirrorbuild: " .. tostring( m ) )
					end
				end
			end
		elseif shape.color ~= info.color then
			info.color = shape.color
			local m = st.member[id]
			if m then
				for tag, other in pairs( m.group ) do
					if tag ~= m.tag and sm.exists( other ) and other.color ~= shape.color then
						pcall( other.setColor, other, shape.color )
						if SD.markOwnColor then SD.markOwnColor( other.id, shape.color ) end
						if st.known[other.id] then st.known[other.id].color = shape.color end
						if isBlock( other ) then
							toRefresh[#toRefresh + 1] = { thing = other, color = shape.color }
						end
					end
				end
			end
		end
	end
	if #toRefresh > 0 and SD.refreshBlocks then
		pcall( SD.refreshBlocks, toRefresh )   -- les blocs remplacés sont repris au prochain passage (replacedShapes)
	end

	-- Joints nouveaux (roulements, pistons, ressorts) : posés sur le reflet de leur pièce
	for id, joint in pairs( joints ) do
		if not st.knownJoints[id] then
			st.knownJoints[id] = joint
			if st.ownJoints[id] then
				st.ownJoints[id] = nil
			else
				local group = { [0] = joint }
				st.jmember[id] = { group = group, tag = 0 }
				local a = joint.shapeA
				local ma = a and st.member[a.id]
				for _, r in ipairs( reflections ) do
					local image = ma and ma.group[bit.bxor( ma.tag, r )]
					if image and sm.exists( image ) and image ~= a then
						local ok, err = pcall( function()
							local pos = worldToCell( image.body, reflectPoint( st, cellToWorld( a.body, arr( joint.localPosition ) ), r ) )
							local dir = dirToLocal( image.body, reflectDir( dirToWorld( a.body, arr( joint.zAxis ) ), r ) )
							if not canTake( st, joint.shapeUuid, 1 ) then return end
							local new = image:createJoint( joint.shapeUuid, vec( pos ), vec( dir ) )
							if new and sm.exists( new ) then
								take( st, joint.shapeUuid, 1 )
								pcall( new.setColor, new, joint.color )
								st.ownJoints[new.id] = true
								group[r] = new
								st.jmember[new.id] = { group = group, tag = r }
							else
								message( st, "could not place the mirrored bearing: something is in the way" )
							end
						end )
						if not ok then
							SD.log( "mirrorbuild: joint: " .. tostring( err ) )
						end
					end
				end
			end
		elseif st.jmember[id] then
			-- Couleur d'un joint
			local m = st.jmember[id]
			for tag, other in pairs( m.group ) do
				if tag ~= m.tag and sm.exists( other ) and other.color ~= joint.color then
					pcall( other.setColor, other, joint.color )
				end
			end
		end
	end
	for id in pairs( st.knownJoints ) do
		if not joints[id] then
			st.knownJoints[id] = nil
			st.jmember[id] = nil
		end
	end

	-- Câblage, de temps en temps : un câble P -> C est recopié entre leurs reflets
	st.wireTicks = ( st.wireTicks or 0 ) + SCAN_TICKS
	if st.wireTicks >= WIRE_TICKS then
		st.wireTicks = 0
		local function image( shape, r )
			local m = st.member[shape.id]
			local other = m and m.group[bit.bxor( m.tag, r )]
			if other and sm.exists( other ) then return other end
			if m then
				for tag, member in pairs( m.group ) do
					if tag ~= m.tag and member and sm.exists( member ) then
						return nil   -- la pièce a des reflets, mais pas celui-ci : rien
					end
				end
			end
			return shape   -- aucun reflet (pièce au milieu) : la même
		end
		for _, shape in pairs( shapes ) do
			local inter = shape.interactable
			if inter then
				local okC, children = pcall( inter.getChildren, inter )
				for _, child in ipairs( okC and children or {} ) do
					local childShape = child.shape
					if childShape and shapes[childShape.id] then
						for _, r in ipairs( reflections ) do
							local p, c = image( shape, r ), image( childShape, r )
							if p and c and ( p ~= shape or c ~= childShape ) and p.interactable and c.interactable and p ~= c then
								local okK, kids = pcall( p.interactable.getChildren, p.interactable )
								local linked = false
								for _, k in ipairs( okK and kids or {} ) do
									if k == c.interactable then linked = true end
								end
								if not linked then
									pcall( p.interactable.connect, p.interactable, c.interactable )
								end
							end
						end
					end
				end
			end
		end
	end
end

-- ------------------------------------------------------------------ boucle
local ticks = 0
SD.everyTick( function()
	ticks = ticks + 1
	if ticks % 40 == 0 then
		wrapLift()
	end
	if ticks % SCAN_TICKS ~= 0 then
		return
	end
	for id, st in pairs( states ) do
		if not sm.exists( st.player ) then
			states[id] = nil
		elseif SD.lifts[id] and not st.busy then
			local lift = SD.lifts[id]
			st.center = sm.vec3.new( lift.pos.x * 0.25, lift.pos.y * 0.25, lift.pos.z * 0.25 )
			local character = st.player.character
			if character and sm.exists( character ) then
				st.busy = true
				local started = SD.inWorld( character:getWorld(), function()
					local ok, err = pcall( scan, st )
					st.busy = false
					if not ok then
						SD.log( "mirrorbuild: " .. tostring( err ) )
					end
				end )
				if not started then
					st.busy = false
				end
			end
		end
	end
end )

SD.toggle( {
	name = "/mirrorbuild",
	guest = "self",
	label = "Mirror build",
	help = "Build in mirror on your Lift: /mirrorbuild on x|y|xy",
	get = function( player )
		return player ~= nil and states[player.id] ~= nil
	end,
	set = function( game, on, args, player )
		if not player then
			return
		end
		wrapLift()
		local old = states[player.id]
		if on then
			local axis = string.lower( tostring( args and args[2] or ( old and old.axis ) or "x" ) )
			if not REFLECTIONS[axis] then axis = "x" end
			states[player.id] = newState( player, game, axis )
			sendPlate( states[player.id], true )
		else
			if old then sendPlate( old, false ) end
			states[player.id] = nil
		end
	end,
	text = function( on, player )
		local st = player and states[player.id]
		if not on or not st then
			return "Mirror build off"
		end
		if not SD.lifts[player.id] then
			return "Mirror build on (" .. AXIS_LABEL[st.axis] .. "): place your Lift (again) so ScrapDeck knows where its middle is"
		end
		return "Mirror build on (" .. AXIS_LABEL[st.axis] .. ")"
	end
} )
