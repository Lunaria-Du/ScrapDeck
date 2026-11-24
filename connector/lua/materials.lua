-- SPDX-License-Identifier: GPL-3.0-or-later
-- Listes de matériaux (écran Materials de ScrapDeck) : combien le joueur a de chaque objet.
--   "count <uuid> <uuid> ..." -> "chest=0|1 <uuid>=<inventaire>:<contenant> ..." (application seulement)
-- Inventaire : celui du joueur qui demande. Contenant : celui qu'il regarde (8 m max), donc celui qu'il a ouvert.
-- Pourquoi en regardant : la plupart des coffres du jeu (Small Chest, Chest, XXL Chest, Scrap Chest, casiers…)
-- n'ont pas de script, le jeu ne prévient donc personne quand on les ouvre. Mais quand on ouvre un coffre, on
-- le regarde, et la caméra ne bouge pas tant que sa fenêtre est ouverte. Marche pour tout objet qui a un ou
-- plusieurs contenants (coffres, réservoirs, Garage Chest…).
-- (Le « give » par uuid, pour donner ce qui manque, est dans remote_items.lua.)

local MAX_ITEMS = 120
local RANGE = 8

local function quantity( container, uuid )
	local ok, n = pcall( sm.container.totalQuantity, container, uuid )
	return ok and tonumber( n ) or 0
end

-- Les contenants d'un objet (index 0, 1, 2… jusqu'au premier absent)
local function containersOf( shape )
	local list = {}
	local interactable = shape and sm.exists( shape ) and shape.interactable
	if not interactable then
		return list
	end
	for index = 0, 15 do
		local ok, container = pcall( interactable.getContainer, interactable, index )
		if not ok or not container then
			break
		end
		list[#list + 1] = container
	end
	return list
end

SD.simple( {
	name = "/count",
	chat = false,
	guest = "self",
	quiet = true,
	async = true,
	run = function( game, args, player, reply )
		local uuids = {}
		for i = 1, math.min( #args, MAX_ITEMS ) do
			local ok, uuid = false, nil
			if string.match( args[i], "^%x+%-%x+%-%x+%-%x+%-%x+$" ) then
				ok, uuid = pcall( sm.uuid.new, args[i] )
			end
			if ok and uuid then
				uuids[#uuids + 1] = { text = args[i], uuid = uuid }
			end
		end
		local function answer( containers )
			local inventory = player:getInventory()
			local parts = { "chest=" .. ( #containers > 0 and "1" or "0" ) }
			for _, item in ipairs( uuids ) do
				local inChest = 0
				for _, container in ipairs( containers ) do
					inChest = inChest + quantity( container, item.uuid )
				end
				parts[#parts + 1] = string.format( "%s=%d:%d", item.text, inventory and quantity( inventory, item.uuid ) or 0, inChest )
			end
			reply( table.concat( parts, " " ) )
		end
		-- Le jeu du joueur dit ce qu'il regarde ; sans réponse rapide, on compte l'inventaire seul
		local answered = false
		SD.aim( game, player, RANGE, function( aim )
			if answered then
				return
			end
			answered = true
			answer( containersOf( aim.shape ) )
		end )
		SD.after( 40, function()
			if not answered then
				answered = true
				answer( {} )
			end
		end )
	end
} )
