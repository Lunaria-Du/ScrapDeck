-- SPDX-License-Identifier: GPL-3.0-or-later
-- Perks (les buffs du Pizza Burger / Veggie Burger), Survie seulement.
-- Le jeu en a 4 (SurvivalPlayer.Perks dans Survival/Scripts/game/SurvivalPlayer.lua) : bonus de vie (+25 PV max),
-- marteau plus rapide, moins de dégâts de chute, saut plus haut. Manger le burger en donne un au hasard
-- (sv_grantPerk) ; le jeu les retire tous à la mort (sv_clearPerks). Ici, on donne celui qu'on veut, ou tous.
-- Seul le script du joueur connaît ses perks : on lui ajoute une méthode, appelée tout de suite (comme les PV
-- de l'écran Players), qui fait comme sv_grantPerk puis enregistre et met à jour l'affichage.
--   "perk all|bonus_health|hammer_speed|fall_protection|high_jump"

local CHOICES = {
	bonus_health = { key = "BonusHealth", label = "Bonus health (+25 max HP)" },
	hammer_speed = { key = "HammerSpeed", label = "Hammer speed" },
	fall_protection = { key = "FallProtection", label = "Fall protection" },
	high_jump = { key = "HighJump", label = "High jump" },
}
local ORDER = { "bonus_health", "hammer_speed", "fall_protection", "high_jump" }

local function install()
	if type( SurvivalPlayer ) ~= "table" or type( SurvivalPlayer.Perks ) ~= "table" then
		return false
	end
	if SurvivalPlayer.sv_sd_perks then
		return true
	end
	function SurvivalPlayer.sv_sd_perks( self, wanted )
		local saved = self.sv and self.sv.saved
		local stats = saved and saved.stats
		if not stats then
			SD.perkResult = { error = "#ff5555Your character is not ready" }
			return
		end
		if saved.isConscious == false then
			SD.perkResult = { error = "#ff5555Not available while downed" }
			return
		end
		stats.perks = stats.perks or {}
		local added, already = {}, {}
		for _, name in ipairs( wanted ) do
			local perk = SurvivalPlayer.Perks[CHOICES[name].key]
			if stats.perks[perk] then
				already[#already + 1] = CHOICES[name].label
			else
				stats.perks[perk] = true
				added[#added + 1] = CHOICES[name].label
				if perk == SurvivalPlayer.Perks.BonusHealth then
					local bonus = SurvivalPlayer.BuffBonusHealthIncrease or 25
					stats.maxhp = stats.maxhp + bonus
					stats.hp = math.min( stats.hp + bonus, stats.maxhp )
				end
			end
		end
		if self.player.publicData then
			self.player.publicData.perks = stats.perks
		end
		self.storage:save( saved )
		self.network:setClientData( saved )
		SD.perkResult = { added = added, already = already }
	end
	return true
end

-- Donne des perks à un joueur ; choice = "all" ou un nom. Renvoie le texte de réponse (« #ff5555… » = erreur).
-- (Aussi utilisé par l'écran Players : "player perk <id> [choix]".)
function SD.givePerks( player, choice )
	if not install() then
		return "#ff5555Perks only exist in Survival"
	end
	choice = string.lower( tostring( choice or "all" ) )
	local wanted = {}
	if choice == "all" then
		wanted = ORDER
	elseif CHOICES[choice] then
		wanted = { choice }
	else
		return "#ff5555Unknown perk: " .. choice .. " (all, " .. table.concat( ORDER, ", " ) .. ")"
	end
	SD.perkResult = nil
	pcall( sm.event.sendToPlayer, player, "sv_sd_perks", wanted, sm.event.types.instant )
	local result = SD.perkResult
	if not result then
		return "#ff5555The player script did not answer"
	end
	if result.error then
		return result.error
	end
	if #result.added == 0 then
		return #wanted > 1 and "Already has every perk" or ( "Already has " .. result.already[1] )
	end
	return "Perk" .. ( #result.added > 1 and "s" or "" ) .. " given: " .. table.concat( result.added, ", " )
end

SD.simple( {
	name = "/perk",
	guest = "self",
	help = "Give yourself burger perks: /perk all, or bonus_health, hammer_speed, fall_protection, high_jump",
	params = { { "string", "perk", true } },
	run = function( game, args, player )
		return SD.givePerks( player, args[1] )
	end
} )
