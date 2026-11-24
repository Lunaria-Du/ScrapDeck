// SPDX-License-Identifier: GPL-3.0-or-later
// Installation du connecteur ScrapDeck (et, si besoin, d'un chargeur de mods) dans le dossier du jeu.
//
// Ce que ScrapDeck emporte avec lui (dossier resources/) :
//   connector/ScrapDeck.dll + connector/lua/*.lua  -> Release/DLLModules/ et Release/DLLModules/ScrapDeck/
//   loader/vcruntime140_1.dll : SM-DLL-Injector v1.8 de QuestionableM (GPL 3.0, voir loader/SOURCE.md)
//
// Le chargeur de mods remplace vcruntime140_1.dll (un fichier de Microsoft que le jeu charge au démarrage)
// et charge toutes les DLL de Release/DLLModules. ScrapDeck reconnaît deux chargeurs :
//   "SM Mod Loader" (livré avec FastPhysics)  : l'original est renommé vcruntime140_1_orig.dll
//   SM-DLL-Injector (QuestionableM)           : l'original est renommé vcruntime140_1_.dll
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const md5 = (file) => crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex');
const exists = (file) => { try { fs.statSync(file); return true; } catch (error) { return false; } };

function contains(file, text) {
  try {
    const data = fs.readFileSync(file);
    return data.includes(Buffer.from(text, 'latin1')) || data.includes(Buffer.from(text, 'utf16le'));
  } catch (error) {
    return false;
  }
}

// ---------------------------------------------------------------- Le jeu est-il lancé ?
function isGameRunning() {
  try {
    if (process.platform === 'win32') {
      // windowsHide : pas de fenêtre de console qui clignote à chaque vérification
      return execSync('tasklist /FI "IMAGENAME eq ScrapMechanic.exe" /NH', { encoding: 'utf8', windowsHide: true, timeout: 5000 }).includes('ScrapMechanic.exe');
    }
    // Linux : le jeu tourne dans Proton ; un de ses arguments est le chemin de ScrapMechanic.exe.
    // On compare le nom de fichier exact, pour ne pas confondre avec un terminal qui contiendrait ce mot.
    for (const pid of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
      try {
        const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'latin1').split('\0');
        if (args.some((arg) => /(^|[\\/])ScrapMechanic\.exe$/i.test(arg))) return true;
      } catch (error) {
        // processus terminé entre-temps, ou pas le droit de le lire
      }
    }
  } catch (error) {
    // on ne sait pas : on considère qu'il n'est pas lancé
  }
  return false;
}

// ---------------------------------------------------------------- Ce que contient ScrapDeck
function bundle(resourcesDir) {
  const connectorDir = path.join(resourcesDir, 'connector');
  const luaDir = path.join(connectorDir, 'lua');
  let luaFiles = [];
  try {
    luaFiles = fs.readdirSync(luaDir).filter((f) => f.endsWith('.lua')).sort();
  } catch (error) {
    // pas de fichiers Lua fournis
  }
  return {
    dll: path.join(connectorDir, 'ScrapDeck.dll'),
    luaDir,
    luaFiles,
    loader: path.join(resourcesDir, 'loader', 'vcruntime140_1.dll'),
  };
}

// ---------------------------------------------------------------- État de l'installation
function check(gameDir, resourcesDir) {
  const result = { gameDir, running: isGameRunning(), loader: 'unknown', connector: 'missing', changes: [], problems: [] };
  if (!gameDir) {
    result.problems.push('Game folder not found');
    return result;
  }
  const release = path.join(gameDir, 'Release');
  const vc = path.join(release, 'vcruntime140_1.dll');
  const b = bundle(resourcesDir);
  if (!exists(b.dll) || !b.luaFiles.length) result.problems.push('This ScrapDeck build does not contain the connector files');

  // Le chargeur de mods
  if (!exists(vc)) {
    result.loader = 'broken';
    result.problems.push('vcruntime140_1.dll is missing: verify the game files in Steam');
  } else if (contains(vc, 'SM Mod Loader')) {
    result.loader = exists(path.join(release, 'vcruntime140_1_orig.dll')) ? 'sm-mod-loader' : 'broken';
  } else if (contains(vc, 'vcruntime140_1_.dll is missing')) {
    result.loader = exists(path.join(release, 'vcruntime140_1_.dll')) ? 'sm-dll-injector' : 'broken';
  } else if (contains(vc, 'Microsoft Corporation')) {
    result.loader = 'missing';
  }
  if (result.loader === 'broken' && exists(vc)) result.problems.push('The mod loader is installed but the original vcruntime140_1.dll is missing: verify the game files in Steam');

  // Le connecteur : chaque fichier fourni doit être identique dans le jeu
  const modules = path.join(release, 'DLLModules');
  const target = path.join(modules, 'ScrapDeck');
  const wanted = [[b.dll, path.join(modules, 'ScrapDeck.dll')], ...b.luaFiles.map((f) => [path.join(b.luaDir, f), path.join(target, f)])];
  let present = 0;
  for (const [from, to] of wanted) {
    if (!exists(from)) continue;
    if (!exists(to)) result.changes.push(`add ${path.basename(to)}`);
    else if (md5(from) !== md5(to)) { present += 1; result.changes.push(`update ${path.basename(to)}`); }
    else present += 1;
  }
  // Anciens fichiers Lua qui ne font plus partie du connecteur (ils seraient encore chargés par le jeu)
  try {
    for (const f of fs.readdirSync(target)) {
      if (f.endsWith('.lua') && !b.luaFiles.includes(f)) result.changes.push(`disable ${f}`);
    }
  } catch (error) {
    // pas encore de dossier ScrapDeck
  }
  if (oldConnectorPresent(modules)) result.changes.push(`remove the old ${OLD_NAME} connector`);
  if (!result.changes.length) result.connector = 'ok';
  else result.connector = present ? 'outdated' : 'missing';
  return result;
}

// ---------------------------------------------------------------- Ancien nom du connecteur
// Jusqu'à la version 0.19, le connecteur s'appelait « SMCommands » (SMCommands.dll, dossier SMCommands/,
// SMCommands.log…). Le chargeur de mods charge toutes les DLL de DLLModules : l'ancienne DLL laissée là serait
// chargée en plus de la nouvelle (deux connecteurs pour un seul port). Elle est donc retirée à l'installation.
const OLD_NAME = 'SMCommands';
const OLD_EXTRAS = ['cfg', 'settings', 'token', 'log', 'blueprint.json', 'export.json'];
function oldConnectorPresent(modules) {
  return exists(path.join(modules, `${OLD_NAME}.dll`)) || exists(path.join(modules, OLD_NAME));
}
// Retire l'ancien connecteur ; garde ses réglages retenus (vitesses du No clip, groupes mémoire) sous le nouveau nom
function removeOldConnector(modules) {
  const done = [];
  for (const ext of ['cfg', 'settings']) {
    const from = path.join(modules, `${OLD_NAME}.${ext}`);
    const to = path.join(modules, `ScrapDeck.${ext}`);
    if (exists(from) && !exists(to)) fs.renameSync(from, to);
  }
  const dll = path.join(modules, `${OLD_NAME}.dll`);
  if (exists(dll)) { fs.unlinkSync(dll); done.push(`old ${OLD_NAME}.dll removed`); }
  for (const ext of OLD_EXTRAS) {
    const file = path.join(modules, `${OLD_NAME}.${ext}`);
    if (exists(file)) fs.unlinkSync(file);
  }
  const folder = path.join(modules, OLD_NAME);
  if (exists(folder)) { fs.rmSync(folder, { recursive: true, force: true }); done.push(`old ${OLD_NAME} folder removed`); }
  return done;
}

// ---------------------------------------------------------------- Installation
// Copie via un fichier temporaire puis renommage : jamais de fichier à moitié écrit
function copyAtomic(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const temp = `${to}.scrapdeck-tmp`;
  fs.copyFileSync(from, temp);
  fs.renameSync(temp, to);
  if (md5(from) !== md5(to)) throw new Error(`copy check failed for ${path.basename(to)}`);
}

// Installe ou met à jour le connecteur, et un chargeur de mods s'il n'y en a pas. Renvoie { ok, text, done }
function install(gameDir, resourcesDir) {
  if (!gameDir) return { ok: false, text: 'Game folder not found (Settings → Game folder)' };
  if (isGameRunning()) return { ok: false, text: 'Close Scrap Mechanic first, then try again' };
  const state = check(gameDir, resourcesDir);
  const b = bundle(resourcesDir);
  if (!exists(b.dll) || !b.luaFiles.length) return { ok: false, text: 'This ScrapDeck build does not contain the connector files' };
  if (state.loader === 'broken') return { ok: false, text: state.problems[state.problems.length - 1] };

  const release = path.join(gameDir, 'Release');
  const modules = path.join(release, 'DLLModules');
  const target = path.join(modules, 'ScrapDeck');
  const done = [];
  try {
    // 1. Le chargeur de mods, seulement s'il n'y en a aucun
    if (state.loader === 'missing') {
      if (!exists(b.loader)) return { ok: false, text: 'No mod loader found, and this ScrapDeck build does not contain one' };
      const vc = path.join(release, 'vcruntime140_1.dll');
      const original = path.join(release, 'vcruntime140_1_.dll');
      if (!exists(original)) fs.renameSync(vc, original);
      copyAtomic(b.loader, vc);
      done.push('mod loader (SM-DLL-Injector v1.8)');
    }
    // 2. L'ancien connecteur (nom « SMCommands »), s'il est encore là
    done.push(...removeOldConnector(modules));
    // 3. Le connecteur
    fs.mkdirSync(target, { recursive: true });
    copyAtomic(b.dll, path.join(modules, 'ScrapDeck.dll'));
    for (const f of b.luaFiles) copyAtomic(path.join(b.luaDir, f), path.join(target, f));
    // 4. Les anciens fichiers Lua sont désactivés (renommés en .off), pas supprimés
    for (const f of fs.readdirSync(target)) {
      if (f.endsWith('.lua') && !b.luaFiles.includes(f)) {
        fs.renameSync(path.join(target, f), path.join(target, `${f}.off`));
        done.push(`${f} disabled`);
      }
    }
    done.unshift(`connector (${b.luaFiles.length + 1} files)`);
  } catch (error) {
    return { ok: false, text: `Install failed: ${error.message}`, done };
  }
  const after = check(gameDir, resourcesDir);
  if (after.connector !== 'ok') return { ok: false, text: `Install incomplete: ${after.changes.join(', ')}`, done };
  return { ok: true, text: `Installed: ${done.join(', ')}`, done };
}

// Retire le connecteur (le chargeur de mods reste : d'autres mods peuvent s'en servir)
function uninstall(gameDir, resourcesDir) {
  if (!gameDir) return { ok: false, text: 'Game folder not found' };
  if (isGameRunning()) return { ok: false, text: 'Close Scrap Mechanic first, then try again' };
  const modules = path.join(gameDir, 'Release', 'DLLModules');
  const b = bundle(resourcesDir);
  try {
    // (aussi les petits fichiers du connecteur : réglages retenus, groupes mémoire retenus, jeton, journal)
    const extras = ['ScrapDeck.cfg', 'ScrapDeck.settings', 'ScrapDeck.token', 'ScrapDeck.log', 'ScrapDeck.blueprint.json', 'ScrapDeck.export.json'].map((f) => path.join(modules, f));
    for (const file of [path.join(modules, 'ScrapDeck.dll'), ...b.luaFiles.map((f) => path.join(modules, 'ScrapDeck', f)), ...extras]) {
      if (exists(file)) fs.unlinkSync(file);
    }
    removeOldConnector(modules);
  } catch (error) {
    return { ok: false, text: `Uninstall failed: ${error.message}` };
  }
  return { ok: true, text: 'Connector removed from the game (the mod loader was kept)' };
}

module.exports = { check, install, uninstall, isGameRunning };
