// SPDX-License-Identifier: GPL-3.0-or-later
// Rassemble ce que l'IA doit lire pour comprendre un problème : les journaux utiles,
// raccourcis, et nettoyés des informations personnelles (nom d'utilisateur, identifiant Steam).
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_LINES = { connector: 60, loader: 20, game: 60, app: 30 };

function readTail(file, count) {
  try {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => line.trim());
    return lines.slice(-count);
  } catch (error) {
    return null;
  }
}

function newestGameLog(gameDir) {
  try {
    const dir = path.join(gameDir, 'Logs');
    const files = fs.readdirSync(dir).filter((f) => /^game-.*\.log$/.test(f)).sort();
    if (!files.length) return null;
    const file = path.join(dir, files[files.length - 1]);
    return { file, mtime: fs.statSync(file).mtimeMs };
  } catch (error) {
    return null;
  }
}

// Dans le journal du jeu, on ne garde que les erreurs, les avertissements et les traces Lua
function interestingGameLines(file) {
  let lines;
  try {
    lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  } catch (error) {
    return null;
  }
  const noise = /Failed to find terrain asset|EffectManager\.cpp|duplicate resource name|STEAM_WORKSHOP|PopUpManager|MyGUI_|Contraption::setActive|WM_ACTIVATE/;
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (noise.test(line)) continue;
    if (/ERROR|WARNING|Lua Error|is modified|Mod Loader|Initializing LuaManager|Shutting down/.test(line) || /^\t\$/.test(line)) {
      kept.push(line.replace(/^(\d\d:\d\d:\d\d) \([^)]*\) \[[^\]]*\] /, '$1 '));
    }
  }
  // Les mêmes lignes répétées n'aident pas : on les regroupe
  const counted = [];
  for (const line of kept) {
    const last = counted[counted.length - 1];
    const body = line.replace(/^\d\d:\d\d:\d\d /, '');
    if (last && last.body === body) last.count += 1;
    else counted.push({ line, body, count: 1 });
  }
  return counted.map((c) => (c.count > 1 ? `${c.line}   (x${c.count})` : c.line)).slice(-MAX_LINES.game);
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir).sort().join(', ');
  } catch (error) {
    return '(missing)';
  }
}

// Retire le nom d'utilisateur et l'identifiant Steam
function mask(text) {
  const home = os.homedir();
  const user = os.userInfo().username;
  let result = text.split(home).join('~');
  if (user && user.length > 2) result = result.replace(new RegExp(`\\b${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '<user>');
  result = result.replace(/User_\d{5,}/g, 'User_<steamid>').replace(/\b7656\d{13}\b/g, '<steamid>');
  return result;
}

// state : { connection, connectorVersion, appVersion, demo }   recentLog : lignes du journal de l'application
function buildContext({ gameDir, state, recentLog, trigger }) {
  const parts = [];
  parts.push(`## Trigger\n${trigger}`);
  parts.push(`## ScrapDeck state\nApp version: ${state.appVersion}\nPlatform: ${process.platform}\nConnection: ${state.state}`
    + `\nConnector version: ${state.version || 'unknown'}\nDemo mode: ${state.demo ? 'yes' : 'no'}`);

  if (!gameDir) {
    parts.push('## Game folder\nNOT FOUND (ScrapDeck could not locate the Scrap Mechanic install folder).');
  } else {
    const release = path.join(gameDir, 'Release');
    const modules = path.join(release, 'DLLModules');
    const loaderProxy = fs.existsSync(path.join(release, 'vcruntime140_1_orig.dll'));
    parts.push(`## Files\nMod loader installed (vcruntime140_1_orig.dll present): ${loaderProxy ? 'yes' : 'no'}`
      + `\nRelease/DLLModules: ${listDir(modules)}\nRelease/DLLModules/ScrapDeck: ${listDir(path.join(modules, 'ScrapDeck'))}`);
    const loader = readTail(path.join(release, 'SMModLoader.log'), MAX_LINES.loader);
    parts.push(`## Mod loader log (Release/SMModLoader.log)\n${loader ? loader.join('\n') : '(missing)'}`);
    // Les relectures d'état (toutes les 3 s) n'apprennent rien à l'IA : on les retire
    const connector = (readTail(path.join(modules, 'ScrapDeck.log'), 1000) || null);
    if (connector) connector.splice(0, connector.length, ...connector
      .filter((line) => !/ ok (\w+=\d ?)+$/.test(line)).slice(-MAX_LINES.connector));
    parts.push(`## Connector log (Release/DLLModules/ScrapDeck.log)\n${connector ? connector.join('\n') : '(missing)'}`);
    const gameLog = newestGameLog(gameDir);
    if (gameLog) {
      const age = Math.round((Date.now() - gameLog.mtime) / 1000);
      const lines = interestingGameLines(gameLog.file) || [];
      parts.push(`## Game log, errors and warnings only (${path.basename(gameLog.file)}, last written ${age} s ago)\n${lines.join('\n') || '(nothing)'}`);
    } else {
      parts.push('## Game log\n(no game log found)');
    }
  }
  parts.push(`## ScrapDeck activity (newest first)\n${recentLog.slice(0, MAX_LINES.app)
    .map((r) => `${r.created_at} [${r.success === 1 ? 'ok' : r.success === 0 ? 'ERROR' : 'info'}] ${r.action}: ${r.details}`).join('\n')}`);
  return mask(parts.join('\n\n'));
}

module.exports = { buildContext, newestGameLog };
