// SPDX-License-Identifier: GPL-3.0-or-later
// Détection des mises à jour Steam de Scrap Mechanic.
// Steam note le numéro de version du jeu ("buildid") dans steamapps/appmanifest_387990.acf.
// ScrapDeck garde le dernier numéro vu : s'il change, le jeu a été mis à jour. Une mise à jour remet
// les fichiers d'origine du jeu : les mods « fichiers » sautent, et le connecteur peut être à réinstaller.
// Si le fichier de Steam est introuvable, on se rabat sur la taille et la date de ScrapMechanic.exe.
const fs = require('fs');
const path = require('path');

const STEAM_APP_ID = '387990';

function readBuild(gameDir) {
  if (!gameDir) return null;
  // gameDir = .../steamapps/common/Scrap Mechanic -> .../steamapps/appmanifest_387990.acf
  const manifest = path.join(gameDir, '..', '..', `appmanifest_${STEAM_APP_ID}.acf`);
  try {
    const text = fs.readFileSync(manifest, 'utf8');
    const build = /"buildid"\s+"(\d+)"/.exec(text);
    const updated = /"LastUpdated"\s+"(\d+)"/.exec(text);
    if (build) return { build: build[1], updatedAt: updated ? Number(updated[1]) * 1000 : null };
  } catch {
    // pas de fichier Steam : on essaie l'exe
  }
  try {
    const stat = fs.statSync(path.join(gameDir, 'Release', 'ScrapMechanic.exe'));
    return { build: `exe-${stat.size}-${Math.floor(stat.mtimeMs / 1000)}`, updatedAt: stat.mtimeMs };
  } catch {
    return null;
  }
}

// Compare avec la version déjà vue. Renvoie la mise à jour pas encore confirmée par l'utilisateur
// ({ from, to, updatedAt, fresh }), ou null. fresh = true si on vient juste de la découvrir.
function checkGameUpdate(store, gameDir) {
  const now = readBuild(gameDir);
  if (!now) return null;
  const known = store.getSetting('game_build');
  let fresh = false;
  if (!known) {
    store.setSetting('game_build', now.build);   // premier lancement : rien à comparer
  } else if (known !== now.build) {
    store.setSetting('game_build', now.build);
    store.setSetting('game_update_pending', JSON.stringify({ from: known, to: now.build, updatedAt: now.updatedAt }));
    store.addLog('Game update', `Scrap Mechanic was updated (build ${known} -> ${now.build})`, null);
    fresh = true;
  }
  const pending = store.getSetting('game_update_pending');
  if (!pending) return null;
  try {
    return { ...JSON.parse(pending), fresh };
  } catch {
    return null;
  }
}

function acknowledgeGameUpdate(store) {
  store.setSetting('game_update_pending', '');
}

module.exports = { readBuild, checkGameUpdate, acknowledgeGameUpdate };
