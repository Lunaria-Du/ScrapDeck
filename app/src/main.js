// SPDX-License-Identifier: GPL-3.0-or-later
// Programme principal de ScrapDeck : ouvre la fenêtre, tient la liaison avec le jeu
// et la base de données locale.
const { app, BrowserWindow, ipcMain, Menu, shell, dialog, safeStorage, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { Connector, HOST, PORT } = require('./connector');
const { DemoConnector } = require('./demo');
const { Store } = require('./db');
const { findGameDir, isGameDir } = require('./gamedir');
const { backupLoadedSave, loadedSaveFromLog, restoreBackup, deleteBackup } = require('./saves');
const { Blueprints } = require('./blueprints');
const installer = require('./install');
const gameItems = require('./items');
const crypto = require('crypto');
const { checkGameUpdate, acknowledgeGameUpdate, readBuild } = require('./gameupdate');
const { ModManager } = require('./mods');
const changelog = require('./changelog');

// Module IA détachable : s'il est absent (dossier src/ai supprimé), l'application marche sans
let ai = null;
try {
  ai = require('./ai');
} catch (error) {
  console.log('AI module not available:', error.message);
}

let win = null;
let link = null;       // liaison en cours (vrai jeu ou démo)
let store = null;      // base de données locale
let demo = process.argv.includes('--demo');
let diagnoser = null;  // module IA (si présent)

const dataDir = () => app.getPath('userData');
const dbFile = () => path.join(dataDir(), 'scrapdeck.db');

// Ancienne version (0.2 / 0.3) : les raccourcis étaient dans settings.json. On les reprend une fois.
function importOldSettings() {
  const file = path.join(dataDir(), 'settings.json');
  try {
    const old = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [feature, key] of Object.entries(old.hotkeys || {})) store.setHotkey(feature, key);
    fs.renameSync(file, `${file}.imported`);
    store.addLog('Database', 'Hotkeys imported from settings.json', null);
  } catch (error) {
    // rien à reprendre
  }
}

// Envoie la liste complète des raccourcis au connecteur (c'est lui qui écoute le clavier en jeu)
function pushHotkeys() {
  if (!link || link.status.state === 'offline') return;
  const list = Object.entries(store.getHotkeys()).map(([feature, key]) => `${key.mods}+${key.vk}=${feature}`);
  link.send(['hotkeys', ...list].join(' '));
}

// ---------------------------------------------------------------- Dossier du jeu
function gameDir() {
  const chosen = store.getSetting('game_dir');
  if (chosen && isGameDir(chosen)) return chosen;
  return findGameDir();
}

function currentState() {
  return {
    ...link.status, demo, address: `${HOST}:${PORT}`, appVersion: app.getVersion(), dbFile: dbFile(),
    gameDir: gameDir(), ai: aiSettings(),
  };
}

// ---------------------------------------------------------------- Installation du connecteur dans le jeu
// Fichiers emportés par ScrapDeck (connecteur + chargeur de mods), voir install.js
const resourcesDir = () => (app.isPackaged
  ? path.join(process.resourcesPath, 'resources')
  : path.join(__dirname, '..', 'resources'));

function installCheck() {
  const state = installer.check(gameDir(), resourcesDir());
  // Le connecteur du jeu est celui de cette version : on le retient, pour le « What's new » de la
  // prochaine mise à jour (les versions plus récentes que celle-ci)
  if (store && state.connector === 'ok' && store.getSetting('connector_app_version') !== app.getVersion()) {
    store.setSetting('connector_app_version', app.getVersion());
  }
  return state;
}

// ---------------------------------------------------------------- Journal des changements, nouvelles versions
let releaseCheck = null;   // une seule demande à GitHub par lancement
ipcMain.handle('changelog', (_event, which) => {
  const entries = changelog.readChangelog(resourcesDir());
  const since = which === 'connector' ? store.getSetting('connector_app_version') : null;
  return {
    appVersion: app.getVersion(),
    since,
    entries: which === 'connector' ? changelog.entriesSince(entries, since, app.getVersion())
      : entries.filter((e) => changelog.compareVersions(e.version, app.getVersion()) <= 0),
  };
});
ipcMain.handle('app-update-check', () => {
  if (demo || store.getSetting('update_check', '1') === '0') return null;
  if (!releaseCheck) {
    releaseCheck = changelog.latestRelease().then((release) => {
      if (!release || changelog.compareVersions(release.version, app.getVersion()) <= 0) return null;
      store.addLog('New version', `ScrapDeck ${release.version} is available (you have ${app.getVersion()})`, true);
      return { ...release, current: app.getVersion(), lines: changelog.releaseLines(release.notes) };
    });
  }
  return releaseCheck;
});
ipcMain.handle('open-release', (_event, url) => {
  const target = String(url || '');
  return shell.openExternal(target.startsWith(`${changelog.RELEASES_URL}/`) ? target : changelog.RELEASES_URL);
});

// ---------------------------------------------------------------- Copies de sauvegarde
const BACKUP_MIN_GAP_MINUTES = 30;   // pas deux copies automatiques de la même partie en 30 min
const backupDir = () => path.join(dataDir(), 'backups');
const backupKeep = () => Math.max(1, Math.min(50, parseInt(store.getSetting('backup_keep', '5'), 10) || 5));

function backupNow(automatic) {
  const result = backupLoadedSave({ gameDir: gameDir(), backupDir: backupDir(), keep: backupKeep(),
    automatic, keepFiles: store.manualBackupFiles() });
  if (result.ok) store.addBackup({ ...result, automatic });
  store.addLog(automatic ? 'Automatic backup' : 'Backup', result.text, result.ok);
  sendToWindow('backup-done', result);
  return result;
}

function autoBackup() {
  if (store.getSetting('backup_auto', '1') !== '1' || link.status.state !== 'ready') return;
  const dir = gameDir();
  const save = dir && loadedSaveFromLog(dir);
  if (save && store.minutesSinceBackup(path.basename(save, '.db')) < BACKUP_MIN_GAP_MINUTES) return;
  backupNow(true);
}

// ---------------------------------------------------------------- Réglages de l'IA
// La clé est chiffrée par le système quand c'est possible (trousseau Linux, DPAPI Windows)
function saveKey(key) {
  if (!key) { store.setSetting('ai_key', ''); return; }
  if (safeStorage.isEncryptionAvailable()) {
    store.setSetting('ai_key', `enc:${safeStorage.encryptString(key).toString('base64')}`);
  } else {
    store.setSetting('ai_key', `plain:${key}`);
  }
}

function readKey() {
  const value = store.getSetting('ai_key', '') || '';
  try {
    if (value.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
    if (value.startsWith('plain:')) return value.slice(6);
  } catch (error) {
    console.error('Cannot read the AI key:', error.message);
  }
  return '';
}

function aiSettings() {
  return {
    available: Boolean(ai),
    enabled: store.getSetting('ai_enabled', '1') === '1',
    auto: store.getSetting('ai_auto', '1') === '1',
    hasKey: Boolean(readKey()),
    model: store.getSetting('ai_model', '') || '',
  };
}

// Lance un diagnostic et garde le résultat. trigger : pourquoi on le lance (texte pour l'IA)
async function runDiagnosis(trigger) {
  const settings = aiSettings();
  if (!diagnoser || !settings.enabled) return { ok: false, text: 'AI diagnosis is turned off' };
  sendToWindow('ai-busy', true);
  const result = await diagnoser.diagnose({
    key: readKey(), model: settings.model, gameDir: gameDir(), state: currentState(),
    recentLog: store.recentLog(40), trigger,
  });
  sendToWindow('ai-busy', false);
  if (result.ok) {
    store.addDiagnosis(result);
    store.addLog('AI diagnosis', result.summary, result.status === 'no_problem' ? true : null);
  } else {
    store.addLog('AI diagnosis', result.text, false);
  }
  sendToWindow('ai-result', result.ok ? store.latestDiagnosis() : result);
  return result;
}

// ---------------------------------------------------------------- Détection automatique des problèmes
// Toutes les 5 s : nouvelle erreur dans le journal du connecteur, ou jeu lancé mais connecteur injoignable.
// Au plus un diagnostic automatique toutes les 10 minutes, et jamais deux fois pour le même problème.
const watch = { logSize: null, offlineSince: null, lastAuto: 0, lastSignature: '' };
const AUTO_COOLDOWN_MS = 10 * 60 * 1000;
const OFFLINE_LIMIT_MS = 45 * 1000;
const ERROR_LINE = /error|FAILED|missing function|cannot|doing nothing|no \.lua file/i;

function autoTrigger(signature, trigger) {
  const settings = aiSettings();
  if (!diagnoser || !settings.enabled || !settings.auto || !settings.hasKey) return;
  if (Date.now() - watch.lastAuto < AUTO_COOLDOWN_MS || signature === watch.lastSignature) return;
  watch.lastAuto = Date.now();
  watch.lastSignature = signature;
  runDiagnosis(`Automatic: ${trigger}`);
}

function checkForProblems() {
  if (demo) return;
  const dir = gameDir();
  if (!dir) return;

  // 1. Nouvelles lignes d'erreur dans ScrapDeck.log (réécrit à chaque lancement du jeu)
  const logFile = path.join(dir, 'Release', 'DLLModules', 'ScrapDeck.log');
  try {
    const size = fs.statSync(logFile).size;
    if (watch.logSize === null) watch.logSize = size;            // au démarrage : on ne relit pas le passé
    if (size < watch.logSize) watch.logSize = 0;                 // nouveau lancement du jeu
    if (size > watch.logSize) {
      const handle = fs.openSync(logFile, 'r');
      const buffer = Buffer.alloc(Math.min(size - watch.logSize, 64 * 1024));
      fs.readSync(handle, buffer, 0, buffer.length, watch.logSize);
      fs.closeSync(handle);
      watch.logSize = size;
      const errorLine = buffer.toString('utf8').split(/\r?\n/).find((line) => ERROR_LINE.test(line));
      if (errorLine) {
        autoTrigger(`log:${errorLine.replace(/^\[[\d:]+\] /, '').replace(/#?\d+/g, '')}`,
          `new error line in the connector log: "${errorLine}"`);
      }
    }
  } catch (error) {
    // pas de journal : le jeu n'a jamais tourné avec le connecteur
  }

  // 2. Le jeu tourne (son journal bouge) mais le connecteur ne répond pas depuis 45 s
  if (link.status.state === 'offline') {
    if (!watch.offlineSince) watch.offlineSince = Date.now();
    const gameLog = ai && require('./ai/context').newestGameLog(dir);
    const gameRunning = gameLog && Date.now() - gameLog.mtime < 20000;
    if (gameRunning && Date.now() - watch.offlineSince > OFFLINE_LIMIT_MS) {
      autoTrigger(`offline:${path.basename(gameLog.file)}`,
        'the game seems to be running (its log is being written) but ScrapDeck cannot connect to the connector for 45 seconds');
    }
  } else {
    watch.offlineSince = null;
  }
}

function sendToWindow(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}

// Choisit la liaison : le vrai jeu ou le faux jeu du mode démo
function useLink(isDemo) {
  if (link) {
    link.removeAllListeners();
    link.stop();
  }
  demo = isDemo;
  link = isDemo ? new DemoConnector() : new Connector({ token: connectorToken() });
  link.on('auth-failed', (text) => store.addLog('Security', `The connector refused our token (${text}). Close the game, then reinstall the connector from Settings.`, false));
  let wasOffline = true;
  let wasReady = false;
  link.on('status', (status) => {
    // À chaque nouvelle connexion au jeu, on lui redonne nos raccourcis, et on regarde si Steam
    // vient de mettre le jeu à jour (ScrapDeck a pu rester ouvert pendant la mise à jour)
    if (wasOffline && status.state !== 'offline') {
      pushHotkeys();
      if (!demo) notifyGameUpdate(true);
    }
    wasOffline = status.state === 'offline';
    // Une partie vient d'être chargée : copie de sauvegarde (après quelques secondes de chargement),
    // et on redonne au jeu ce qu'on permet aux invités qui ont ScrapDeck (mode invité)
    if (!wasReady && status.state === 'ready' && !demo) setTimeout(() => autoBackup(), 5000);
    if (!wasReady && status.state === 'ready') pushGuestLevels();
    wasReady = status.state === 'ready';
    sendToWindow('status', currentState());
  });
  link.on('event', (data) => sendToWindow('game-event', data));
  link.start();
  sendToWindow('status', currentState());
}

// Mise à jour Steam du jeu. onlyNew : ne prévenir que si on vient de la découvrir
// (au démarrage, on rappelle aussi une mise à jour pas encore confirmée par l'utilisateur).
function notifyGameUpdate(onlyNew) {
  const update = checkGameUpdate(store, gameDir());
  if (update && (update.fresh || !onlyNew)) sendToWindow('game-updated', update);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1260,
    height: 780,
    minWidth: 820,
    minHeight: 520,
    backgroundColor: '#151618',
    title: 'ScrapDeck',
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// ---------------------------------------------------------------- Jeu
ipcMain.handle('get-state', () => currentState());
ipcMain.handle('order', (_event, text) => link.send(text));
ipcMain.handle('set-demo', (_event, on) => {
  useLink(Boolean(on));
  return currentState();
});

// ---------------------------------------------------------------- Mode invité
// Les niveaux retenus sont envoyés au jeu : "guests set <nom encodé>=<niveau> ...".
// Chez un invité, le jeu répond simplement que c'est réservé à l'hôte : sans importance.
const GUEST_LEVELS = new Set(['none', 'self', 'all']);
function pushGuestLevels() {
  const levels = store.getGuestLevels();
  const parts = Object.entries(levels).map(([name, level]) => `${encodeURIComponent(name)}=${level}`);
  return link.send(`guests set ${parts.join(' ')}`.trim());
}
ipcMain.handle('guest-levels', () => store.getGuestLevels());
ipcMain.handle('guest-level-set', async (_event, name, level) => {
  const clean = String(name || '').slice(0, 100);
  if (!clean) return store.getGuestLevels();
  store.setGuestLevel(clean, GUEST_LEVELS.has(level) ? level : null);
  await pushGuestLevels();
  return store.getGuestLevels();
});

// ---------------------------------------------------------------- Listes de matériaux
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const listName = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
const quantityOf = (n) => Math.max(1, Math.min(100000, parseInt(n, 10) || 1));
ipcMain.handle('materials-list', () => store.listMaterials());
ipcMain.handle('materials-add', (_event, name) => {
  const id = store.addMaterialList(listName(name) || 'New list');
  return { id, lists: store.listMaterials() };
});
ipcMain.handle('materials-rename', (_event, id, name) => {
  if (listName(name)) store.renameMaterialList(Number(id), listName(name));
  return store.listMaterials();
});
ipcMain.handle('materials-delete', (_event, id) => { store.deleteMaterialList(Number(id)); return store.listMaterials(); });
ipcMain.handle('materials-item-set', (_event, listId, item, add) => {
  if (item && UUID_TEXT.test(String(item.uuid))) {
    store.setMaterialItem(Number(listId), {
      name: String(item.name || item.uuid).slice(0, 80), uuid: String(item.uuid).toLowerCase(), quantity: quantityOf(item.quantity),
    }, Boolean(add));
  }
  return store.listMaterials();
});
ipcMain.handle('materials-item-remove', (_event, id) => { store.removeMaterialItem(Number(id)); return store.listMaterials(); });
ipcMain.handle('materials-item-check', (_event, id, checked) => { store.checkMaterialItem(Number(id), Boolean(checked)); return store.listMaterials(); });
ipcMain.handle('materials-uncheck', (_event, listId) => { store.uncheckMaterials(Number(listId)); return store.listMaterials(); });

// ---------------------------------------------------------------- Blueprints
const blueprints = () => new Blueprints({ gameDir: gameDir(), dataDir: dataDir() });
const blueprintIcons = new Map();   // chemin -> image réduite (data URL)
const safely = (run) => { try { return run(); } catch (error) { return { ok: false, text: error.message }; } };
ipcMain.handle('blueprints-list', () => safely(() => {
  const result = blueprints().list();
  if (result.ok) for (const item of result.items) { item.hasIcon = Boolean(item.icon); item.readOnly = item.source === 'workshop'; delete item.icon; }
  return result;
}));
ipcMain.handle('blueprint-icon', (_event, id) => {
  const dir = blueprints().dirOf(String(id));
  if (!dir) return null;
  const file = path.join(dir, 'icon.png');
  if (!blueprintIcons.has(file)) {
    try {
      const image = nativeImage.createFromPath(file);
      blueprintIcons.set(file, image.isEmpty() ? null : image.resize({ width: 128, quality: 'best' }).toDataURL());
    } catch {
      blueprintIcons.set(file, null);
    }
  }
  return blueprintIcons.get(file);
});
ipcMain.handle('blueprint-materials', (_event, id) => safely(() => blueprints().materials(String(id))));
ipcMain.handle('blueprint-edit', (_event, id, fields) => safely(() => blueprints().edit(String(id), fields || {})));
ipcMain.handle('blueprint-trash', (_event, id) => safely(() => blueprints().trash(String(id))));
ipcMain.handle('blueprint-restore', (_event, entry) => safely(() => blueprints().restore(String(entry))));
// Nouvelle liste de matériaux avec tout ce qu'il faut pour construire ce blueprint
ipcMain.handle('blueprint-to-list', (_event, id, name) => safely(() => {
  const result = blueprints().materials(String(id));
  if (!result.ok) return result;
  const listId = store.addMaterialList(listName(name) || 'Blueprint');
  let unknown = 0;
  for (const item of result.items) {
    if (!UUID_TEXT.test(item.uuid)) continue;
    if (!item.known) { unknown += 1; continue; }   // pièce d'un mod ou d'une ancienne version : on ne peut pas la donner
    store.setMaterialItem(listId, { name: item.title.toLowerCase().replace(/\s+/g, '_'), uuid: item.uuid, quantity: Math.min(100000, item.quantity) });
  }
  return { ok: true, id: listId, text: `List created with ${result.items.length - unknown} kinds of items${unknown ? ` (${unknown} unknown to the game left out)` : ''}` };
}));
// Image choisie par l'utilisateur : n'importe quelle image (PNG, JPG…), mise au carré 256 × 256 sans la
// déformer (bords transparents), puis enregistrée en icon.png
ipcMain.handle('blueprint-icon-set', async (_event, id) => {
  const pick = await dialog.showOpenDialog(win, { title: 'Image for this blueprint', properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }] });
  if (pick.canceled || !pick.filePaths[0]) return { ok: false, text: '' };
  const SIZE = 256;
  const image = nativeImage.createFromPath(pick.filePaths[0]);
  if (image.isEmpty()) return { ok: false, text: 'This file is not an image ScrapDeck can read' };
  const { width, height } = image.getSize();
  const scale = SIZE / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const bgra = image.resize({ width: w, height: h, quality: 'best' }).toBitmap();
  const pixels = Buffer.alloc(SIZE * SIZE * 4);
  const ox = Math.floor((SIZE - w) / 2);
  const oy = Math.floor((SIZE - h) / 2);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const o = ((y + oy) * SIZE + (x + ox)) * 4;
      pixels[o] = bgra[i + 2]; pixels[o + 1] = bgra[i + 1]; pixels[o + 2] = bgra[i]; pixels[o + 3] = bgra[i + 3];
    }
  }
  const result = safely(() => blueprints().setIcon(String(id), png.encode({ width: SIZE, height: SIZE, pixels })));
  blueprintIcons.clear();
  return result;
});
ipcMain.handle('blueprint-icon-reset', (_event, id) => {
  const result = safely(() => blueprints().resetIcon(String(id)));
  blueprintIcons.clear();
  return result;
});

// Copie en miroir d'un blueprint (enregistrée comme nouveau blueprint)
ipcMain.handle('blueprint-mirror', (_event, id, axis) => safely(() => blueprints().mirror(String(id), Math.max(0, Math.min(2, axis | 0)))));
// Le faire apparaître sur le Lift : le fichier est copié dans DLLModules, puis le connecteur le lit
ipcMain.handle('blueprint-spawn', async (_event, id, rotation) => {
  if (demo) return link.send(`blueprint ${rotation | 0}`);
  const staged = safely(() => blueprints().stage(String(id)));
  if (!staged.ok) return staged;
  return link.send(`blueprint ${Math.max(0, Math.min(3, rotation | 0))}`);
});

// ---------------------------------------------------------------- Succès (Achievement manager)
// La liste vient des fichiers du jeu : Data/Achievements/achievements.achievementset (nom, description,
// clé Steam, statistiques visées) et Database/stats.statsdb (type de chaque statistique). L'état réel
// (obtenu ou non, valeurs des statistiques) est demandé à Steam par le connecteur (ordres "ach …").
ipcMain.handle('achievements-list', () => {
  const dir = gameDir();
  if (!dir) return { ok: false, text: 'Game folder not found (Settings)' };
  try {
    const read = (rel) => JSON.parse(fs.readFileSync(path.join(dir, 'Data', 'Achievements', rel), 'utf8'));
    const types = {};
    for (const stat of read(path.join('Database', 'stats.statsdb')).stats || []) {
      types[stat.steamApiKey] = stat.type === 'float' ? 'f' : 'i';
    }
    const list = (read('achievements.achievementset').achievementList || []).map((a) => ({
      key: String(a.steamAPIkey || ''),
      name: String(a.name || a.steamAPIkey || '').trim(),
      description: String(a.description || ''),
      // Statistiques à atteindre (pour la progression) ; les « événements » n'en ont pas
      goals: (a.dependencies || [])
        .filter((d) => !d.isEvent && types[d.stat] && Number(d.target) > 0)
        .map((d) => ({ stat: d.stat, type: types[d.stat], target: Number(d.target) })),
    })).filter((a) => /^[A-Za-z0-9_]+$/.test(a.key));
    return { ok: true, list };
  } catch (error) {
    return { ok: false, text: `Cannot read the achievement list: ${error.message}` };
  }
});

// Image d'un succès : demandée à Steam par le connecteur ("ach icon <clé>" → pixels RGBA), puis gardée en PNG
// dans <userData>/achievement-icons/ (en couleur si obtenu, grise sinon : deux images par succès)
const png = require('./png');
ipcMain.handle('achievement-icon', async (_event, key, unlocked) => {
  if (!/^[A-Za-z0-9_]+$/.test(String(key))) return null;
  const dir = path.join(dataDir(), 'achievement-icons');
  const file = path.join(dir, `${key}-${unlocked ? 'on' : 'off'}.png`);
  try { return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`; } catch { /* pas encore gardée */ }
  if (demo) return null;
  const answer = await link.send(`ach icon ${key}`);
  const [w, h, data] = answer.ok ? answer.text.split(' ') : [];
  const width = Number(w); const height = Number(h);
  if (!width || !height || !data) return null;   // Steam ne l'a pas encore chargée : on redemandera
  const pixels = Buffer.from(data, 'base64');
  if (pixels.length !== width * height * 4) return null;
  const image = png.encode({ width, height, pixels });
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, image); } catch { /* gardée seulement en mémoire */ }
  return `data:image/png;base64,${image.toString('base64')}`;
});

// ---------------------------------------------------------------- Raccourcis
const validFeature = (name) => /^[A-Za-z0-9_]+$/.test(String(name));

ipcMain.handle('get-hotkeys', () => store.getHotkeys());
ipcMain.handle('set-hotkey', (_event, feature, binding) => {
  if (!validFeature(feature)) return store.getHotkeys();
  store.setHotkey(feature, binding && {
    mods: binding.mods | 0, vk: binding.vk | 0, label: String(binding.label).slice(0, 40),
  });
  pushHotkeys();
  return store.getHotkeys();
});
ipcMain.handle('clear-hotkeys', () => {
  store.clearHotkeys();
  pushHotkeys();
  return store.getHotkeys();
});

// ---------------------------------------------------------------- Positions
const cleanName = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);

ipcMain.handle('positions-list', () => store.listPositions());

// Demande au jeu où est le joueur, puis enregistre la position sous ce nom
ipcMain.handle('positions-add', async (_event, name) => {
  const answer = await link.send('where');
  if (!answer.ok) return answer;
  const [x, y, z, yaw, pitch, worldId] = answer.text.split(' ').map(Number);
  if ([x, y, z, yaw, pitch, worldId].some((n) => !Number.isFinite(n))) {
    return { ok: false, text: 'The game sent an invalid position' };
  }
  const finalName = cleanName(name) || `Position ${store.listPositions().length + 1}`;
  store.addPosition({ name: finalName, world_id: worldId, x, y, z, yaw, pitch });
  return { ok: true, text: `Saved "${finalName}" (${x.toFixed(0)}, ${y.toFixed(0)}, ${z.toFixed(0)})` };
});

ipcMain.handle('positions-rename', (_event, id, name) => {
  const finalName = cleanName(name);
  if (finalName) store.renamePosition(Number(id), finalName);
  return store.listPositions();
});

ipcMain.handle('positions-icon', (_event, id, icon) => {
  if (/^[a-z]{1,20}$/.test(String(icon))) store.setPositionIcon(Number(id), String(icon));
  return store.listPositions();
});

ipcMain.handle('positions-delete', (_event, id) => {
  store.deletePosition(Number(id));
  return store.listPositions();
});

ipcMain.handle('positions-teleport', async (_event, id) => {
  const p = store.getPosition(Number(id));
  if (!p) return { ok: false, text: 'This position no longer exists' };
  return link.send(`tp ${p.x} ${p.y} ${p.z} ${p.yaw} ${p.pitch} ${p.world_id}`);
});

// ---------------------------------------------------------------- Journal
ipcMain.handle('log-add', (_event, entry) => {
  store.addLog(String(entry.action).slice(0, 80), String(entry.details).slice(0, 500),
    entry.kind === 'ok' ? true : entry.kind === 'err' ? false : null);
});
ipcMain.handle('log-recent', () => store.recentLog(200));
ipcMain.handle('log-clear', () => store.clearLog());
ipcMain.handle('open-data-folder', () => shell.openPath(dataDir()));

// ---------------------------------------------------------------- Dossier du jeu et IA
// Polices du jeu, lues dans son dossier (elles ne sont pas copiées dans ScrapDeck).
// Si le jeu est introuvable, l'interface garde des polices de secours.
ipcMain.handle('game-fonts', () => {
  const dir = gameDir();
  if (!dir) return {};
  const files = {
    'Shentox:500': 'Shentox_Medium.otf',
    'Shentox:600': 'Shentox_SemiBold.otf',
    'Shentox:700': 'Shentox_Bold.otf',
    'SM Inter:500': 'Inter_Medium.otf',
  };
  const fonts = {};
  for (const [key, file] of Object.entries(files)) {
    try {
      fonts[key] = fs.readFileSync(path.join(dir, 'Data', 'Gui', 'Fonts', file));
    } catch {
      // police absente : tant pis, celle de secours sera utilisée
    }
  }
  return fonts;
});

// Icônes des balises et des repères de la carte, lues dans le dossier du jeu (pas copiées dans
// ScrapDeck). Réponse : { nom: image en data URL }, ex. { house: 'data:image/png;base64,…' }.
ipcMain.handle('game-icons', () => {
  const dir = gameDir();
  const icons = {};
  if (!dir) return icons;
  for (const [folder, prefix] of [['Beacon', 'icon_beacon_'], ['Waypoint', 'icon_waypoint_']]) {
    try {
      for (const file of fs.readdirSync(path.join(dir, 'Data', 'Gui', folder))) {
        if (!file.startsWith(prefix) || !file.endsWith('.png')) continue;
        const name = file.slice(prefix.length, -4);
        icons[name] = `data:image/png;base64,${fs.readFileSync(path.join(dir, 'Data', 'Gui', folder, file)).toString('base64')}`;
      }
    } catch {
      // dossier absent : pas d'icônes, l'interface fait sans
    }
  }
  return icons;
});

// Images des objets : le jeu les range dans de grandes planches (IconMap*.png, cases de 96 px), avec
// un fichier XML qui donne la place de chaque objet (par son uuid, lu par items.js). On découpe à la demande.
let itemAtlas = null;   // uuid -> { file, x, y, size }
const sheetImages = new Map();   // fichier -> image chargée
function loadItemAtlas() {
  if (!itemAtlas) itemAtlas = gameItems.loadAtlas(gameDir());
  return itemAtlas;
}

ipcMain.handle('item-icons', (_event, uuids) => {
  const atlas = loadItemAtlas();
  const icons = {};
  for (const uuid of (Array.isArray(uuids) ? uuids : []).slice(0, 200)) {
    const place = atlas[String(uuid).toLowerCase()];
    if (!place) continue;
    try {
      if (!sheetImages.has(place.file)) sheetImages.set(place.file, nativeImage.createFromPath(place.file));
      const sheet = sheetImages.get(place.file);
      if (sheet.isEmpty()) continue;
      icons[uuid] = sheet.crop({ x: place.x, y: place.y, width: place.size, height: place.size })
        .resize({ width: 48, height: 48, quality: 'best' }).toDataURL();
    } catch {
      // image illisible : pas d'icône pour cet objet
    }
  }
  return icons;
});

// Liste des objets du jeu dans la base (table items), relue quand les fichiers du jeu changent
function refreshItems() {
  const dir = gameDir();
  if (!dir) return;
  try {
    const mark = gameItems.fingerprint(dir);
    if (mark === store.getSetting('items_fingerprint') && store.countItems() > 0) return;
    const list = gameItems.scanItems(dir);
    if (!list.length) return;
    store.replaceItems(list);
    store.setSetting('items_fingerprint', mark);
    itemAtlas = null;
    sheetImages.clear();
    store.addLog('Items', `${list.length} items read from the game files`, null);
  } catch (error) {
    store.addLog('Items', `Could not read the game's item list: ${error.message}`, false);
  }
}
ipcMain.handle('items-search', (_event, text) => {
  const query = String(text || '').trim();
  if (query.length < 2) return [];
  return store.searchItems(query.slice(0, 60));
});
ipcMain.handle('items-info', () => ({ count: store.countItems(), gameDir: Boolean(gameDir()) }));

// Jeton de sécurité : un mot de passe au hasard, gardé dans la base et écrit dans le dossier du connecteur
// (Release/DLLModules/ScrapDeck.token). Le connecteur ne répond qu'aux applications qui le donnent en premier
// (ordre « auth ») : un autre programme du PC, ou une page web, ne peut plus lui envoyer d'ordres.
function connectorToken() {
  let token = store.getSetting('connector_token');
  if (!/^[0-9a-f]{32}$/.test(token || '')) {
    token = crypto.randomBytes(16).toString('hex');
    store.setSetting('connector_token', token);
  }
  return token;
}
function writeToken() {
  const dir = gameDir();
  if (!dir) return;
  const modules = path.join(dir, 'Release', 'DLLModules');
  if (!fs.existsSync(modules)) return;   // connecteur pas encore installé : écrit à l'installation
  const file = path.join(modules, 'ScrapDeck.token');
  const token = connectorToken();
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim() === token) return;
    fs.writeFileSync(file, `${token}\n`);
  } catch (error) {
    store.addLog('Security', `Could not write the connector token: ${error.message}`, false);
  }
}

ipcMain.handle('game-update-ack', () => {
  acknowledgeGameUpdate(store);
  return true;
});

ipcMain.handle('choose-game-dir', async () => {
  const result = await dialog.showOpenDialog(win, { title: 'Scrap Mechanic folder', properties: ['openDirectory'] });
  if (result.canceled || !result.filePaths[0]) return { ok: false, text: '' };
  if (!isGameDir(result.filePaths[0])) return { ok: false, text: 'This is not the Scrap Mechanic folder (Release/ScrapMechanic.exe is missing)' };
  store.setSetting('game_dir', result.filePaths[0]);
  itemAtlas = null;
  refreshItems();
  writeToken();
  return { ok: true, text: result.filePaths[0] };
});

// ---------------------------------------------------------------- Mods (page Mods)
let modManager = null;
function mods() {
  if (!modManager) {
    modManager = new ModManager({ dataDir: dataDir(), gameDir, isGameRunning: installer.isGameRunning, readBuild });
  }
  return modManager;
}
// Chaque action qui écrit dans le jeu va aussi dans le journal
function modAction(action, run) {
  let result;
  try {
    result = run();
  } catch (error) {
    result = { ok: false, text: `Mods: ${error.message}` };
  }
  store.addLog(action, result.text, result.ok);
  return { ...result, list: mods().list() };
}

ipcMain.handle('mods-list', () => mods().list());
ipcMain.handle('mods-pick', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Import a mod: a zip, or modified game files',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Mods (zip or game files)', extensions: ['zip', 'lua', 'json', 'shapeset', 'xml', 'rend', 'dll', 'ini'] }, { name: 'All files', extensions: ['*'] }],
  });
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true, text: '' };
  return mods().analyze(result.filePaths);
});
ipcMain.handle('mods-place', (_event, token, index, rel) => mods().place(String(token), Number(index), rel === null ? null : String(rel)));
ipcMain.handle('mods-add', (_event, token, options) => modAction('Mods: import', () => mods().add(String(token), {
  name: options && options.name, install: Boolean(options && options.install), replace: Boolean(options && options.replace),
})));
ipcMain.handle('mods-cancel', (_event, token) => { mods().pending.delete(String(token)); return true; });
ipcMain.handle('mods-install', (_event, id) => modAction('Mods: install', () => mods().install(String(id))));
ipcMain.handle('mods-uninstall', (_event, id) => modAction('Mods: uninstall', () => mods().uninstall(String(id))));
ipcMain.handle('mods-install-all', () => modAction('Mods: install all', () => mods().installAll()));
ipcMain.handle('mods-uninstall-all', () => modAction('Mods: uninstall all', () => mods().uninstallAll()));
ipcMain.handle('mods-reinstall', () => modAction('Mods: reinstall', () => mods().reinstall()));
ipcMain.handle('mods-remove', (_event, id) => modAction('Mods: delete', () => mods().remove(String(id))));
ipcMain.handle('mods-export', async (_event, id) => {
  const mod = mods().readMod(String(id));
  if (!mod) return { ok: false, text: 'Unknown mod' };
  const result = await dialog.showSaveDialog(win, { title: 'Export mod', defaultPath: `${mod.name}.scrapdeck.zip`, filters: [{ name: 'Zip', extensions: ['zip'] }] });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true, text: '' };
  return mods().exportMod(mod.id, result.filePath);
});
// « Vérifier l'intégrité des fichiers du jeu » de Steam : remet les fichiers d'origine (Steam s'en charge)
ipcMain.handle('steam-verify', async () => {
  await shell.openExternal('steam://validate/387990');
  return { ok: true, text: 'Steam is checking the game files. When it is done, click Reinstall (or Install all)' };
});
ipcMain.handle('mods-export-pack', async () => {
  const result = await dialog.showSaveDialog(win, { title: 'Export all mods', defaultPath: 'ScrapDeck mods pack.zip', filters: [{ name: 'Zip', extensions: ['zip'] }] });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true, text: '' };
  return mods().exportPack(result.filePath);
});
// Empreinte (sans la liste des fichiers : l'interface n'en a pas besoin)
ipcMain.handle('mods-fingerprint', () => {
  const report = mods().report();
  return report.ok ? { ok: true, fingerprint: report.fingerprint, build: report.build, mods: Object.keys(report.mods), files: Object.keys(report.files).length } : report;
});
ipcMain.handle('mods-report-save', async () => {
  const report = mods().report();
  if (!report.ok) return report;
  const result = await dialog.showSaveDialog(win, { title: 'Save mods report', defaultPath: `ScrapDeck mods report ${report.fingerprint}.json`, filters: [{ name: 'Report', extensions: ['json'] }] });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true, text: '' };
  fs.writeFileSync(result.filePath, JSON.stringify(report));
  return { ok: true, text: `Report saved: ${result.filePath}`, fingerprint: report.fingerprint };
});
ipcMain.handle('mods-compare', async () => {
  const result = await dialog.showOpenDialog(win, { title: 'Open the other player\'s mods report', properties: ['openFile'], filters: [{ name: 'Report', extensions: ['json'] }] });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true, text: '' };
  try {
    return mods().compare(JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8')));
  } catch (error) {
    return { ok: false, text: `Cannot read this report: ${error.message}` };
  }
});

// Réglages simples gardés dans la base (seulement certaines clés)
const SETTING_KEYS = /^(toggle_[a-z0-9_]+|backup_auto|backup_keep|tab_order|update_check)$/;
ipcMain.handle('setting-get', (_event, key) => (SETTING_KEYS.test(key) ? store.getSetting(key) : null));
ipcMain.handle('setting-set', (_event, key, value) => {
  if (SETTING_KEYS.test(key)) store.setSetting(key, String(value).slice(0, key === 'tab_order' ? 200 : 20));
});
ipcMain.handle('install-check', () => installCheck());
ipcMain.handle('install-run', () => {
  const result = installer.install(gameDir(), resourcesDir());
  store.addLog('Install', result.text, result.ok);
  if (result.ok) writeToken();
  return { ...result, state: installCheck() };
});
ipcMain.handle('install-remove', () => {
  const result = installer.uninstall(gameDir(), resourcesDir());
  store.addLog('Uninstall', result.text, result.ok);
  return { ...result, state: installCheck() };
});
ipcMain.handle('backups-list', () => store.listBackups(30));
// Supprimer une copie (fichier et ligne de la base)
ipcMain.handle('backup-delete', (_event, id) => {
  const backup = store.listBackups(1000).find((b) => b.id === Number(id));
  if (!backup) return { ok: false, text: 'Unknown copy' };
  const result = deleteBackup(backup.file);
  if (result.ok) store.deleteBackup(backup.id);
  store.addLog('Delete backup', result.text, result.ok);
  return result;
});
// Remettre une copie (jeu fermé) : la partie actuelle est d'abord copiée elle aussi (ligne « manual »)
ipcMain.handle('backup-restore', (_event, id) => {
  if (demo) return { ok: false, text: 'Not in demo mode' };
  if (installer.isGameRunning()) return { ok: false, text: 'Close Scrap Mechanic first, then try again' };
  const backup = store.listBackups(200).find((b) => b.id === Number(id));
  if (!backup) return { ok: false, text: 'Unknown copy' };
  const result = restoreBackup({ gameDir: gameDir(), backupDir: backupDir(), file: backup.file, saveName: backup.save_name });
  if (result.ok) store.addBackup({ ...result.safety, automatic: false });
  store.addLog('Restore', result.text, result.ok);
  return result;
});
ipcMain.handle('backup-now', () => {
  if (link.status.state !== 'ready' || demo) return { ok: false, text: 'Load a world first (not in demo mode)' };
  return backupNow(false);
});
ipcMain.handle('open-backups-folder', () => {
  fs.mkdirSync(backupDir(), { recursive: true });
  return shell.openPath(backupDir());
});

ipcMain.handle('ai-settings', (_event, changes) => {
  if (changes) {
    if ('enabled' in changes) store.setSetting('ai_enabled', changes.enabled ? 1 : 0);
    if ('auto' in changes) store.setSetting('ai_auto', changes.auto ? 1 : 0);
    if ('model' in changes) { store.setSetting('ai_model', String(changes.model).trim()); if (diagnoser) diagnoser.reset(); }
    if ('key' in changes) { saveKey(String(changes.key).trim()); if (diagnoser) diagnoser.reset(); }
  }
  return aiSettings();
});
ipcMain.handle('ai-test', async () => {
  if (!diagnoser) return { ok: false, text: 'AI module not available' };
  const key = readKey();
  if (!key) return { ok: false, text: 'No key saved' };
  const result = await diagnoser.testKey(key, aiSettings().model);
  store.addLog('AI key test', result.text, result.ok);
  return result;
});
ipcMain.handle('ai-diagnose', () => runDiagnosis('Manual: the user clicked "Diagnose now". Check whether something is wrong.'));
ipcMain.handle('ai-latest', () => (store ? store.latestDiagnosis() : null));

// ---------------------------------------------------------------- Démarrage
app.whenReady().then(async () => {
  store = new Store(dbFile());
  await store.open();
  importOldSettings();
  if (ai) diagnoser = new ai.Diagnoser();
  refreshItems();
  writeToken();
  useLink(demo);
  createWindow();
  setInterval(checkForProblems, 5000);
  // Au démarrage : le connecteur est-il installé et à jour dans le jeu ? Sinon, on le propose.
  win.webContents.once('did-finish-load', () => {
    if (demo) return;
    const state = installCheck();
    if (state.connector !== 'ok' || state.loader === 'missing' || state.loader === 'broken') sendToWindow('install-needed', state);
    // Mise à jour Steam du jeu : vérifiée au démarrage (et à chaque lancement du jeu, plus haut)
    notifyGameUpdate(false);
  });
});

app.on('window-all-closed', () => {
  if (link) link.stop();
  if (store) store.close();
  app.quit();
});
