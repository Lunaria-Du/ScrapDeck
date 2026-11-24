// SPDX-License-Identifier: GPL-3.0-or-later
// Gestionnaire de mods « fichiers » de ScrapDeck.
//
// Un mod est importé une fois (zip ou fichiers), rangé dans la bibliothèque de ScrapDeck
// (<données>/mods/library/<id>/), puis installé dans le jeu ou retiré à la demande.
//
// Comment un mod est gardé :
//   - fichier qui n'existe pas dans le jeu       -> "new"     : copié tel quel
//   - fichier texte du jeu modifié (.lua, .json…) -> "patch"   : on garde seulement les DIFFÉRENCES avec
//     l'original. Après une mise à jour du jeu, elles sont réappliquées sur le nouveau fichier ; si le jeu a
//     changé justement à cet endroit, le mod est sauté ("changed by a game update").
//   - autre fichier du jeu remplacé (son, modèle) -> "replace" : remplacé tel quel
//   - image PNG du jeu retouchée (planche d'icônes) -> "image" : on garde seulement les morceaux changés,
//     recollés sur l'image du jeu (une mise à jour peut ajouter des icônes à la planche)
//   - réglages d'un mod DLL (.ini)                -> "config"  : posé seulement s'il n'existe pas encore
//
// Installation : pour chaque fichier touché, on repart de l'ORIGINAL du jeu (copie gardée par ScrapDeck
// avant la première modification) et on applique les mods voulus, toujours dans le même ordre (par
// identifiant). Le résultat est donc identique, au caractère près, chez tous ceux qui ont les mêmes mods
// et la même version du jeu : sinon le jeu refuse la connexion en multijoueur ("Invalid checksum").
// Si le fichier du jeu n'est plus celui que ScrapDeck avait écrit (Steam l'a remis), le fichier actuel
// devient le nouvel original.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const Diff = require('diff');
const Png = require('./png');

// Dossiers du jeu reconnus dans un zip ("TrashCan/files/Survival/..." -> "Survival/...")
const GAME_TOP = ['Data', 'Survival', 'ChallengeData', 'Release'];
// Fichiers texte : gardés comme différences quand ils modifient un fichier du jeu
const TEXT_EXT = new Set(['.lua', '.json', '.shapeset', '.xml', '.txt', '.effectset', '.rend', '.ini', '.csv']);
// Fichiers que le jeu compare probablement en multijoueur (empreinte)
const CHECKED_EXT = new Set(['.lua', '.json', '.shapeset', '.xml', '.effectset', '.rend']);
const CHECKED_DIRS = ['Data', 'Survival', 'ChallengeData'];
const SCRIPT_EXT = new Set(['.ps1', '.bat', '.cmd', '.py', '.sh', '.exe']);
const DOC_EXT = new Set(['.txt', '.md', '.pdf', '.url', '.html']);
const LOADER_NAMES = new Set(['smmodloader.dll', 'vcruntime140_1.dll', 'vcruntime140_1_.dll', 'vcruntime140_1_orig.dll']);
const MOD_FILE = 'scrapdeck-mod.json';
const PACK_FILE = 'scrapdeck-pack.json';

const sha1 = (data) => crypto.createHash('sha1').update(data).digest('hex');
const ext = (p) => path.extname(p).toLowerCase();

// Texte lisible ? (pas d'octet nul, et l'UTF-8 se relit à l'identique)
function asText(buffer) {
  if (buffer.includes(0)) return null;
  const text = buffer.toString('utf8');
  return Buffer.from(text, 'utf8').equals(buffer) ? text : null;
}

// Différences ligne par ligne. Les lignes sont coupées sur "\n" seulement : un "\r" (fin de ligne Windows)
// reste dans la ligne, donc un fichier qui mélange les deux styles est rendu exactement tel quel.
// Un hunk = un morceau changé : { at: n° de ligne dans l'original, lines: [" contexte", "-retirée", "+ajoutée"] }.
const CONTEXT = 3;

// Un mod écrit entièrement en CRLF pour un fichier du jeu entièrement en LF (ou l'inverse) : on met le mod
// au style du jeu, sinon toutes les lignes paraîtraient changées
function matchLineEnds(text, like) {
  const style = (t) => {
    const crlf = (t.match(/\r\n/g) || []).length;
    const lf = (t.match(/\n/g) || []).length - crlf;
    return crlf && !lf ? 'crlf' : lf && !crlf ? 'lf' : 'mixed';
  };
  const want = style(like);
  const have = style(text);
  if (want === 'lf' && have === 'crlf') return text.replace(/\r\n/g, '\n');
  if (want === 'crlf' && have === 'lf') return text.replace(/\n/g, '\r\n');
  return text;
}

function makePatch(before, after) {
  const a = before.split('\n');
  const b = matchLineEnds(after, before).split('\n');
  const ops = [];
  for (const part of Diff.diffArrays(a, b)) {
    const tag = part.added ? '+' : part.removed ? '-' : ' ';
    for (const line of part.value) ops.push(tag + line);
  }
  const hunks = [];
  let i = 0;
  let oldLine = 0;
  const lineAt = [];   // n° de ligne de l'original avant chaque op
  for (const op of ops) {
    lineAt.push(oldLine);
    if (op[0] !== '+') oldLine += 1;
  }
  while (i < ops.length) {
    if (ops[i][0] === ' ') { i += 1; continue; }
    const start = Math.max(0, i - CONTEXT);
    let end = i;
    // On prolonge tant que deux changements sont séparés par moins de 2 x CONTEXT lignes communes
    for (;;) {
      while (end < ops.length && ops[end][0] !== ' ') end += 1;
      let next = end;
      while (next < ops.length && ops[next][0] === ' ') next += 1;
      if (next < ops.length && next - end <= 2 * CONTEXT) end = next;
      else break;
    }
    const stop = Math.min(ops.length, end + CONTEXT);
    hunks.push({ at: lineAt[start], lines: ops.slice(start, stop) });
    i = stop;
  }
  return { hunks };
}

// Applique les morceaux ; si un morceau n'est plus reconnaissable (le jeu a changé à cet endroit) : false
function runPatch(text, patch) {
  const lines = text.split('\n');
  let shift = 0;
  let floor = 0;
  for (const hunk of patch.hunks) {
    const expected = hunk.lines.filter((l) => l[0] !== '+').map((l) => l.slice(1));
    const replacement = hunk.lines.filter((l) => l[0] !== '-').map((l) => l.slice(1));
    const fits = (p) => p >= floor && p + expected.length <= lines.length && expected.every((l, k) => lines[p + k] === l);
    const guess = hunk.at + shift;
    let found = -1;
    for (let d = 0; d <= lines.length && found < 0; d += 1) {
      if (fits(guess - d)) found = guess - d;
      else if (fits(guess + d)) found = guess + d;
    }
    if (found < 0) return false;
    lines.splice(found, expected.length, ...replacement);
    shift = found - hunk.at + replacement.length - expected.length;
    floor = found + replacement.length;
  }
  return lines.join('\n');
}

// Le fichier contient-il déjà les changements du mod (installé autrement, ex. l'ancien installateur) ?
// Oui si chaque morceau a des lignes ajoutées et que le chemin inverse (retirer ces lignes) marche.
// (Sans ce contrôle, un ajout en fin de fichier serait ajouté une 2e fois.)
function alreadyPatched(text, patch) {
  if (!patch.hunks.length || !patch.hunks.every((h) => h.lines.some((l) => l[0] === '+'))) return false;
  const reversed = { hunks: patch.hunks.map((h) => ({ at: h.at, lines: h.lines.map((l) => (l[0] === '+' ? `-${l.slice(1)}` : l[0] === '-' ? `+${l.slice(1)}` : l)) })) };
  return runPatch(text, reversed) !== false;
}

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.scrapdeck-tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function readOrNull(file) {
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

function slug(name) {
  return String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'mod';
}

// Nom lisible tiré d'un nom de zip Nexus : "FastPhysics 63 1.1.0 2026-10-19T17-22Z ymKJxRq3t" -> "FastPhysics",
// "ComfortLogic 1.0.0 60 1 2026-10-12T12-18Z SlAyig0T1" -> "ComfortLogic" (numéros et versions retirés)
function cleanName(raw) {
  const base = String(raw).replace(/\.zip$/i, '').replace(/[_]+/g, ' ').trim();
  let name = base;
  const nexus = /\s\d{4}-\d\d-\d\dT[\w-]+(\s+\S+)?$/;
  if (nexus.test(name)) {
    name = name.replace(nexus, '');
    while (/\s+v?\d+(\.\d+)*$/i.test(name)) name = name.replace(/\s+v?\d+(\.\d+)*$/i, '');
  }
  return (name.trim() || base).slice(0, 60);
}

class ModManager {
  // options : { dataDir, gameDir: () => dossier du jeu, isGameRunning: () => bool, readBuild: (dir) => { build } }
  constructor(options) {
    this.options = options;
    this.root = path.join(options.dataDir, 'mods');
    this.libraryDir = path.join(this.root, 'library');
    this.originalsDir = path.join(this.root, 'originals');
    this.stateFile = path.join(this.root, 'state.json');
    this.pending = new Map();   // analyses en attente de confirmation (jeton -> analyse)
    this.caseCache = new Map();
  }

  // ---------------------------------------------------------------- État enregistré
  loadState() {
    try {
      const state = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      return { wanted: state.wanted || [], files: state.files || {}, results: state.results || {} };
    } catch {
      return { wanted: [], files: {}, results: {} };
    }
  }

  saveState(state) {
    writeAtomic(this.stateFile, JSON.stringify(state, null, 1));
  }

  // ---------------------------------------------------------------- Bibliothèque
  libraryIds() {
    try {
      return fs.readdirSync(this.libraryDir).filter((id) => fs.existsSync(path.join(this.libraryDir, id, MOD_FILE))).sort();
    } catch {
      return [];
    }
  }

  readMod(id) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.libraryDir, id, MOD_FILE), 'utf8'));
    } catch {
      return null;
    }
  }

  payload(id, entry) {
    return fs.readFileSync(path.join(this.libraryDir, id, 'payload', ...entry.file.split('/')));
  }

  // ---------------------------------------------------------------- Chemins du jeu
  gameDir() {
    return this.options.gameDir();
  }

  // Chemin réel dans le jeu, sans tenir compte des majuscules (un mod Windows peut écrire "survival/scripts")
  gamePath(rel) {
    const dir = this.gameDir();
    let current = dir;
    const parts = rel.split('/');
    for (let i = 0; i < parts.length; i += 1) {
      let entries = this.caseCache.get(current);
      if (!entries) {
        try {
          entries = fs.readdirSync(current);
        } catch {
          entries = [];
        }
        this.caseCache.set(current, entries);
      }
      const found = entries.find((name) => name === parts[i]) || entries.find((name) => name.toLowerCase() === parts[i].toLowerCase());
      current = path.join(current, found || parts[i]);
    }
    return current;
  }

  // Chemin relatif "propre" (avec la casse réelle du jeu quand le fichier existe)
  canonical(rel) {
    const full = this.gamePath(rel);
    return path.relative(this.gameDir(), full).split(path.sep).join('/');
  }

  readGame(rel) {
    return readOrNull(this.gamePath(rel));
  }

  // L'original d'un fichier du jeu : la copie gardée si le jeu contient encore ce que ScrapDeck avait écrit,
  // sinon le fichier actuel (remis par Steam, ou jamais touché). null = le fichier n'existe pas dans le jeu.
  original(rel, state) {
    const current = this.readGame(rel);
    const known = state.files[rel];
    if (known && current && sha1(current) === known.written) {
      if (!known.hadOriginal) return null;
      if (known.same) return current;   // les mods ne changeaient rien à ce fichier : il est son propre original
      return readOrNull(path.join(this.originalsDir, ...rel.split('/')));
    }
    return current;
  }

  // ---------------------------------------------------------------- Import : analyse
  // sources : liste de chemins (un zip, ou des fichiers du jeu modifiés).
  // Une analyse contient une ou plusieurs « unités » (un mod chacune ; plusieurs pour un pack).
  // Unité normale : la liste de TOUS les fichiers reçus ("items"), chacun avec sa place dans le jeu
  // (rel), ou sans place (rel = null, avec la raison) ; l'utilisateur peut changer chaque place.
  analyze(sources) {
    if (!this.gameDir()) return { ok: false, text: 'Scrap Mechanic folder not found (see Settings)' };
    if (!Array.isArray(sources) || !sources.length) return { ok: false, text: 'Nothing to import' };
    this.caseCache.clear();
    this.index = null;
    let analysis;
    try {
      if (sources.length === 1 && ext(sources[0]) === '.zip') analysis = this.analyzeZip(sources[0]);
      else analysis = this.analyzeFiles(sources);
    } catch (error) {
      return { ok: false, text: `Cannot read this mod: ${error.message}` };
    }
    if (!analysis.ok) return analysis;
    const token = crypto.randomBytes(8).toString('hex');
    this.pending.set(token, analysis);
    return { ...this.preview(analysis), token };
  }

  analyzeZip(zipPath) {
    const zip = new AdmZip(zipPath);
    const files = zip.getEntries()
      .filter((e) => !e.isDirectory && !e.entryName.startsWith('__MACOSX/'))
      .map((e) => ({ name: e.entryName.replace(/\\/g, '/'), data: e.getData() }));
    const zipName = path.basename(zipPath);

    // Pack de mods exporté par ScrapDeck
    const pack = files.find((f) => f.name === PACK_FILE);
    if (pack) {
      const info = JSON.parse(pack.data.toString('utf8'));
      const units = [];
      for (const m of info.mods || []) {
        const prefix = `mods/${m.id}/`;
        const own = files.find((f) => f.name === `${prefix}${MOD_FILE}`);
        if (!own) continue;
        const payload = {};
        for (const f of files) if (f.name.startsWith(`${prefix}payload/`)) payload[f.name.slice(prefix.length + 8)] = f.data;
        const mod = JSON.parse(own.data.toString('utf8'));
        units.push({ kind: 'scrapdeck', name: mod.name, source: zipName, mod, payload, installed: Boolean(m.installed) });
      }
      if (!units.length) return { ok: false, text: 'This mods pack is empty' };
      return { ok: true, kind: 'pack', source: zipName, units };
    }

    // Mod exporté par ScrapDeck : repris tel quel
    const own = files.find((f) => f.name === MOD_FILE);
    if (own) {
      const mod = JSON.parse(own.data.toString('utf8'));
      const payload = {};
      for (const f of files) if (f.name.startsWith('payload/')) payload[f.name.slice(8)] = f.data;
      return { ok: true, kind: 'single', source: zipName, units: [{ kind: 'scrapdeck', name: mod.name, source: zipName, mod, payload }] };
    }

    // Fichiers rangés dans les dossiers du jeu ?
    const items = files.map((f) => {
      const parts = f.name.split('/');
      const top = parts.findIndex((p) => GAME_TOP.some((t) => t.toLowerCase() === p.toLowerCase()));
      const rel = top >= 0 && top < parts.length - 1 ? parts.slice(top).join('/') : null;
      return { from: f.name, base: path.basename(f.name), data: f.data, rel, fromFolders: Boolean(rel) };
    });
    let kind = 'game';
    const dlls = items.filter((i) => !i.rel && ext(i.base) === '.dll' && !LOADER_NAMES.has(i.base.toLowerCase()));
    if (!items.some((i) => i.rel)) {
      if (dlls.length) {
        // Mod « DLL » (FastPhysics, ComfortLogic…) : la DLL et son .ini vont dans Release/DLLModules
        kind = 'dll';
        for (const i of dlls) i.rel = `Release/DLLModules/${i.base}`;
        for (const i of items) if (!i.rel && ext(i.base) === '.ini') i.rel = `Release/DLLModules/${i.base}`;
      } else {
        // Fichiers du jeu sans leurs dossiers : chacun va à la place du fichier du jeu du même nom
        kind = 'files';
        for (const i of items) if (!SCRIPT_EXT.has(ext(i.base)) && !DOC_EXT.has(ext(i.base))) i.rel = this.closestGameFile(i);
      }
    }
    // Nom : le dossier unique du zip s'il y en a un, sinon le nom du zip
    const tops = new Set(files.map((f) => f.name.split('/')[0]));
    const folderName = tops.size === 1 && files.every((f) => f.name.includes('/')) ? [...tops][0] : null;
    const name = cleanName(folderName && !GAME_TOP.includes(folderName) ? folderName : zipName);
    const unit = this.makeUnit(kind, name, zipName, items);
    if (!unit.items.some((i) => i.rel)) return { ok: false, text: 'No game file, no DLL found in this zip' };
    return { ok: true, kind: 'single', source: zipName, units: [unit] };
  }

  // Fichiers du jeu modifiés à la main : chacun va à la place du fichier du jeu du même nom
  analyzeFiles(sources) {
    const items = sources.map((p) => ({ from: path.basename(p), base: path.basename(p), data: fs.readFileSync(p) }));
    for (const i of items) i.rel = this.closestGameFile(i);
    const name = sources.length === 1 ? cleanName(path.basename(sources[0], path.extname(sources[0]))) : 'Modified game files';
    const unit = this.makeUnit('files', name, items.map((i) => i.base).join(', ').slice(0, 80), items);
    if (!unit.items.some((i) => i.rel)) return { ok: false, text: 'None of these files exists in the game: import them in a zip with their game folders' };
    return { ok: true, kind: 'single', source: unit.source, units: [unit] };
  }

  // Unité normale : raisons des fichiers sans place, suggestions de places, avertissements
  makeUnit(kind, name, source, items) {
    for (const i of items) {
      if (!i.rel) {
        const e = ext(i.base);
        i.why = LOADER_NAMES.has(i.base.toLowerCase()) ? 'mod loader (ScrapDeck manages it)'
          : SCRIPT_EXT.has(e) ? 'install script' : DOC_EXT.has(e) ? 'readme' : 'unknown place in the game';
      }
      i.config = Boolean(i.rel) && i.rel.startsWith('Release/DLLModules/') && ext(i.base) === '.ini';
    }
    const unit = { kind, name, source, items };
    this.refreshUnit(unit);
    return unit;
  }

  // Avertissements et différences, à refaire après chaque changement de place
  refreshUnit(unit) {
    const state = this.loadState();
    unit.warnings = [];
    if (unit.items.some((i) => !i.rel && i.why === 'install script')) {
      unit.warnings.push('This mod comes with its own install script. ScrapDeck only copies the files it contains: '
        + 'if the script also changes other game files, the mod may not work.');
    }
    if (unit.items.some((i) => !i.rel && i.why === 'unknown place in the game')) {
      unit.warnings.push('Some files have no place in the game yet: choose one for each (suggestions in the list), or leave them out.');
    }
    const seen = new Set();
    for (const i of unit.items) {
      i.entry = null;
      if (!i.rel) continue;
      const rel = this.canonical(i.rel);
      i.rel = rel;
      if (seen.has(rel.toLowerCase())) {
        i.entry = { path: rel, op: 'twice' };   // deux fichiers pour la même place : le 1er gagne
        continue;
      }
      seen.add(rel.toLowerCase());
      i.entry = this.entryFor(rel, i.data, i.config, state);
    }
    if (unit.items.some((i) => i.entry && i.entry.op === 'twice')) unit.warnings.push('Two files go to the same place: only the first one is kept.');
    if (unit.items.some((i) => i.entry && i.entry.op === 'same')) {
      unit.warnings.push('Some files are already exactly like this in your game. If this mod was installed before without ScrapDeck '
        + '(old installer), restore the original game files first ("Verify game files" on the Mods page), then import it again.');
    }
    unit.entries = unit.items.map((i) => i.entry).filter((e) => e && e.op !== 'same' && e.op !== 'twice');
  }

  // Le fichier du jeu du même nom, le plus proche (le moins de différences) ; null s'il n'y en a pas
  closestGameFile(item) {
    const matches = this.gameIndex().get(item.base.toLowerCase()) || [];
    if (matches.length < 2) return matches[0] || null;
    return this.rankByCloseness(item, matches)[0];
  }

  // Les fichiers du jeu du même nom, du plus proche au plus éloigné. Mesure rapide : nombre de lignes du
  // mod absentes du fichier du jeu (une vraie comparaison serait très lente sur des fichiers très différents).
  // Calculé une seule fois par fichier reçu.
  rankByCloseness(item, matches) {
    if (item.ranked) return item.ranked;
    const state = this.loadState();
    const text = asText(item.data);
    const mine = text !== null ? text.replace(/\r\n/g, '\n').split('\n') : null;
    item.ranked = matches.map((rel) => {
      const original = this.original(rel, state);
      let score = Infinity;
      if (original && original.equals(item.data)) score = 0;
      else if (mine && original) {
        const other = asText(original);
        if (other !== null) {
          const theirs = new Set(other.replace(/\r\n/g, '\n').split('\n'));
          score = mine.reduce((n, line) => n + (theirs.has(line) ? 0 : 1), 0);
        }
      }
      return { rel, score };
    }).sort((a, b) => a.score - b.score || a.rel.localeCompare(b.rel)).map((m) => m.rel);
    return item.ranked;
  }

  // Places proposées pour un fichier : celle choisie, les fichiers du jeu du même nom, puis selon le type
  suggestions(item) {
    const list = [];
    const add = (rel) => { if (rel && !list.some((r) => r.toLowerCase() === rel.toLowerCase())) list.push(rel); };
    add(item.rel);
    const matches = this.gameIndex().get(item.base.toLowerCase()) || [];
    for (const rel of matches.length > 1 && !item.fromFolders ? this.rankByCloseness(item, matches) : matches) add(rel);
    const e = ext(item.base);
    const b = item.base;
    if (['.png', '.dds', '.tga', '.jpg'].includes(e)) { add(`Data/Gui/${b}`); add(`Survival/Gui/${b}`); }
    if (e === '.dll' || e === '.ini') add(`Release/DLLModules/${b}`);
    if (e === '.lua') { add(`Survival/Scripts/game/${b}`); add(`Data/Scripts/game/${b}`); }
    if (e === '.shapeset') add(`Survival/Objects/Database/ShapeSets/${b}`);
    if (e === '.json' && /inventorydescriptions|tags|language/i.test(b)) add(`Survival/Gui/Language/English/${b}`);
    if (e === '.bank') add(`Data/Audio/Banks/${b}`);
    return list.slice(0, 16);
  }

  // Index nom de fichier -> chemins dans le jeu (Data, Survival, ChallengeData), gardé pendant un import
  gameIndex() {
    if (this.index) return this.index;
    const index = new Map();
    const walk = (dir, rel) => {
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(path.join(dir, e.name), r);
        else {
          const key = e.name.toLowerCase();
          if (!index.has(key)) index.set(key, []);
          index.get(key).push(r);
        }
      }
    };
    for (const top of CHECKED_DIRS) walk(path.join(this.gameDir(), top), top);
    this.index = index;
    return index;
  }

  // Comment garder un fichier du mod (new / patch / image / replace / config / same)
  entryFor(rel, data, config, state) {
    const original = this.original(rel, state);
    if (config) return { path: rel, op: 'config', data };
    if (!original) return { path: rel, op: 'new', data };
    if (original.equals(data)) return { path: rel, op: 'same' };
    const before = TEXT_EXT.has(ext(rel)) ? asText(original) : null;
    const after = before !== null ? asText(data) : null;
    if (before !== null && after !== null) {
      const patch = makePatch(before, after);
      const changes = patch.hunks.reduce((n, h) => n + h.lines.filter((l) => l[0] === '+' || l[0] === '-').length, 0);
      return patch.hunks.length ? { path: rel, op: 'patch', patch, changes } : { path: rel, op: 'same' };
    }
    return this.imageEntry(rel, original, data) || { path: rel, op: 'replace', data };
  }

  // Image PNG retouchée par endroits : on ne garde que les morceaux changés (moins d'un quart de l'image)
  imageEntry(rel, original, data) {
    if (ext(rel) !== '.png') return null;
    const before = Png.decode(original);
    const after = Png.decode(data);
    if (!before || !after) return null;
    const tiles = Png.changedTiles(before, after);
    if (!tiles || !tiles.length) return null;
    const area = tiles.reduce((n, t) => n + t.w * t.h, 0);
    if (area > (before.width * before.height) / 4) return null;
    return { path: rel, op: 'image', tiles, size: [before.width, before.height], changes: tiles.length };
  }

  // ---------------------------------------------------------------- Doublons
  // Clé de contenu : deux mods qui font exactement la même chose ont la même clé
  static contentKey(entries, read) {
    const lines = entries.map((e) => {
      let h = '';
      if (e.patch) h = sha1(JSON.stringify(e.patch.hunks));
      else if (e.tiles) h = sha1(e.tiles.map((t) => `${t.x},${t.y},${t.w},${t.h},${sha1(t.pixels || read(t.file))}`).join(';'));
      else h = sha1(e.data || read(e.file));
      return `${e.path.toLowerCase()}|${e.op}|${h}`;
    }).sort();
    return sha1(lines.join('\n'));
  }

  libraryKey(id) {
    const mod = this.readMod(id);
    if (!mod) return null;
    if (!mod.contentKey) {
      const payload = path.join(this.libraryDir, id, 'payload');
      mod.contentKey = ModManager.contentKey(mod.entries, (file) => fs.readFileSync(path.join(payload, ...file.split('/'))));
      writeAtomic(path.join(this.libraryDir, id, MOD_FILE), JSON.stringify(mod, null, 1));
    }
    return mod.contentKey;
  }

  unitKey(unit) {
    if (unit.kind === 'scrapdeck') return ModManager.contentKey(unit.mod.entries, (file) => unit.payload[file] || Buffer.alloc(0));
    return ModManager.contentKey(unit.entries, () => Buffer.alloc(0));
  }

  // Le même mod (même contenu) ou un mod du même nom, déjà dans la bibliothèque ?
  duplicateOf(unit, name) {
    const key = this.unitKey(unit);
    const ids = this.libraryIds();
    const same = ids.find((id) => this.libraryKey(id) === key);
    if (same) return { id: same, name: this.readMod(same).name, identical: true };
    const wanted = slug(name || unit.name);
    const named = ids.find((id) => slug(this.readMod(id).name) === wanted);
    return named ? { id: named, name: this.readMod(named).name, identical: false } : null;
  }

  // ---------------------------------------------------------------- Import : ce que voit l'utilisateur
  preview(analysis) {
    const out = { ok: true, kind: analysis.kind, source: analysis.source };
    if (analysis.kind === 'pack') {
      out.mods = analysis.units.map((u) => ({ name: u.name, installed: u.installed, duplicate: this.duplicateOf(u), everyone: u.mod.everyone, count: u.mod.entries.length }));
      return out;
    }
    const unit = analysis.units[0];
    out.name = unit.name;
    out.modKind = unit.kind;
    out.duplicate = this.duplicateOf(unit);
    if (unit.kind === 'scrapdeck') {
      out.files = unit.mod.entries.map((e, index) => ({ index, from: e.path, path: e.path, op: e.op, changes: e.changes || 0, fixed: true }));
      out.warnings = [];
      out.everyone = unit.mod.everyone;
      return out;
    }
    out.files = unit.items.map((i, index) => ({
      index, from: i.from, path: i.rel, why: i.rel ? null : i.why,
      op: i.entry ? i.entry.op : 'skip', changes: i.entry ? i.entry.changes || 0 : 0,
      suggestions: this.suggestions(i),
    }));
    out.warnings = unit.warnings;
    out.everyone = unit.entries.some((e) => CHECKED_EXT.has(ext(e.path)));
    out.empty = !unit.entries.length;
    return out;
  }

  // L'utilisateur change la place d'un fichier (rel = chemin dans le jeu, ou null = le laisser de côté)
  place(token, index, rel) {
    const analysis = this.pending.get(token);
    const unit = analysis && analysis.kind === 'single' ? analysis.units[0] : null;
    const item = unit && unit.kind !== 'scrapdeck' ? unit.items[index] : null;
    if (!item) return { ok: false, text: 'This import is no longer available' };
    if (rel === null || rel === '') {
      item.rel = null;
      item.why = 'left out';
    } else {
      // Chemin dans le jeu : "Data/…", "Survival/…", "ChallengeData/…" ou "Release/…" ; un dossier reçoit le nom du fichier
      let clean = String(rel).replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '').trim();
      if (clean.endsWith('/')) clean += item.base;
      const parts = clean.split('/');
      if (parts.length < 2 || parts.some((p) => p === '..' || p === '.' || !p)
        || !GAME_TOP.some((t) => t.toLowerCase() === parts[0].toLowerCase())) {
        return { ok: false, text: 'The place must start with Data/, Survival/, ChallengeData/ or Release/' };
      }
      item.rel = clean;
      item.why = null;
    }
    item.config = Boolean(item.rel) && /^Release\/DLLModules\//i.test(item.rel) && ext(item.base) === '.ini';
    this.refreshUnit(unit);
    return { ...this.preview(analysis), token };
  }

  // ---------------------------------------------------------------- Import : enregistrement
  // options : { name, install, replace } ; replace = remplacer le mod du même nom déjà dans la bibliothèque
  add(token, options = {}) {
    const analysis = this.pending.get(token);
    if (!analysis) return { ok: false, text: 'This import is no longer available, import the mod again' };
    this.pending.delete(token);
    const state = this.loadState();
    const added = [];
    const kept = [];
    const toInstall = [];
    let replacedInstalled = false;
    for (const unit of analysis.units) {
      const name = analysis.kind === 'pack' ? unit.name : String(options.name || unit.name).replace(/\s+/g, ' ').trim().slice(0, 60) || unit.name;
      const dup = this.duplicateOf(unit, name);
      let id;
      if (dup && dup.identical) {
        if (analysis.kind !== 'pack' && !options.install) return { ok: false, text: `This mod is already in your mods: "${dup.name}"` };
        id = dup.id;   // déjà là, identique : rien à copier
        kept.push(dup.name);
      } else {
        // Pack : la version du pack remplace celle du même nom ; mod seul : seulement si demandé
        const replaceId = dup && (analysis.kind === 'pack' || options.replace) ? dup.id : null;
        if (replaceId && state.wanted.includes(replaceId)) replacedInstalled = true;
        const result = this.writeUnit(unit, name, replaceId);
        if (!result.ok) {
          if (analysis.kind !== 'pack') return result;
          continue;
        }
        id = result.id;
        added.push(name);
      }
      if (analysis.kind === 'pack' ? unit.installed : options.install) toInstall.push(id);
    }
    let text = added.length ? `Added ${added.map((n) => `"${n}"`).join(', ')}` : 'Nothing new to add';
    if (kept.length) text += `. Already in your mods: ${kept.join(', ')}`;
    // Mod remplacé alors qu'il était installé, ou installation demandée : on réapplique
    if (toInstall.length || replacedInstalled) {
      const result = this.apply([...new Set([...state.wanted, ...toInstall])]);
      return { ok: result.ok, text: `${text}. ${result.text}`, added: added.length };
    }
    return { ok: added.length > 0 || kept.length > 0, text, added: added.length };
  }

  // Écrit un mod dans la bibliothèque (nouvel identifiant, ou celui du mod remplacé)
  writeUnit(unit, name, replaceId) {
    let id = replaceId;
    if (!id) {
      id = slug(name);
      const ids = new Set(this.libraryIds());
      for (let n = 2; ids.has(id); n += 1) id = `${slug(name)}-${n}`;
    }
    const dir = path.join(this.libraryDir, id);
    const tmpDir = `${dir}.scrapdeck-new`;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(tmpDir, 'payload'), { recursive: true });
    let entries;
    if (unit.kind === 'scrapdeck') {
      entries = unit.mod.entries;
      for (const [file, data] of Object.entries(unit.payload)) writeAtomic(path.join(tmpDir, 'payload', ...file.split('/')), data);
    } else {
      entries = [];
      for (const e of unit.entries) {
        const kept = { path: e.path, op: e.op };
        if (e.data) {
          kept.file = e.path;
          writeAtomic(path.join(tmpDir, 'payload', ...e.path.split('/')), e.data);
        }
        if (e.patch) {
          kept.patch = e.patch;
          kept.changes = e.changes;
        }
        if (e.tiles) {
          kept.size = e.size;
          kept.changes = e.changes;
          kept.tiles = e.tiles.map((t, i) => {
            const file = `${e.path}.tiles/${i}.rgba`;
            writeAtomic(path.join(tmpDir, 'payload', ...file.split('/')), t.pixels);
            return { x: t.x, y: t.y, w: t.w, h: t.h, file };
          });
        }
        entries.push(kept);
      }
    }
    if (!entries.length) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      return { ok: false, text: 'This mod changes nothing: all its files are already identical to the game, or left out' };
    }
    const mod = {
      version: 1, id, name, source: unit.source, importedAt: new Date().toISOString(),
      kind: unit.kind === 'scrapdeck' ? unit.mod.kind : unit.kind,
      // Tous les joueurs : le mod change des fichiers que le jeu compare (scripts, JSON…), pas seulement
      // des images, des sons ou des DLL
      everyone: entries.some((e) => CHECKED_EXT.has(ext(e.path))),
      addsObjects: entries.some((e) => /Objects\/Database\/ShapeSets\//i.test(e.path)),
      contentKey: this.unitKey(unit),
      entries,
    };
    writeAtomic(path.join(tmpDir, MOD_FILE), JSON.stringify(mod, null, 1));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(tmpDir, dir);
    return { ok: true, id };
  }

  // ---------------------------------------------------------------- Installation
  // Applique exactement la liste "wanted" (ids) : seul point qui écrit dans le jeu
  apply(wanted) {
    if (!this.gameDir()) return { ok: false, text: 'Scrap Mechanic folder not found (see Settings)' };
    if (this.options.isGameRunning()) return { ok: false, text: 'Close Scrap Mechanic first, then try again' };
    this.caseCache.clear();
    const state = this.loadState();
    const order = [...new Set(wanted)].filter((id) => this.readMod(id)).sort();
    const mods = order.map((id) => this.readMod(id));

    // Fichiers concernés : ceux des mods voulus, et ceux que ScrapDeck avait déjà modifiés
    const paths = new Set(Object.keys(state.files));
    for (const mod of mods) for (const e of mod.entries) paths.add(e.path);

    const originals = new Map();
    for (const rel of paths) originals.set(rel, this.original(rel, state));
    // Fichier « nouveau » d'un mod déjà présent à l'identique, sans que ScrapDeck l'ait écrit : c'est un reste
    // d'une installation faite autrement (ancien installateur). Il appartient au mod : retiré si on désinstalle.
    for (const mod of mods) {
      for (const e of mod.entries) {
        const known = state.files[e.path];
        const original = originals.get(e.path);
        if (e.op === 'new' && original && (!known || known.same) && original.equals(this.payload(mod.id, e))) originals.set(e.path, null);
      }
    }
    const work = new Map(originals);   // contenu en cours de calcul (null = pas de fichier)
    const touched = new Set();         // fichiers des mods installés avec succès

    const results = {};
    for (const mod of mods) {
      const changes = new Map();
      let failure = null;
      for (const e of mod.entries) {
        const current = changes.has(e.path) ? changes.get(e.path) : work.get(e.path);
        if (e.op === 'patch') {
          const text = current && asText(current);
          if (text !== null && text !== undefined && alreadyPatched(text, e.patch)) {
            failure = { outside: true, text: `${e.path} already contains this mod (installed without ScrapDeck?): verify the game files in Steam, then Reinstall` };
            break;
          }
          const out = text !== null && text !== undefined ? runPatch(text, e.patch) : false;
          if (out === false) {
            failure = { text: current ? `${e.path} was changed by a game update` : `${e.path} is missing in the game` };
            break;
          }
          changes.set(e.path, Buffer.from(out, 'utf8'));
        } else if (e.op === 'image') {
          const image = current && Png.decode(current);
          if (!image || image.width !== e.size[0] || image.height !== e.size[1]) {
            failure = { text: current ? `${e.path} was changed by a game update` : `${e.path} is missing in the game` };
            break;
          }
          for (const t of e.tiles) {
            Png.paste(image, { ...t, pixels: fs.readFileSync(path.join(this.libraryDir, mod.id, 'payload', ...t.file.split('/'))) });
          }
          changes.set(e.path, Png.encode(image));
        } else if (e.op === 'config') {
          changes.set(e.path, current || this.payload(mod.id, e));
        } else {
          changes.set(e.path, this.payload(mod.id, e));
        }
      }
      if (failure) {
        results[mod.id] = { ok: false, text: failure.text, outside: Boolean(failure.outside) };
      } else {
        for (const [rel, data] of changes) {
          work.set(rel, data);
          touched.add(rel);
        }
        results[mod.id] = { ok: true };
      }
    }

    // Écriture : seulement ce qui change
    const written = [];
    try {
      for (const rel of paths) {
        const original = originals.get(rel);
        const result = work.get(rel);
        const full = this.gamePath(rel);
        const backup = path.join(this.originalsDir, ...rel.split('/'));
        const same = (a, b) => (a === null && b === null) || (a && b && a.equals(b));
        if (same(result, original)) {
          // Plus aucun changement sur ce fichier : on remet l'original
          const current = readOrNull(full);
          if (!same(current, original)) {
            if (original) writeAtomic(full, original);
            else this.removeGameFile(full);
            written.push(rel);
          }
          fs.rmSync(backup, { force: true });
          // Un mod installé qui ne change rien à ce fichier (ex. réglages déjà là) : on le suit quand même,
          // pour savoir s'il est toujours en place
          if (touched.has(rel) && result) state.files[rel] = { written: sha1(result), hadOriginal: true, same: true };
          else delete state.files[rel];
          continue;
        }
        if (original) writeAtomic(backup, original);
        else fs.rmSync(backup, { force: true });
        if (!same(readOrNull(full), result)) {
          writeAtomic(full, result);
          written.push(rel);
        }
        state.files[rel] = { written: sha1(result), hadOriginal: Boolean(original) };
      }
      // Comme l'ancien installateur : le jeu refait son cache de données au prochain lancement
      if (written.length) fs.rmSync(path.join(this.gameDir(), 'Cache', 'Bundle', 'core_data.cbo'), { force: true });
    } finally {
      state.wanted = order;
      state.results = results;
      this.saveState(state);
    }
    const failed = Object.entries(results).filter(([, r]) => !r.ok);
    const names = (ids) => ids.map((id) => (this.readMod(id) || { name: id }).name).join(', ');
    let text = `${order.length - failed.length} mod(s) installed, ${written.length} game file(s) written`;
    if (!order.length) text = written.length ? `All mods removed, ${written.length} game file(s) restored` : 'No mod installed';
    const outside = failed.filter(([, r]) => r.outside).map(([id]) => id);
    const update = failed.filter(([, r]) => !r.outside).map(([id]) => id);
    if (outside.length) text += `. Already in the game files (installed without ScrapDeck?): ${names(outside)}. Verify the game files in Steam, then Reinstall`;
    if (update.length) text += `. Skipped: ${names(update)} (changed by a game update)`;
    return { ok: failed.length === 0, text, written: written.length };
  }

  // Retire un fichier ajouté par un mod, et les dossiers devenus vides
  removeGameFile(full) {
    fs.rmSync(full, { force: true });
    const top = path.resolve(this.gameDir());
    let dir = path.dirname(full);
    while (path.resolve(dir).startsWith(top + path.sep)) {
      try {
        if (fs.readdirSync(dir).length) break;
        fs.rmdirSync(dir);
      } catch {
        break;
      }
      dir = path.dirname(dir);
    }
  }

  install(id) {
    const state = this.loadState();
    return this.apply([...state.wanted, id]);
  }

  uninstall(id) {
    const state = this.loadState();
    return this.apply(state.wanted.filter((w) => w !== id));
  }

  installAll() {
    return this.apply(this.libraryIds());
  }

  uninstallAll() {
    return this.apply([]);
  }

  // Après une mise à jour du jeu : remet les mods voulus
  reinstall() {
    return this.apply(this.loadState().wanted);
  }

  remove(id) {
    const state = this.loadState();
    if (state.wanted.includes(id)) {
      const result = this.apply(state.wanted.filter((w) => w !== id));
      if (/^Close/.test(result.text)) return result;
    }
    fs.rmSync(path.join(this.libraryDir, id), { recursive: true, force: true });
    return { ok: true, text: 'Mod deleted from ScrapDeck' };
  }

  // ---------------------------------------------------------------- Liste et état
  list() {
    const dir = this.gameDir();
    this.caseCache.clear();
    const state = this.loadState();
    const mods = [];
    for (const id of this.libraryIds()) {
      const mod = this.readMod(id);
      if (!mod) continue;
      const wanted = state.wanted.includes(id);
      const result = state.results[id];
      let status = 'off';
      let detail = '';
      if (wanted && result && !result.ok) {
        status = 'failed';
        detail = result.text;
      } else if (wanted && dir) {
        // Encore en place ? (une mise à jour du jeu remet les fichiers d'origine)
        const gone = mod.entries.filter((e) => {
          const current = this.readGame(e.path);
          if (e.op === 'config') return !current;
          const known = state.files[e.path];
          return !known || !current || sha1(current) !== known.written;
        });
        status = gone.length ? 'gone' : 'on';
        if (gone.length) detail = 'Removed by a game update: click Reinstall';
      }
      const count = (op) => mod.entries.filter((e) => e.op === op).length;
      const parts = [];
      if (count('new')) parts.push(`${count('new')} new file(s)`);
      if (count('patch') + count('image')) parts.push(`${count('patch') + count('image')} changed game file(s)`);
      if (count('replace')) parts.push(`${count('replace')} replaced file(s)`);
      if (count('config')) parts.push('settings');
      mods.push({
        id, name: mod.name, source: mod.source, kind: mod.kind, everyone: mod.everyone, addsObjects: mod.addsObjects,
        summary: parts.join(', '), status, detail, files: mod.entries.map((e) => e.path),
      });
    }
    const usesDll = mods.some((m) => m.status !== 'off' && m.files.some((f) => f.startsWith('Release/DLLModules/')));
    const loader = dir && ['vcruntime140_1_.dll', 'vcruntime140_1_orig.dll'].some((f) => fs.existsSync(path.join(dir, 'Release', f)));
    return {
      ok: true, mods, gameDir: dir, running: Boolean(dir) && this.options.isGameRunning(),
      warnings: usesDll && !loader ? ['DLL mods need the mod loader: install the ScrapDeck connector (Settings).'] : [],
    };
  }

  // ---------------------------------------------------------------- Export d'un mod (pour un ami)
  exportMod(id, destination) {
    const mod = this.readMod(id);
    if (!mod) return { ok: false, text: 'Unknown mod' };
    const zip = new AdmZip();
    zip.addFile(MOD_FILE, Buffer.from(JSON.stringify(mod, null, 1)));
    const payload = path.join(this.libraryDir, id, 'payload');
    const walk = (dir, rel) => {
      for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) walk(path.join(dir, d.name), r);
        else zip.addFile(`payload/${r}`, fs.readFileSync(path.join(dir, d.name)));
      }
    };
    if (fs.existsSync(payload)) walk(payload, '');
    zip.writeZip(destination);
    return { ok: true, text: `Exported "${mod.name}" to ${destination}` };
  }

  // Pack : tous les mods de la bibliothèque, en un zip, avec ceux qui sont installés
  exportPack(destination) {
    const ids = this.libraryIds();
    if (!ids.length) return { ok: false, text: 'No mod to export' };
    const state = this.loadState();
    const zip = new AdmZip();
    const mods = [];
    for (const id of ids) {
      const mod = this.readMod(id);
      if (!mod) continue;
      mods.push({ id, name: mod.name, installed: state.wanted.includes(id) });
      zip.addFile(`mods/${id}/${MOD_FILE}`, Buffer.from(JSON.stringify(mod, null, 1)));
      const payload = path.join(this.libraryDir, id, 'payload');
      const walk = (dir, rel) => {
        for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
          const r = rel ? `${rel}/${d.name}` : d.name;
          if (d.isDirectory()) walk(path.join(dir, d.name), r);
          else zip.addFile(`mods/${id}/payload/${r}`, fs.readFileSync(path.join(dir, d.name)));
        }
      };
      if (fs.existsSync(payload)) walk(payload, '');
    }
    const build = this.options.readBuild(this.gameDir());
    zip.addFile(PACK_FILE, Buffer.from(JSON.stringify({ app: 'ScrapDeck', format: 1, createdAt: new Date().toISOString(), build: build ? build.build : null, mods }, null, 1)));
    zip.writeZip(destination);
    return { ok: true, text: `Exported ${mods.length} mod(s) to ${destination}` };
  }

  // ---------------------------------------------------------------- Multijoueur : empreinte et rapport
  // Empreinte des fichiers que le jeu compare entre l'hôte et les joueurs (scripts, JSON…), plus tout
  // fichier touché par un mod installé. Même empreinte = mêmes fichiers.
  report() {
    const dir = this.gameDir();
    if (!dir) return { ok: false, text: 'Scrap Mechanic folder not found (see Settings)' };
    this.caseCache.clear();
    const state = this.loadState();
    const files = {};
    const walk = (full, rel) => {
      let entries;
      try {
        entries = fs.readdirSync(full, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const r = `${rel}/${e.name}`;
        if (e.isDirectory()) walk(path.join(full, e.name), r);
        else if (CHECKED_EXT.has(ext(e.name))) files[r] = sha1(fs.readFileSync(path.join(full, e.name))).slice(0, 16);
      }
    };
    for (const top of CHECKED_DIRS) walk(path.join(dir, top), top);
    // Les autres fichiers touchés par les mods (images, sons, DLL…) : le jeu ne les compare pas (deux joueurs
    // ont déjà joué ensemble avec des images de poubelle écrites différemment), donc hors de l'empreinte,
    // mais montrés à titre d'information
    const mods = {};
    const other = {};
    for (const id of state.wanted) {
      const mod = this.readMod(id);
      if (!mod) continue;
      mods[mod.name] = mod.entries.map((e) => e.path);
      for (const e of mod.entries) {
        if (files[e.path] || other[e.path]) continue;
        const data = this.readGame(e.path);
        if (data) other[e.path] = sha1(data).slice(0, 16);
      }
    }
    const build = this.options.readBuild(dir);
    const keys = Object.keys(files).sort();
    const all = sha1(`${build ? build.build : '?'}\n${keys.map((k) => `${k.toLowerCase()} ${files[k]}`).join('\n')}`).toUpperCase();
    return {
      ok: true, app: 'ScrapDeck', format: 1, createdAt: new Date().toISOString(),
      build: build ? build.build : null, fingerprint: `${all.slice(0, 4)}-${all.slice(4, 8)}`, mods, files, other,
    };
  }

  // Compare avec le rapport d'un autre joueur
  compare(theirs) {
    if (!theirs || theirs.app !== 'ScrapDeck' || !theirs.files) return { ok: false, text: 'This is not a ScrapDeck mods report' };
    const mine = this.report();
    if (!mine.ok) return mine;
    // Fichiers comparés par le jeu, et les autres (anciens rapports : tout était dans "files")
    const split = (report) => {
      const checked = new Map();
      const rest = new Map();
      for (const [k, v] of Object.entries(report.files || {})) (CHECKED_EXT.has(ext(k)) ? checked : rest).set(k.toLowerCase(), { path: k, hash: v });
      for (const [k, v] of Object.entries(report.other || {})) if (!checked.has(k.toLowerCase())) rest.set(k.toLowerCase(), { path: k, hash: v });
      return { checked, rest };
    };
    const a = split(mine);
    const b = split(theirs);
    const owners = (mods, rel) => Object.entries(mods || {}).filter(([, list]) => list.some((p) => p.toLowerCase() === rel)).map(([n]) => n);
    const diff = (x, y, lookHere) => {
      const out = [];
      for (const key of new Set([...x.keys(), ...y.keys()])) {
        const mineFile = x.get(key);
        const theirFile = y.get(key);
        if (mineFile && theirFile && mineFile.hash === theirFile.hash) continue;
        // Fichier vu d'un seul côté : on regarde aussi chez soi
        if (!mineFile && theirFile && lookHere) {
          const data = this.readGame(theirFile.path);
          if (data && sha1(data).slice(0, 16) === theirFile.hash) continue;
        }
        out.push({
          path: (mineFile || theirFile).path,
          what: !mineFile ? 'only theirs' : !theirFile ? 'only yours' : 'different',
          yours: owners(mine.mods, key), theirs: owners(theirs.mods, key),
        });
      }
      return out.sort((p, q) => p.path.localeCompare(q.path));
    };
    const differences = diff(a.checked, b.checked, true);
    const others = diff(a.rest, b.rest, true);
    const sameBuild = !mine.build || !theirs.build || mine.build === theirs.build;
    return {
      ok: true, match: differences.length === 0 && sameBuild, sameBuild,
      yours: { fingerprint: mine.fingerprint, build: mine.build, mods: Object.keys(mine.mods) },
      theirs: { fingerprint: theirs.fingerprint, build: theirs.build, mods: Object.keys(theirs.mods || {}) },
      differences: differences.slice(0, 200), total: differences.length, others: others.slice(0, 100),
    };
  }

}

module.exports = { ModManager, cleanName };
