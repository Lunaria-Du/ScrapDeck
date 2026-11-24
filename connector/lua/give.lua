-- SPDX-License-Identifier: GPL-3.0-or-later
-- /give <objet> [quantité] et /finditem <texte>

local MAX_QUANTITY = 100000

SD.register( {
	name = "/give",
	guest = "self",
	params = function()
		return {
			{ "string", "item", false, SD.getItems().names },
			{ "int", "quantity", true }
		}
	end,
	help = "Give yourself an item, e.g. /give metal_block_level_1 200",
	client = function( game, args )
		local text, quantity = args[1], args[2] or 1
		if type( text ) ~= "string" then
			SD.chat( "Usage: /give <item> [quantity]" )
			return
		end
		if quantity < 1 or quantity > MAX_QUANTITY then
			SD.chat( "#ff5555Quantity must be between 1 and " .. MAX_QUANTITY )
			return
		end

		local item, matches = SD.findItem( text )
		if not item then
			if #matches == 0 then
				SD.chat( "#ff5555No item matches '" .. text .. "'. Try /finditem <text>" )
			else
				SD.chat( "#ff5555Several items match '" .. text .. "': #ffffff" .. SD.formatNames( matches, 8 ) )
			end
			return
		end

		SD.toServer( game, "/give", { uuid = tostring( item.uuid ), quantity = quantity, title = item.title } )
	end,
	server = function( game, args, player )
		local uuid = sm.uuid.new( args.uuid )
		local quantity = math.floor( tonumber( args.quantity ) or 1 )
		local title = tostring( args.title )
		local inventory = player:getInventory()

		-- Combien peuvent rentrer dans l'inventaire ?
		local fit = quantity
		if not sm.container.canCollect( inventory, uuid, quantity ) then
			local low, high = 0, quantity - 1
			while low < high do
				local middle = math.floor( ( low + high + 1 ) / 2 )
				if sm.container.canCollect( inventory, uuid, middle ) then
					low = middle
				else
					high = middle - 1
				end
			end
			fit = low
		end

		if fit == 0 then
			return "#ff5555Inventory full: could not give " .. title
		end

		sm.container.beginTransaction()
		sm.container.collect( inventory, uuid, fit, false )
		if not sm.container.endTransaction() then
			return "#ff5555Could not give " .. title
		end

		SD.log( string.format( "/give %s x%d (asked %d)", title, fit, quantity ) )
		if fit < quantity then
			return string.format( "Gave %d x %s (inventory full, %d did not fit)", fit, title, quantity - fit )
		end
		return string.format( "Gave %d x %s", fit, title )
	end
} )

SD.register( {
	name = "/finditem",
	params = { { "string", "text", false } },
	help = "List item names for /give that contain a text, e.g. /finditem metal",
	client = function( game, args )
		local text = args[1]
		if type( text ) ~= "string" then
			SD.chat( "Usage: /finditem <text>" )
			return
		end
		local item, matches = SD.findItem( text )
		if item and #matches == 1 then
			SD.chat( "Found: " .. item.name .. " (" .. item.title .. ")" )
		elseif #matches == 0 then
			SD.chat( "#ff5555No item matches '" .. text .. "'" )
		else
			SD.chat( #matches .. " items match '" .. text .. "': #ffffff" .. SD.formatNames( matches, 15 ) )
		end
	end
} )
