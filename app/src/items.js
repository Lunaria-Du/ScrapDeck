// SPDX-License-Identifier: GPL-3.0-or-later
// Liste des objets du jeu, lue dans les fichiers du jeu (sans que le jeu tourne), pour l'écran Items et les
// listes de matériaux. Elle est gardée dans la base (table items) et relue quand ces fichiers changent
// (mise à jour Steam, mod « fichiers »).
//  - Noms et descriptions : les fichiers de langue anglais (Survie, Créatif, Défis), un objet par uuid.
//  - Nom interne (blk_metal1…) : Survival/Scripts/game/survival_items.lua, pour chercher aussi par ce nom.
//  - Image : les planches d'icônes (IconMap*.xml : où est l'icône de chaque uuid dans la grande image).
// Le nom « pour /give » (metal_block_level_1) suit la même règle que le connecteur (items.lua) : titre en
// minuscules, espaces remplacés par _, doublons numérotés. L'application donne de toute façon par uuid.
const fs = require('fs');
const path = require('path');

const SOURCES = [
  { source: 'survival', file: ['Survival', 'Gui', 'Language', 'English', 'inventoryDescriptions.json'], icons: ['Survival', 'Gui', 'IconMapSurvival.xml'] },
  { source: 'creative', file: ['Data', 'Gui', 'Language', 'English', 'InventoryItemDescriptions.json'], icons: ['Data', 'Gui', 'IconMap.xml'] },
  { source: 'challenge', file: ['ChallengeData', 'Gui', 'Language', 'English', 'inventoryDescriptions.json'], icons: ['ChallengeData', 'Gui', 'IconMapChallenge.xml'] },
];
const KEYS_FILE = ['Survival', 'Scripts', 'game', 'survival_items.lua'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Les JSON du jeu ont parfois des commentaires et un BOM
function readGameJson(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/^\s*\/\/.*$/gm, '');
  return JSON.parse(text);
}

// Empreinte des fichiers lus : si elle change, la liste est à refaire
function fingerprint(gameDir) {
  const parts = [];
  const files = [KEYS_FILE, ...SOURCES.map((s) => s.file), ...SOURCES.map((s) => s.icons)];
  for (const rel of files) {
    try {
      const stat = fs.statSync(path.join(gameDir, ...rel));
      parts.push(`${rel[rel.length - 1]}:${stat.size}:${Math.floor(stat.mtimeMs)}`);
    } catch {
      parts.push(`${rel[rel.length - 1]}:none`);
    }
  }
  return parts.join('|');
}

// Planches d'icônes : uuid -> { file (la grande image), x, y, size }
function loadAtlas(gameDir) {
  const atlas = {};
  if (!gameDir) return atlas;
  for (const { icons } of SOURCES) {
    try {
      const xmlPath = path.join(gameDir, ...icons);
      const xml = fs.readFileSync(xmlPath, 'utf8');
      const group = xml.match(/<Group[^>]*texture="([^"]+)"[^>]*size="(\d+) \d+"/);
      if (!group) continue;
      const file = path.join(path.dirname(xmlPath), group[1]);
      const size = Number(group[2]);
      for (const m of xml.matchAll(/<Index name="([0-9a-f-]{36})">\s*<Frame point="(\d+) (\d+)"/g)) {
        const uuid = m[1].toLowerCase();
        if (!atlas[uuid]) atlas[uuid] = { file, x: Number(m[2]), y: Number(m[3]), size };
      }
    } catch {
      // planche absente (autre version du jeu) : on passe
    }
  }
  return atlas;
}

// Noms internes du jeu : uuid -> blk_metal1
function internalKeys(gameDir) {
  const keys = {};
  try {
    const text = fs.readFileSync(path.join(gameDir, ...KEYS_FILE), 'utf8');
    for (const m of text.matchAll(/(\w+)\s*=\s*sm\.uuid\.new\(\s*"([0-9a-f-]{36})"\s*\)/g)) {
      const uuid = m[2].toLowerCase();
      if (!keys[uuid]) keys[uuid] = m[1];
    }
  } catch {
    // fichier absent
  }
  return keys;
}

const giveName = (title) => String(title).toLowerCase().trim().replace(/\s+/g, '_');

// La liste complète : [{ uuid, name, title, key, source, hasIcon, description }]
function scanItems(gameDir) {
  if (!gameDir) return [];
  const atlas = loadAtlas(gameDir);
  const keys = internalKeys(gameDir);
  const byUuid = new Map();
  for (const { source, file } of SOURCES) {
    let entries;
    try { entries = readGameJson(path.join(gameDir, ...file)); } catch { continue; }
    for (const [id, entry] of Object.entries(entries)) {
      const uuid = id.toLowerCase();
      if (!UUID.test(uuid) || !entry || !entry.title || byUuid.has(uuid)) continue;
      byUuid.set(uuid, {
        uuid, title: String(entry.title).trim(), key: keys[uuid] || null, source,
        hasIcon: Boolean(atlas[uuid]), description: entry.description ? String(entry.description).trim() : null,
      });
    }
  }
  // Noms pour /give, doublons numérotés dans un ordre stable (source, puis uuid)
  const order = { survival: 0, creative: 1, challenge: 2 };
  const items = [...byUuid.values()].sort((a, b) => (order[a.source] - order[b.source]) || a.uuid.localeCompare(b.uuid));
  const taken = new Set();
  for (const item of items) {
    const base = giveName(item.title) || item.uuid;
    let name = base;
    for (let n = 2; taken.has(name); n += 1) name = `${base}_${n}`;
    taken.add(name);
    item.name = name;
  }
  return items;
}

module.exports = { scanItems, fingerprint, loadAtlas, readGameJson, SOURCES };
