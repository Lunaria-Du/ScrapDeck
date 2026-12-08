// SPDX-License-Identifier: GPL-3.0-or-later
// Copies de sauvegarde automatiques des parties de Scrap Mechanic.
// Quand une partie se charge, ScrapDeck en copie le fichier .db dans son propre dossier
// (pas dans le dossier Save du jeu : il est synchronisé avec Steam Cloud).
const fs = require('fs');
const path = require('path');

const APP_ID = '387990';

// Dernière partie ouverte, d'après le journal du jeu ("Fetching game info for: '<chemin>.db'")
function loadedSaveFromLog(gameDir) {
  let logFile;
  try {
    const dir = path.join(gameDir, 'Logs');
    const files = fs.readdirSync(dir).filter((f) => /^game-.*\.log$/.test(f)).sort();
    logFile = path.join(dir, files[files.length - 1]);
  } catch (error) {
    return null;
  }
  let text;
  try {
    text = fs.readFileSync(logFile, 'utf8');
  } catch (error) {
    return null;
  }
  const matches = [...text.matchAll(/Fetching game info for: '(.+?\.db)'?\s*$/gm)];
  if (!matches.length) return null;
  return toLocalPath(gameDir, matches[matches.length - 1][1]);
}

// Le journal donne un chemin Windows. Sous Linux, le jeu tourne dans Proton : le disque C:
// est le dossier steamapps/compatdata/387990/pfx/drive_c
function toLocalPath(gameDir, windowsPath) {
  if (process.platform === 'win32') return windowsPath.replace(/\//g, '\\');
  const steamapps = path.resolve(gameDir, '..', '..');
  const driveC = path.join(steamapps, 'compatdata', APP_ID, 'pfx', 'drive_c');
  return path.join(driveC, windowsPath.replace(/^[A-Za-z]:\//, ''));
}

// Date locale pour le nom du fichier : 2026-11-11_14-05-30
const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
};
const safeName = (name) => name.replace(/[<>:"/\\|?*]/g, '_');

// Copie le fichier, en vérifiant qu'il n'a pas changé pendant la copie (le jeu peut enregistrer)
function copyStable(from, to) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = fs.statSync(from);
    fs.copyFileSync(from, to);
    const after = fs.statSync(from);
    if (before.mtimeMs === after.mtimeMs && before.size === after.size && fs.statSync(to).size === after.size) return after.size;
  }
  throw new Error('the save kept changing during the copy');
}

// Fait une copie de la partie ouverte. Renvoie { ok, text, saveName, file, size }
// automatic : copie automatique (nom <partie>_<date>.db) ; sinon copie manuelle (<partie>_manual_<date>.db).
// Seules les copies automatiques sont supprimées quand il y en a plus que "keep" (24/11 : avant, une copie
// automatique pouvait effacer une copie faite avec « Back up now »). keepFiles : les copies manuelles
// d'avant ce changement (même nom que les automatiques), retrouvées dans la base.
function backupLoadedSave({ gameDir, backupDir, keep, automatic = true, keepFiles = new Set() }) {
  const save = gameDir && loadedSaveFromLog(gameDir);
  if (!save) return { ok: false, text: 'Cannot find which world is loaded (game log)' };
  if (!fs.existsSync(save)) return { ok: false, text: `Save file not found: ${path.basename(save)}` };

  const saveName = path.basename(save, '.db');
  const folder = path.join(backupDir, safeName(saveName));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, `${safeName(saveName)}_${automatic ? '' : 'manual_'}${stamp()}.db`);
  let size;
  try {
    size = copyStable(save, file);
  } catch (error) {
    try { fs.unlinkSync(file); } catch (ignored) { /* rien */ }
    return { ok: false, text: `Backup failed: ${error.message}` };
  }

  // On ne garde que les "keep" copies automatiques les plus récentes de cette partie
  const prefix = `${safeName(saveName)}_`;
  const isAutomatic = (f) => f.startsWith(prefix) && f.endsWith('.db') && /^\d{4}-\d{2}-\d{2}_/.test(f.slice(prefix.length))
    && !keepFiles.has(path.join(folder, f));
  const old = fs.readdirSync(folder).filter(isAutomatic).sort().reverse().slice(keep);
  for (const name of old) {
    try { fs.unlinkSync(path.join(folder, name)); } catch (ignored) { /* rien */ }
  }
  const mb = (size / 1024 / 1024).toFixed(1);
  return { ok: true, text: `Backed up "${saveName}" (${mb} MB)`, saveName, file, size };
}

// Remet une copie à la place de la partie (jeu fermé). D'abord une copie de sécurité de la partie actuelle.
// Renvoie { ok, text, safety: { saveName, file, size } }
function restoreBackup({ gameDir, backupDir, file, saveName }) {
  if (!fs.existsSync(file)) return { ok: false, text: 'This copy no longer exists on the disk' };
  const loaded = gameDir && loadedSaveFromLog(gameDir);
  if (!loaded) return { ok: false, text: 'Cannot find the game\'s Save folder (load any world once, then try again)' };
  // Le fichier de la partie : même dossier que la dernière partie ouverte, nom de la partie copiée
  const target = path.join(path.dirname(loaded), `${saveName}.db`);
  if (!fs.existsSync(target)) return { ok: false, text: `The world "${saveName}" was not found in the game's Save folder` };
  const folder = path.join(backupDir, safeName(saveName));
  fs.mkdirSync(folder, { recursive: true });
  const safety = path.join(folder, `${safeName(saveName)}_before-restore_${stamp()}.db`);
  let size;
  try {
    size = copyStable(target, safety);
    fs.copyFileSync(file, target);
  } catch (error) {
    return { ok: false, text: `Restore failed: ${error.message}` };
  }
  const mb = (fs.statSync(target).size / 1024 / 1024).toFixed(1);
  return { ok: true, text: `Restored "${saveName}" (${mb} MB); the previous state was kept as a copy`, safety: { saveName, file: safety, size } };
}

// Supprime une copie du disque (renvoie { ok, text })
function deleteBackup(file) {
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch (error) {
    return { ok: false, text: `Could not delete the copy: ${error.message}` };
  }
  return { ok: true, text: `Deleted the copy ${path.basename(file)}` };
}

module.exports = { backupLoadedSave, loadedSaveFromLog, restoreBackup, deleteBackup };
