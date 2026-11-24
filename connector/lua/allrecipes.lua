-- SPDX-License-Identifier: GPL-3.0-or-later
-- All recipes unlocked

-- Temporaire : rien n'est enregistré dans la partie. Le gestionnaire de recettes répond simplement
-- "débloqué" pour tout tant que c'est allumé, et la liste du Craftbot est rafraîchie.
local allRecipes = false
local recipesWrapped = false
local recipesRevision = 0

local function wrapRecipes()
	if recipesWrapped then
		return true
	end
	if type( RecipeManager ) ~= "table" or type( RecipeManager.cl_getUnlockedRecipes ) ~= "function" then
		return false
	end
	for _, name in ipairs( { "sv_isUnlocked", "cl_isUnlocked" } ) do
		local original = RecipeManager[name]
		RecipeManager[name] = function( self, ... )
			if allRecipes then
				return true
			end
			return original( self, ... )
		end
	end
	local originalList = RecipeManager.cl_getUnlockedRecipes
	RecipeManager.cl_getUnlockedRecipes = function( self, ... )
		local result = originalList( self, ... )
		if allRecipes then
			for _, setData in pairs( g_craftingRecipeSets or {} ) do
				for uid, _ in pairs( setData.recipes or {} ) do
					result[tostring( uid )] = true
				end
			end
		end
		return result
	end
	-- Le Craftbot redessine sa liste quand ce numéro change
	local originalRevision = RecipeManager.cl_getUnlockedRevision
	RecipeManager.cl_getUnlockedRevision = function( self, ... )
		return originalRevision( self, ... ) + recipesRevision * 100000
	end
	recipesWrapped = true
	return true
end

SD.toggle( {
	name = "/allrecipes",
	label = "All recipes",
	help = "Toggle all Craftbot recipes (temporary)",
	get = function()
		return allRecipes
	end,
	set = function( game, on )
		if not wrapRecipes() then
			error( "Recipe manager not found" )
		end
		if allRecipes ~= on then
			recipesRevision = recipesRevision + 1
		end
		allRecipes = on
	end
} )
