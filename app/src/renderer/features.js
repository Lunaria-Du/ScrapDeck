// SPDX-License-Identifier: GPL-3.0-or-later
// Liste des fonctions du Toolkit.
// order   = l'ordre envoyé au connecteur. Sans "order", la fonction n'est pas encore faite
//           et apparaît grisée ("Soon").
//   warning : la fonction marche mais a un défaut connu -> badge "Buggy", texte au survol.
// toggle  = fonction à interrupteur (l'ordre reçoit "on" ou "off").
// wip     = travail en cours : la fonction marche en partie -> badge "WIP", texte au survol.
// remember = interrupteur remis comme on l'avait laissé quand une partie se charge
// screen  = pas d'ordre : le bouton ouvre cet écran de l'application
// options = liste de choix ajoutée à l'ordre (ex. "spawn totebot"). Un bouton « Run » avec un choix n'a pas
//           de raccourci clavier (la touche ne porte pas le choix) ; un interrupteur avec un choix en a un :
//           il allume avec le dernier choix retenu par le connecteur.
// scope   = portée, badge sur la fonction : 'all' = tous les joueurs (réglage de la partie, côté
//           serveur), 'you' = toi seulement (ton personnage, ce que tu vises, ton écran)
// color   = choix d'une couleur (ajoutée à l'ordre en RRGGBB, ex. "custompaint on ff8800"), retenue.
// guest   = ce qu'un invité qui a ScrapDeck peut en faire dans la partie d'un autre (mode invité, voir
//           connector/lua/_guests.lua) : 'free' = toujours (son écran), 'local' / 'self' = si l'hôte lui
//           permet « Self only », 'all' = si l'hôte lui permet « Everything ». Sans ce champ : hôte seulement.
// Catégories (refaites le 15/11, à la demande de l'auteur) : Character (ton personnage), Game (règles de la
// partie, pour tout le monde), Creatures, Building, Mining, Display (ton écran).
window.FEATURES = [
  { category: 'Character', items: [
    { scope: 'you', name: 'Quick heal', hint: 'Restore 25 HP', guest: 'self', order: 'heal' },
    { scope: 'you', name: 'Revive', hint: 'Get up from a downed state', guest: 'self', order: 'revive' },
    { scope: 'you', name: 'Restore breath', hint: 'Refill your breath while diving', guest: 'self', order: 'breath' },
    { scope: 'you', name: 'Perks', hint: 'Burger buffs: bonus health, hammer speed, fall protection, high jump (lost on death)', guest: 'self', order: 'perk',
      options: ['all', 'bonus_health', 'hammer_speed', 'fall_protection', 'high_jump'] },
    { scope: 'you', name: 'Ragdoll', hint: 'Stay on the ground until turned off', toggle: true, guest: 'self', order: 'ragdoll' },
    { scope: 'you', name: 'Speed hack', hint: 'Walk and run faster (speed multiplier)', toggle: true, guest: 'local', order: 'speed',
      options: ['1.5', '2', '3', '5', '10'] },
    { scope: 'you', name: 'No clip', hint: 'Fly through everything: Space up, Ctrl down, Shift fast', toggle: true, guest: 'local', order: 'noclip' },
    { scope: 'you', name: 'Mark position', hint: 'Save where you stand', guest: 'self', order: 'mark' },
    { scope: 'you', name: 'Recall', hint: 'Back to the marked position', guest: 'self', order: 'recall' },
    { scope: 'you', name: 'Waypoint teleport', hint: 'Warehouses, Growlabs, Hideout, quests, beacons...', screen: 'positions', guest: 'self' },
    { scope: 'you', name: 'Retrieve death bag', hint: 'Bring your death bags to you', guest: 'self', order: 'bags' },
    { scope: 'you', name: 'Pick up loot around', hint: 'Every loot item on the ground around you goes to your inventory (not ore chunks)', guest: 'self', order: 'loot',
      options: ['15', '30', '60', '100'] },
    { scope: 'you', name: 'Activate target object', hint: 'Keycard readers, elevator buttons...', guest: 'all', order: 'activate' },
  ] },
  { category: 'Game', items: [
    { scope: 'all', name: 'Invulnerable', hint: 'No damage', toggle: true, remember: true, order: 'invulnerable' },
    { scope: 'all', name: 'Infinite ammo', hint: 'Ammo is not consumed', toggle: true, remember: true, order: 'infammo' },
    { scope: 'all', name: 'Infinite fuel', hint: 'Fuel is not consumed', toggle: true, remember: true, order: 'inffuel' },
    { scope: 'all', name: 'No raids', hint: 'Crops grow without raids', toggle: true, remember: true, order: 'noraids' },
    { scope: 'all', name: 'No aggro', hint: 'Bots cannot target players', toggle: true, remember: true, order: 'noaggro' },
    { scope: 'all', name: 'Disable Seeker Bot', hint: 'No Seeker Bot at all', toggle: true, remember: true, order: 'noseeker' },
    { scope: 'all', name: 'Time of day', hint: 'Set the time: noon, dawn, morning, evening, night, midnight (Survival and Creative)', order: 'timeofday',
      options: ['noon', 'dawn', 'morning', 'evening', 'night', 'midnight'] },
    { scope: 'all', name: 'Weather', hint: 'Rain, thunder, clear, cloudy or drizzle, for a while (Survival and Creative)', order: 'weather',
      options: ['clear', 'rain', 'thunder', 'cloudy', 'drizzle'] },
    { scope: 'all', name: 'Freeze time', hint: 'Stop the day cycle (Survival and Creative)', toggle: true, remember: true, order: 'freezetime' },
    { scope: 'all', name: 'All recipes unlocked', hint: 'Every Craftbot recipe, temporary', toggle: true, remember: true, order: 'allrecipes' },
    { scope: 'all', name: 'Creative inventory', hint: 'Unlimited inventory', toggle: true, remember: true, order: 'creative' },
    { scope: 'all', name: 'No building restrictions', hint: 'Build and remove anywhere', toggle: true, remember: true, order: 'norestrictions' },
  ] },
  { category: 'Creatures', items: [
    { scope: 'you', name: 'Kill target', hint: 'The creature you aim at: kill (loot and parts, tiny blast) or delete (just remove it)', guest: 'all', order: 'kill',
      options: ['kill', 'delete'] },
    { scope: 'you', name: 'Kill around', hint: 'Every creature around you (not the Wocs): kill or delete, radius in m', guest: 'all', order: 'killaround',
      options: ['kill 15', 'kill 50', 'kill 200', 'delete 15', 'delete 50', 'delete 200'] },
    { scope: 'you', name: 'Unit spawner', hint: 'Where you look, 10 m max', guest: 'all', order: 'spawn', options: [
      'totebot', 'toteleaf', 'totered', 'toteyellow', 'toteblue', 'haybot', 'tapebot', 'redtapebot',
      'yellowtapebot', 'greentapebot', 'farmbot', 'trashbot', 'trashball', 'cablebot', 'minerbot',
      'seedbot', 'lootbot', 'worm', 'woc', 'babywoc' ] },
  ] },
  { category: 'Building', items: [
    { scope: 'you', name: 'Copy target object', hint: 'Part or block you aim at, into your inventory', guest: 'self', order: 'copy' },
    { scope: 'you', name: 'Bulk paint', hint: 'Paint one part with the Paint Tool, the rest follows: section (welded to it), block (same type everywhere), colour (same colour everywhere), block+colour, all', toggle: true, guest: 'all', order: 'bulkpaint',
      options: ['section', 'block', 'colour', 'block+colour', 'all'],
      warning: 'Single-cell blocks attached to a bearing, piston or spring may only show their new colour on your screen (host only) after a trip on the Lift. Other players see it right away.' },
    { scope: 'you', name: 'Undo bulk paint', hint: 'Put back the colours your last bulk paint changed', guest: 'all', order: 'paintundo' },
    { scope: 'you', name: 'Mirror build', hint: 'On your Lift, what you place, remove, paint or wire on one side is mirrored on the other (x, y, or both: 4 copies). A ghost plate shows the mirror', toggle: true, guest: 'self', wip: 'Work in progress: not fully tested in game yet. Wiring is copied, but settings (motor speed…) are not; bearings are not removed in mirror.', order: 'mirrorbuild',
      options: ['x', 'y', 'xy'] },
    { name: 'Block replacement', hint: 'Swap a block in place' },
    { scope: 'you', name: 'Toggle destructibility', hint: 'Creation you aim at (saved in the world)', guest: 'all', order: 'indestructible' },
    { scope: 'you', name: 'Lift import & delete', hint: 'Blueprint import and creation delete on the Lift (Survival). Reload the world to apply', toggle: true, guest: 'local', order: 'liftmenu' },
    { scope: 'you', name: 'No lift limits', hint: 'Place the Lift anywhere, raise it up to 62 m', toggle: true, remember: true, guest: 'local', order: 'liftlimits' },
    { scope: 'you', name: 'Custom paint swatch', hint: 'Your color in the last swatch of the Paint Tool (bottom right)', toggle: true, remember: true, guest: 'local', order: 'custompaint', color: true },
  ] },
  { category: 'Mining', items: [
    { scope: 'you', name: 'Super Hammer', hint: 'Your hammer digs every material in a 4.5 m radius (ore drops on the ground) a bit above where you aim, breaks every ore and deposit in one hit (crystalium, Matrixium, Disconite included), hits bots harder. Bedrock needs Destructible bedrock', toggle: true, guest: 'self', wip: 'Work in progress: the digging size and strength are still being tuned.', order: 'superhammer' },
    { scope: 'all', name: 'Easy Prospector', hint: '15 s per ore and much less water (only near a player)', toggle: true, remember: true, order: 'prospector' },
    { scope: 'all', name: 'Destructible bedrock', hint: 'Drills, Super Hammer and the normal hammer dig every terrain, bedrock included', toggle: true, remember: true, order: 'bedrock' },
    { scope: 'all', name: 'Claygun material', hint: 'What the Claygun shoots (depends on the world)', toggle: true, order: 'claygun',
      options: ['rock1', 'rock2', 'rock3', 'rich', 'ore1', 'ore2', 'bedrock'] },
    { scope: 'all', name: 'Ore Collector ingots', hint: 'Ore Collectors also pick up ingots', toggle: true, remember: true, order: 'orecollector' },
    { scope: 'you', name: 'Mine compass', hint: 'On your compass in the mines: the gems, the Mining hub stations, elevators and structures all the time; Matrixium, Disconite, crystalium and coralium when you are near (host only)', toggle: true, remember: true, wip: 'New: icon positions still to be checked in game.', order: 'minecompass' },
  ] },
  { category: 'Display', items: [
    { scope: 'you', name: 'Surface compass', hint: 'On your compass: the places around you (warehouses, ruins, camps, Growlabs, stations…), up to this distance in meters (host only)', toggle: true, remember: true, wip: 'New: still to be checked in game.', order: 'surfacecompass',
      options: ['150', '300', '500', '1000'] },
    { scope: 'you', name: 'Full bright', hint: 'No fog, full lighting (your screen only)', toggle: true, remember: true, guest: 'free', order: 'fullbright' },
    { scope: 'you', name: 'No fog', hint: 'Remove the fog, keep the normal lighting (your screen only)', toggle: true, remember: true, guest: 'free', order: 'nofog' },
    { scope: 'you', name: 'Unlimited render distance', hint: 'Draw the world up to its border (your screen only, heavier)', toggle: true, remember: true, guest: 'free', order: 'renderdist' },
    { scope: 'you', name: 'Unlimited LOD range', hint: 'Keep distant objects visible (your screen only)', toggle: true, remember: true, guest: 'free', order: 'lodrange' },
    { scope: 'you', name: 'Full detail', hint: 'Most detailed models at any distance (your screen only)', toggle: true, remember: true, guest: 'free', order: 'fulldetail' },
  ] },
];
