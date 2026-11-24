-- SPDX-License-Identifier: GPL-3.0-or-later
-- Pick up loot around : ramasse dans l'inventaire tout le butin posé au sol autour du joueur.
--   "loot [rayon]"   (rayon en m, 15 par défaut, 100 au plus)
-- Le butin du jeu (ce qui tombe des bots, des coffres, des gisements…) est un « harvestable » hvs_loot
-- (LootHarvestable.lua) qui porte l'objet et la quantité (publicData.uuid / quantity) ; le ramasser à la main
-- fait exactement ça : mettre l'objet dans l'inventaire puis le détruire. On fait pareil pour tout le butin dans
-- une boule autour du joueur (sm.physics.getSphereContacts, dans le script du monde). Les morceaux de minerai
-- (ceux qu'il faut porter jusqu'à l'Ore Collector) ne sont pas du butin : ils restent au sol (choix de l'auteur).

local DEFAULT_RADIUS = 15
local MAX_RADIUS = 100
local LOOT_UUID = "97fe0cf2-0591-4e98-9beb-9186f4fd83c8"   -- hvs_loot du jeu

SD.simple( {
	name = "/loot",
	guest = "self",
	help = "Pick up every loot item around you: /loot [radius]",
	params = { { "int", "radius", true } },
	async = true,
	run = function( game, args, player, reply )
		local character = player:getCharacter()
		if not character or not sm.exists( character ) then
			return reply( "#ff5555No character" )
		end
		local radius = math.max( 1, math.min( MAX_RADIUS, math.floor( tonumber( args[1] ) or DEFAULT_RADIUS ) ) )
		local world, here = character:getWorld(), character.worldPosition
		local lootUuid = hvs_loot or sm.uuid.new( LOOT_UUID )
		local started = SD.inWorld( world, function()
			local ok, contacts = pcall( sm.physics.getSphereContacts, here, radius, world, sm.physics.filter.harvestable )
			local list = ok and type( contacts ) == "table" and contacts.harvestables or {}
			local inventory = player:getInventory()
			local picked, kinds, full = 0, 0, false
			for _, hvs in ipairs( list ) do
				local data = sm.exists( hvs ) and hvs.publicData
				if data and data.uuid and ( data.quantity or 0 ) > 0 and not data.harvested and tostring( hvs:getUuid() ) == tostring( lootUuid ) then
					sm.container.beginTransaction()
					sm.container.collect( inventory, data.uuid, data.quantity )
					if sm.container.endTransaction() then
						data.harvested = true
						picked = picked + data.quantity
						kinds = kinds + 1
						pcall( sm.event.sendToPlayer, player, "sv_e_onLoot", { uuid = data.uuid, quantity = data.quantity, pos = hvs:getPosition() } )
						hvs:destroy()
					else
						full = true
					end
				end
			end
			if kinds == 0 then
				return reply( full and "#ff5555Inventory full" or ( "No loot within " .. radius .. " m" ) )
			end
			reply( string.format( "Picked up %d item%s (%d kind%s)%s", picked, picked > 1 and "s" or "", kinds, kinds > 1 and "s" or "",
				full and ", inventory full for the rest" or "" ) )
		end )
		if not started then
			reply( "#ff5555World scripts not ready" )
		end
	end
} )
