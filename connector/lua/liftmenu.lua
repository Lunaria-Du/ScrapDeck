-- SPDX-License-Identifier: GPL-3.0-or-later
-- Lift import & delete (« No Lift Restrictions » dans le Toolkit d'origine)
-- En Survie, le jeu cache dans le menu du Lift les boutons pour importer une création enregistrée
-- (blueprint) et pour supprimer la création posée sur le Lift. La DLL lève ces restrictions dans le code
-- du jeu (groupe "liftmenu", voir scrapdeck.cpp).
-- Le menu du Lift est construit au chargement du monde : le changement se voit après avoir rechargé le
-- monde. La DLL retient le réglage (DLLModules/ScrapDeck.cfg) et le remet dès le lancement du jeu.

local function state()
	return SD_NATIVE_PATCH and SD_NATIVE_PATCH( "liftmenu" ) or "unsupported"
end

SD.toggle( {
	name = "/liftmenu",
	guest = "local",
	label = "Lift import & delete",
	help = "Toggle blueprint import and creation delete in the Lift menu (Survival). Reload the world to apply.",
	get = function()
		return state() == "on"
	end,
	set = function( game, on )
		if SD_NATIVE_PATCH then
			SD_NATIVE_PATCH( "liftmenu", on )
		end
	end,
	text = function( on )
		if not SD_NATIVE_PATCH then
			return "#ff5555Lift import & delete needs connector 0.10 or newer"
		end
		if state() == "unsupported" then
			return "#ff5555Lift import & delete is not supported by this game version (see ScrapDeck.log)"
		end
		return on and "Lift import & delete on" or "Lift import & delete off"
	end
} )
