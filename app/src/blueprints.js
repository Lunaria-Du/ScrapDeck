// SPDX-License-Identifier: GPL-3.0-or-later
// Blueprints (créations enregistrées) de l'utilisateur : lire, renommer, mettre de côté, remettre, et compter
// les objets qu'il faut pour les construire.
// Dossier du jeu : User/User_<id>/Blueprints/<uuid>/ avec blueprint.json (la création), description.json
// (nom, description…) et icon.png. Sous Linux il est dans le préfixe Proton du jeu ; sous Windows dans %APPDATA%.
// « Supprimer » = déplacer dans le dossier de ScrapDeck (<userData>/blueprint-trash/), d'où on peut le remettre.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { mirrorBlueprint } = require('./mirror');
const png = require('./png');

const APP_ID = '387990';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// JSON du jeu : parfois avec des commentaires (// et /* */) et une marque BOM au début
function readGameJson(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') { out += text[i + 1] || ''; i += 1; } else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end - 1;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
    } else {
      out += c;
    }
  }
  return JSON.parse(out);
}

// Dossiers « User_<id> » du jeu
function userDirs(gameDir) {
  const roots = [];
  if (process.platform === 'win32') {
    if (process.env.APPDATA) roots.push(path.join(process.env.APPDATA, 'Axolot Games', 'Scrap Mechanic', 'User'));
  } else if (gameDir) {
    const steamapps = path.dirname(path.dirname(gameDir));
    roots.push(path.join(steamapps, 'compatdata', APP_ID, 'pfx', 'drive_c', 'users', 'steamuser', 'AppData', 'Roaming',
      'Axolot Games', 'Scrap Mechanic', 'User'));
  }
  const dirs = [];
  for (const root of roots) {
    let names = [];
    try { names = fs.readdirSync(root); } catch { continue; }
    for (const name of names) {
      if (/^User_/.test(name) && fs.existsSync(path.join(root, name, 'Blueprints'))) dirs.push(path.join(root, name));
    }
  }
  return dirs;
}

// Abonnements du Workshop : steamapps/workshop/content/387990/<numéro>/ (même bibliothèque Steam que le jeu).
// Steam les gère : on peut les voir, en faire une liste de matériaux, les faire apparaître ou en faire une copie
// en miroir, mais pas les renommer ni les supprimer. Identifiant chez nous : « ws-<numéro> ».
function workshopDir(gameDir) {
  return gameDir ? path.join(path.dirname(path.dirname(gameDir)), 'workshop', 'content', APP_ID) : null;
}
const WS_ID = /^ws-(\d+)$/;

// Noms des objets (uuid -> « Metal Block 1 »), d'après les fichiers de langue anglais du jeu
let titles = null;
function itemTitles(gameDir) {
  if (titles) return titles;
  titles = {};
  for (const rel of ['Data/Gui/Language/English/InventoryItemDescriptions.json', 'Survival/Gui/Language/English/inventoryDescriptions.json']) {
    try {
      for (const [uuid, entry] of Object.entries(readGameJson(path.join(gameDir, rel)))) {
        if (entry && entry.title) titles[uuid.toLowerCase()] = String(entry.title);
      }
    } catch {
      // fichier absent : noms inconnus (on montrera l'identifiant)
    }
  }
  return titles;
}

// Taille de chaque pièce (uuid -> [x, y, z] en cases), d'après les fichiers *.shapeset du jeu (pour le miroir)
// (et faces collantes de chaque pièce, « sticky », pour choisir quel axe retourner : voir mirror.js)
let sizes = null;
const stickies = {};
function shapeSizes(gameDir) {
  if (sizes) return sizes;
  sizes = {};
  for (const top of ['Data', 'Survival', 'ChallengeData']) {
    const dir = path.join(gameDir, top, 'Objects', 'Database', 'ShapeSets');
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.shapeset')); } catch { continue; }
    for (const file of files) {
      let set;
      try { set = readGameJson(path.join(dir, file)); } catch { continue; }
      for (const part of set.partList || []) {
        let s = null;
        if (part.box) s = [part.box.x, part.box.y, part.box.z];
        else if (part.hull) s = [part.hull.x, part.hull.y, part.hull.z];
        else if (part.cylinder) {
          const c = part.cylinder;
          const axis = String(c.axis || 'Z').toUpperCase();
          s = axis === 'X' ? [c.depth, c.diameter, c.diameter] : axis === 'Y' ? [c.diameter, c.depth, c.diameter] : [c.diameter, c.diameter, c.depth];
        }
        if (s && s.every((n) => Number.isInteger(n) && n > 0)) sizes[String(part.uuid).toLowerCase()] = s;
        if (part.sticky !== undefined) stickies[String(part.uuid).toLowerCase()] = String(part.sticky);
      }
    }
  }
  return sizes;
}

// Image retournée de gauche à droite (pour la copie en miroir) ; l'originale si on ne sait pas la lire
function flippedIcon(file) {
  const raw = fs.readFileSync(file);
  const image = png.decode(raw);
  if (!image) return raw;
  const { width, height, pixels } = image;
  const out = Buffer.alloc(pixels.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) pixels.copy(out, (y * width + (width - 1 - x)) * 4, (y * width + x) * 4, (y * width + x) * 4 + 4);
  }
  return png.encode({ width, height, pixels: out });
}

// Image de remplacement (le jeu ignore un blueprint sans icon.png : il n'apparaît pas dans le menu du Lift).
// 256 × 256, fond transparent : un triangle jaune à gauche, son reflet plus clair à droite, une ligne au milieu.
function placeholderIcon() {
  const size = 256;
  const pixels = Buffer.alloc(size * size * 4);
  const put = (x, y, r, g, b) => { const o = (y * size + x) * 4; pixels[o] = r; pixels[o + 1] = g; pixels[o + 2] = b; pixels[o + 3] = 255; };
  for (let y = 48; y < 208; y += 1) {
    const reach = Math.round(((y - 48) / 160) * 88);   // triangle : pointe en haut, contre la ligne du milieu
    for (let x = 0; x < reach; x += 1) {
      put(118 - x, y, 248, 197, 55);
      put(137 + x, y, 252, 226, 150);
    }
  }
  for (let y = 32; y < 224; y += 1) if (Math.floor(y / 12) % 2 === 0) for (let x = 126; x < 130; x += 1) put(x, y, 230, 230, 230);
  return png.encode({ width: size, height: size, pixels });
}

// Copie d'un dossier, puis suppression de l'original (quand un simple déplacement est impossible)
function moveDir(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    fs.cpSync(from, to, { recursive: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}

class Blueprints {
  constructor({ gameDir, dataDir }) {
    this.gameDir = gameDir;
    this.trashDir = path.join(dataDir, 'blueprint-trash');
    this.iconBackupDir = path.join(dataDir, 'blueprint-icons');   // images d'origine, avant une image choisie
  }

  // Nouvelle image (PNG déjà préparé) ; la 1re fois, l'image d'origine est gardée pour pouvoir la remettre
  setIcon(id, pngData) {
    if (WS_ID.test(String(id))) return { ok: false, text: 'Workshop blueprints are managed by Steam' };
    const dir = this.dirOf(id);
    if (!dir) return { ok: false, text: 'Blueprint not found' };
    const icon = path.join(dir, 'icon.png');
    const backup = path.join(this.iconBackupDir, `${id}.png`);
    if (!fs.existsSync(backup) && fs.existsSync(icon)) {
      fs.mkdirSync(this.iconBackupDir, { recursive: true });
      fs.copyFileSync(icon, backup);
    }
    fs.writeFileSync(icon, pngData);
    return { ok: true, text: 'Image changed (the game shows it after a restart)' };
  }

  resetIcon(id) {
    const dir = this.dirOf(id);
    const backup = path.join(this.iconBackupDir, `${id}.png`);
    if (!dir || !fs.existsSync(backup)) return { ok: false, text: 'No original image kept for this blueprint' };
    fs.copyFileSync(backup, path.join(dir, 'icon.png'));
    fs.rmSync(backup, { force: true });
    return { ok: true, text: 'Original image restored' };
  }

  // Le dossier d'un blueprint d'après son identifiant (on ne fait confiance qu'à un uuid, ou à « ws-<numéro> »)
  dirOf(id) {
    const ws = WS_ID.exec(String(id));
    if (ws) {
      const dir = path.join(workshopDir(this.gameDir), ws[1]);
      return fs.existsSync(path.join(dir, 'blueprint.json')) ? dir : null;
    }
    if (!ID.test(String(id))) return null;
    for (const user of userDirs(this.gameDir)) {
      const dir = path.join(user, 'Blueprints', id);
      if (fs.existsSync(path.join(dir, 'blueprint.json'))) return dir;
    }
    return null;
  }

  list() {
    const users = userDirs(this.gameDir);
    if (!users.length) return { ok: false, text: 'Blueprint folder not found (start the game once, or check the game folder in Settings)' };
    const items = [];
    for (const user of users) {
      const base = path.join(user, 'Blueprints');
      for (const id of fs.readdirSync(base)) {
        if (!ID.test(id)) continue;
        const dir = path.join(base, id);
        let info = {};
        try { info = readGameJson(path.join(dir, 'description.json')); } catch { /* sans description */ }
        let stat = null;
        try { stat = fs.statSync(path.join(dir, 'blueprint.json')); } catch { continue; }
        items.push({
          id,
          name: String(info.name || 'Unnamed'),
          description: String(info.description || '').replace(/^#\{STEAM_WORKSHOP_NO_DESCRIPTION\}$/, ''),
          published: Boolean(info.fileId),
          source: 'mine',
          customIcon: fs.existsSync(path.join(this.iconBackupDir, `${id}.png`)),
          modified: stat.mtimeMs,
          size: stat.size,
          icon: fs.existsSync(path.join(dir, 'icon.png')) ? path.join(dir, 'icon.png') : null,
        });
      }
    }
    // Abonnements du Workshop (seulement les créations, pas les mods ni les jeux personnalisés)
    let subscribed = [];
    try { subscribed = fs.readdirSync(workshopDir(this.gameDir)); } catch { /* pas d'abonnement */ }
    for (const number of subscribed) {
      if (!/^\d+$/.test(number)) continue;
      const dir = path.join(workshopDir(this.gameDir), number);
      let info;
      let stat;
      try {
        info = readGameJson(path.join(dir, 'description.json'));
        stat = fs.statSync(path.join(dir, 'blueprint.json'));
      } catch { continue; }
      if (String(info.type || '').toLowerCase() !== 'blueprint') continue;
      items.push({
        id: `ws-${number}`,
        name: String(info.name || 'Unnamed'),
        description: String(info.description || '').replace(/^#\{STEAM_WORKSHOP_NO_DESCRIPTION\}$/, ''),
        source: 'workshop',
        modified: stat.mtimeMs,
        size: stat.size,
        icon: fs.existsSync(path.join(dir, 'icon.png')) ? path.join(dir, 'icon.png') : null,
      });
    }
    items.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    return { ok: true, items, trash: this.trashList() };
  }

  // Ce qu'il faut pour construire la création : chaque pièce compte 1, chaque bloc compte son volume
  // (bounds x × y × z), chaque articulation (roulement, piston…) compte 1.
  materials(id) {
    const dir = this.dirOf(id);
    if (!dir) return { ok: false, text: 'Blueprint not found' };
    let data;
    try { data = readGameJson(path.join(dir, 'blueprint.json')); } catch (error) { return { ok: false, text: `Cannot read the blueprint: ${error.message}` }; }
    const counts = new Map();
    const add = (uuid, n) => { if (uuid) counts.set(String(uuid).toLowerCase(), (counts.get(String(uuid).toLowerCase()) || 0) + n); };
    let parts = 0;
    let blocks = 0;
    for (const body of data.bodies || []) {
      for (const child of body.childs || []) {
        if (child.bounds) {
          const n = Math.max(1, (child.bounds.x || 1) * (child.bounds.y || 1) * (child.bounds.z || 1));
          blocks += n;
          add(child.shapeId, n);
        } else {
          parts += 1;
          add(child.shapeId, 1);
        }
      }
    }
    for (const joint of data.joints || []) add(joint.shapeId, 1);
    const names = itemTitles(this.gameDir);
    // Objet inconnu du jeu : pièce d'un mod ou d'une ancienne version (on ne peut pas le donner)
    const items = [...counts].map(([uuid, quantity]) => ({ uuid, quantity, title: names[uuid] || `Unknown item (${uuid.slice(0, 8)})`, known: Boolean(names[uuid]) }))
      .sort((a, b) => b.quantity - a.quantity);
    return { ok: true, bodies: (data.bodies || []).length, parts, blocks, joints: (data.joints || []).length, items };
  }

  // Nouveau nom / nouvelle description (les autres champs de description.json sont gardés)
  edit(id, { name, description }) {
    if (WS_ID.test(String(id))) return { ok: false, text: 'Workshop blueprints are managed by Steam: make a mirrored copy to have your own' };
    const dir = this.dirOf(id);
    if (!dir) return { ok: false, text: 'Blueprint not found' };
    const file = path.join(dir, 'description.json');
    let info = {};
    try { info = readGameJson(file); } catch { info = { localId: id, type: 'Blueprint', version: 0 }; }
    const cleanName = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!cleanName) return { ok: false, text: 'The name cannot be empty' };
    info.name = cleanName;
    info.description = String(description || '').trim().slice(0, 4000) || '#{STEAM_WORKSHOP_NO_DESCRIPTION}';
    fs.writeFileSync(file, `${JSON.stringify(info, null, 3)}\n`);
    return { ok: true, text: `Saved "${cleanName}"` };
  }

  // Mettre de côté : le dossier part dans celui de ScrapDeck (avec une note pour pouvoir le remettre)
  trash(id) {
    if (WS_ID.test(String(id))) return { ok: false, text: 'Workshop blueprints are managed by Steam: unsubscribe on the Workshop instead' };
    const dir = this.dirOf(id);
    if (!dir) return { ok: false, text: 'Blueprint not found' };
    let name = id;
    try { name = readGameJson(path.join(dir, 'description.json')).name || id; } catch { /* nom inconnu */ }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(this.trashDir, `${id}__${stamp}`);
    moveDir(dir, target);
    fs.writeFileSync(path.join(target, 'scrapdeck-origin.json'), JSON.stringify({ from: dir, name, trashedAt: Date.now() }, null, 2));
    return { ok: true, text: `"${name}" was set aside (you can restore it)` };
  }

  trashList() {
    let names = [];
    try { names = fs.readdirSync(this.trashDir); } catch { return []; }
    const out = [];
    for (const entry of names) {
      try {
        const origin = JSON.parse(fs.readFileSync(path.join(this.trashDir, entry, 'scrapdeck-origin.json'), 'utf8'));
        out.push({ entry, name: String(origin.name || entry), trashedAt: origin.trashedAt || 0 });
      } catch { /* dossier sans note : ignoré */ }
    }
    return out.sort((a, b) => b.trashedAt - a.trashedAt);
  }

  restore(entry) {
    if (!/^[0-9a-f-]{36}__[0-9A-Za-z-]+$/.test(String(entry))) return { ok: false, text: 'Unknown entry' };
    const from = path.join(this.trashDir, entry);
    let origin;
    try { origin = JSON.parse(fs.readFileSync(path.join(from, 'scrapdeck-origin.json'), 'utf8')); } catch { return { ok: false, text: 'Nothing to restore' }; }
    const id = entry.slice(0, 36);
    // Retour à sa place d'origine (seulement dans un dossier Blueprints de l'utilisateur)
    const to = String(origin.from || '');
    if (path.basename(to) !== id || path.basename(path.dirname(to)) !== 'Blueprints') return { ok: false, text: 'Unknown original place' };
    if (fs.existsSync(to)) return { ok: false, text: 'A blueprint with the same id is already there' };
    fs.rmSync(path.join(from, 'scrapdeck-origin.json'), { force: true });
    moveDir(from, to);
    return { ok: true, text: `"${origin.name}" is back` };
  }

  // Nouveau blueprint (nouvel identifiant) à partir d'une création : dans le même dossier User que « near »
  // (ou le premier trouvé). icon : fichier image à reprendre (retourné), ou null.
  create(data, name, description, icon, near) {
    const users = userDirs(this.gameDir);
    if (!users.length) return { ok: false, text: 'Blueprint folder not found' };
    const base = near ? path.dirname(near) : path.join(users[0], 'Blueprints');
    const id = crypto.randomUUID();
    const dir = path.join(base, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'blueprint.json'), JSON.stringify(data));
    fs.writeFileSync(path.join(dir, 'description.json'), `${JSON.stringify({
      description: description || '#{STEAM_WORKSHOP_NO_DESCRIPTION}', localId: id, name, type: 'Blueprint', version: 0,
    }, null, 3)}\n`);
    // Toujours une image : sans icon.png, le jeu n'affiche pas le blueprint dans le menu du Lift
    let image = null;
    if (icon) {
      try { image = flippedIcon(icon); } catch { image = null; }
    }
    fs.writeFileSync(path.join(dir, 'icon.png'), image || placeholderIcon());
    return { ok: true, id };
  }

  // Copie en miroir d'un blueprint enregistré (axis : 0 = X, 1 = Y, 2 = Z de la création)
  mirror(id, axis) {
    const dir = this.dirOf(id);
    if (!dir) return { ok: false, text: 'Blueprint not found' };
    const data = readGameJson(path.join(dir, 'blueprint.json'));
    let info = {};
    try { info = readGameJson(path.join(dir, 'description.json')); } catch { /* sans description */ }
    const sizeTable = shapeSizes(this.gameDir);
    const result = mirrorBlueprint(data, axis, (uuid) => sizeTable[uuid] || null, (uuid) => stickies[uuid] || null);
    const name = `${String(info.name || 'Creation').slice(0, 68)} (mirrored)`;
    const icon = fs.existsSync(path.join(dir, 'icon.png')) ? path.join(dir, 'icon.png') : null;
    const made = this.create(result.data, name, info.description, icon, WS_ID.test(String(id)) ? null : dir);
    if (!made.ok) return made;
    return { ok: true, id: made.id, text: `Saved "${name}"${result.unknown ? ` (${result.unknown} parts of unknown size, they may be a little off)` : ''}` };
  }

  // Pour le faire apparaître en jeu : le connecteur lit ce fichier (dossier DLLModules, non vérifié par le jeu)
  stage(id) {
    const dir = this.dirOf(id);
    if (!dir) return { ok: false, text: 'Blueprint not found' };
    const target = path.join(this.gameDir, 'Release', 'DLLModules', 'ScrapDeck.blueprint.json');
    fs.copyFileSync(path.join(dir, 'blueprint.json'), target);
    return { ok: true };
  }
}

module.exports = { Blueprints, readGameJson, shapeSizes, placeholderIcon, stickies };
