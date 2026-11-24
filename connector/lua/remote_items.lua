-- SPDX-License-Identifier: GPL-3.0-or-later
-- Les objets depuis ScrapDeck : chercher un nom ("items <texte>") et donner ("give <nom> [quantité]").
-- Ce fichier complète give.lua et items.lua (il est chargé après eux, par ordre alphabétique).

local MAX_NAMES = 40

-- "items metal" -> les objets dont le nom contient "metal", séparés par des espaces, chacun sous la
-- forme nom:uuid (l'uuid sert à l'application pour retrouver l'image de l'objet)
SD.register( {
	name = "/items",
	guest = "self",
	quiet = true,
	chat = false,
	remote = function( game, args )
		local _, matches = SD.findItem( args[1] or "" )
		local byName = SD.getItems().byName
		local shown = {}
		for i = 1, math.min( MAX_NAMES, #matches ) do
			local entry = byName[matches[i]]
			shown[i] = entry and ( matches[i] .. ":" .. tostring( entry.uuid ) ) or matches[i]
		end
		return table.concat( shown, " " )
	end
} )

-- "give component_kit 10" : même résultat que /give dans le chat ("give <uuid> 10" marche aussi)
local give = SD.commands["/give"]
if give then
	give.remote = function( game, args, player )
		local text = args[1]
		if not text then
			return "#ff5555Usage: give <item> [quantity]"
		end
		local quantity = math.floor( tonumber( args[2] ) or 1 )
		if quantity < 1 or quantity > 100000 then
			return "#ff5555Quantity must be between 1 and 100000"
		end
		-- Par uuid (listes de matériaux de ScrapDeck : le nom peut changer d'une version du jeu à l'autre)
		if string.match( text, "^%x+%-%x+%-%x+%-%x+%-%x+$" ) then
			local ok, uuid = pcall( sm.uuid.new, text )
			if not ok or not uuid then
				return "#ff5555Bad item id: " .. text
			end
			return give.server( game, { uuid = text, quantity = quantity, title = SD.shapeTitle( uuid ) }, player )
		end
		local item, matches = SD.findItem( text )
		if not item then
			if #matches == 0 then
				return "#ff5555No item matches '" .. text .. "'"
			end
			return "#ff5555Several items match '" .. text .. "': " .. SD.formatNames( matches, 8 )
		end
		return give.server( game, { uuid = tostring( item.uuid ), quantity = quantity, title = item.title }, player )
	end
end
