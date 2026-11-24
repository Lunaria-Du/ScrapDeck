-- SPDX-License-Identifier: GPL-3.0-or-later
-- Liste des objets du jeu, avec leur nom anglais en minuscules et des _ à la place des espaces
-- (le chat coupe les paramètres aux espaces). Construite une seule fois par partie.

function SD.getItems()
	if SD.items then
		return SD.items
	end

	local t0 = SD.clock()
	local items = { names = {}, byName = {}, byKey = {} }

	local source = ITEMS
	if type( source ) ~= "table" then
		SD.log( "ITEMS table not found" )
		source = {}
	end

	-- Clés triées : les doublons de noms reçoivent toujours le même numéro d'une partie à l'autre
	local keys = {}
	for key in pairs( source ) do
		keys[#keys + 1] = key
	end
	table.sort( keys )

	local duplicates = 0
	for _, key in ipairs( keys ) do
		local uuid = source[key]
		local ok, title = pcall( sm.shape.getShapeTitle, uuid )
		if not ok or type( title ) ~= "string" or title == "" then
			title = key
		end
		local base = ( string.lower( title ):gsub( "%s+", "_" ) )
		local name = base
		local n = 1
		while items.byName[name] do
			n = n + 1
			name = base .. "_" .. n
		end
		if n > 1 then
			duplicates = duplicates + 1
		end
		local entry = { uuid = uuid, key = key, title = title, name = name }
		items.byName[name] = entry
		items.byKey[string.lower( key )] = entry
		items.names[#items.names + 1] = name
	end
	table.sort( items.names )

	SD.items = items
	SD.log( string.format( "item list: %d items (%d renamed duplicates) in %.1f ms", #items.names, duplicates, ( SD.clock() - t0 ) * 1000 ) )
	return items
end

-- Cherche un objet par son nom (ou son nom interne, comme blk_metal1).
-- Renvoie l'objet trouvé, ou nil et la liste des noms qui contiennent le texte.
function SD.findItem( text )
	local items = SD.getItems()
	local query = string.lower( text ):gsub( "%s+", "_" )

	local exact = items.byName[query] or items.byKey[query]
	if exact then
		return exact, { exact.name }
	end

	local matches = {}
	for _, name in ipairs( items.names ) do
		if string.find( name, query, 1, true ) then
			matches[#matches + 1] = name
		end
	end
	if #matches == 1 then
		return items.byName[matches[1]], matches
	end
	-- Les noms les plus courts d'abord : ce sont souvent ceux qu'on cherche
	table.sort( matches, function( a, b )
		if #a ~= #b then
			return #a < #b
		end
		return a < b
	end )
	return nil, matches
end

-- Liste lisible des premiers noms
function SD.formatNames( names, max )
	local shown = {}
	for i = 1, math.min( max, #names ) do
		shown[i] = names[i]
	end
	local text = table.concat( shown, ", " )
	if #names > max then
		text = text .. string.format( " (+%d more)", #names - max )
	end
	return text
end
