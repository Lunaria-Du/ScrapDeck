// SPDX-License-Identifier: GPL-3.0-or-later
// Base de données locale de ScrapDeck (SQLite).
// On utilise sql.js : SQLite compilé en WebAssembly, donc rien à compiler pour Linux ou Windows.
// La base est chargée en mémoire au démarrage et réécrite sur le disque après chaque changement.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const SCHEMA_VERSION = 7;
const LOG_KEEP = 2000;          // nombre de lignes de journal gardées
const SAVE_DELAY_MS = 300;      // on regroupe les écritures rapprochées

const SCHEMA = `
  -- Positions enregistrées pour la téléportation (une liste commune à toutes les parties)
  CREATE TABLE IF NOT EXISTS positions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    world_id   INTEGER NOT NULL,
    x          REAL    NOT NULL,
    y          REAL    NOT NULL,
    z          REAL    NOT NULL,
    yaw        REAL    NOT NULL DEFAULT 0,
    pitch      REAL    NOT NULL DEFAULT 0,
    icon       TEXT,
    created_at TEXT    NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  -- Raccourcis clavier : une ligne par fonction (mods : 1 = Ctrl, 2 = Shift, 4 = Alt)
  CREATE TABLE IF NOT EXISTS hotkeys (
    feature TEXT    PRIMARY KEY,
    mods    INTEGER NOT NULL,
    vk      INTEGER NOT NULL,
    label   TEXT    NOT NULL
  );

  -- Réglages divers (clé -> valeur)
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
  );

  -- Journal d'activité (success : 1 = réussi, 0 = échec, NULL = information)
  CREATE TABLE IF NOT EXISTS activity_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT    NOT NULL DEFAULT (datetime('now', 'localtime')),
    action     TEXT    NOT NULL,
    details    TEXT,
    success    INTEGER
  );

  -- Copies de sauvegarde des parties faites par ScrapDeck
  CREATE TABLE IF NOT EXISTS backups (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT    NOT NULL DEFAULT (datetime('now', 'localtime')),
    save_name  TEXT    NOT NULL,
    file       TEXT    NOT NULL,
    size       INTEGER NOT NULL,
    automatic  INTEGER NOT NULL DEFAULT 1
  );

  -- Mode invité (version 5) : ce que l'hôte permet à chaque joueur qui a ScrapDeck, retenu par nom
  -- (le jeu ne donne pas l'identifiant Steam). level : 'none' (bloqué), 'self' (sur lui-même), 'all'
  CREATE TABLE IF NOT EXISTS guest_levels (
    name       TEXT    PRIMARY KEY,
    level      TEXT    NOT NULL,
    updated_at TEXT    NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  -- Listes de matériaux (version 6) : des objets à réunir avant de construire, avec une case « c'est bon »
  CREATE TABLE IF NOT EXISTS material_lists (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now', 'localtime'))
  );
  CREATE TABLE IF NOT EXISTS material_items (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    list_id    INTEGER NOT NULL,
    name       TEXT    NOT NULL,
    uuid       TEXT    NOT NULL,
    quantity   INTEGER NOT NULL DEFAULT 1,
    checked    INTEGER NOT NULL DEFAULT 0,
    UNIQUE (list_id, uuid)
  );

  -- Objets du jeu (version 7) : lus dans les fichiers du jeu (voir items.js), pour chercher et donner un objet
  -- même quand le jeu n'est pas lancé. name : le nom pour /give ; key : le nom interne du jeu (blk_metal1) ;
  -- source : le fichier d'origine (survival, creative, challenge) ; has_icon : une image existe dans les planches
  CREATE TABLE IF NOT EXISTS items (
    uuid        TEXT    PRIMARY KEY,
    name        TEXT    NOT NULL,
    title       TEXT    NOT NULL,
    key         TEXT,
    source      TEXT    NOT NULL,
    has_icon    INTEGER NOT NULL DEFAULT 0,
    description TEXT
  );

  -- Diagnostics de l'IA (module détachable : table simplement inutilisée sans lui)
  CREATE TABLE IF NOT EXISTS diagnoses (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT    NOT NULL DEFAULT (datetime('now', 'localtime')),
    trigger    TEXT    NOT NULL,
    model      TEXT,
    status     TEXT,
    summary    TEXT,
    cause      TEXT,
    actions    TEXT
  );
`;

class Store {
  constructor(file) {
    this.file = file;
    this.db = null;
    this.saveTimer = null;
  }

  async open() {
    const SQL = await initSqlJs({
      locateFile: (name) => path.join(path.dirname(require.resolve('sql.js')), name),
    });
    let data = null;
    try {
      data = fs.readFileSync(this.file);
    } catch (error) {
      // pas encore de base : on en crée une
    }
    try {
      this.db = data ? new SQL.Database(data) : new SQL.Database();
      this.db.exec('SELECT count(*) FROM sqlite_master');
    } catch (error) {
      // Fichier abîmé : on le met de côté et on repart d'une base vide
      const broken = `${this.file}.broken-${Date.now()}`;
      try { fs.renameSync(this.file, broken); } catch (ignored) { /* rien */ }
      console.error(`Database was unreadable, moved to ${broken}`);
      this.db = new SQL.Database();
    }
    this.db.exec(SCHEMA);
    // Version 4 : icône choisie pour chaque position (bases créées avant : colonne ajoutée)
    if (!this.all('PRAGMA table_info(positions)').some((column) => column.name === 'icon')) {
      this.db.exec('ALTER TABLE positions ADD COLUMN icon TEXT');
    }
    this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    this.saveNow();
  }

  // ---------------------------------------------------------------- Outils
  all(sql, params = []) {
    const statement = this.db.prepare(sql);
    statement.bind(params);
    const rows = [];
    while (statement.step()) rows.push(statement.getAsObject());
    statement.free();
    return rows;
  }

  run(sql, params = []) {
    this.db.run(sql, params);
    this.scheduleSave();
  }

  lastId() {
    return this.db.exec('SELECT last_insert_rowid()')[0].values[0][0];
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), SAVE_DELAY_MS);
  }

  // Écrit d'abord un fichier temporaire, puis le renomme : jamais de base à moitié écrite
  saveNow() {
    clearTimeout(this.saveTimer);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.tmp`;
      fs.writeFileSync(temp, Buffer.from(this.db.export()));
      fs.renameSync(temp, this.file);
    } catch (error) {
      console.error('Cannot save the database:', error.message);
    }
  }

  close() {
    if (this.db) this.saveNow();
  }

  // ---------------------------------------------------------------- Positions
  listPositions() {
    return this.all('SELECT * FROM positions ORDER BY name COLLATE NOCASE, id');
  }

  addPosition(p) {
    this.run('INSERT INTO positions (name, world_id, x, y, z, yaw, pitch) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [p.name, p.world_id, p.x, p.y, p.z, p.yaw, p.pitch]);
    return this.lastId();
  }

  renamePosition(id, name) {
    this.run('UPDATE positions SET name = ? WHERE id = ?', [name, id]);
  }

  setPositionIcon(id, icon) {
    this.run('UPDATE positions SET icon = ? WHERE id = ?', [icon, id]);
  }

  deletePosition(id) {
    this.run('DELETE FROM positions WHERE id = ?', [id]);
  }

  getPosition(id) {
    return this.all('SELECT * FROM positions WHERE id = ?', [id])[0] || null;
  }

  // ---------------------------------------------------------------- Raccourcis
  // Renvoie { feature: { mods, vk, label } }
  getHotkeys() {
    const result = {};
    for (const row of this.all('SELECT * FROM hotkeys')) {
      result[row.feature] = { mods: row.mods, vk: row.vk, label: row.label };
    }
    return result;
  }

  setHotkey(feature, binding) {
    this.db.run('DELETE FROM hotkeys WHERE feature = ?', [feature]);
    if (binding) {
      // Une touche ne sert qu'à une fonction : on la retire de l'ancienne
      this.db.run('DELETE FROM hotkeys WHERE mods = ? AND vk = ?', [binding.mods, binding.vk]);
      this.db.run('INSERT INTO hotkeys (feature, mods, vk, label) VALUES (?, ?, ?, ?)',
        [feature, binding.mods, binding.vk, binding.label]);
    }
    this.scheduleSave();
  }

  clearHotkeys() {
    this.run('DELETE FROM hotkeys');
  }

  // ---------------------------------------------------------------- Listes de matériaux
  // Renvoie [{ id, name, items: [{ id, name, uuid, quantity, checked }] }], la plus récente d'abord
  listMaterials() {
    const lists = this.all('SELECT id, name FROM material_lists ORDER BY id DESC');
    for (const list of lists) {
      list.items = this.all('SELECT id, name, uuid, quantity, checked FROM material_items WHERE list_id = ? ORDER BY id', [list.id])
        .map((item) => ({ ...item, checked: item.checked === 1 }));
    }
    return lists;
  }

  addMaterialList(name) {
    this.db.run('INSERT INTO material_lists (name) VALUES (?)', [name]);
    const id = this.lastId();
    this.scheduleSave();
    return id;
  }

  renameMaterialList(id, name) {
    this.run('UPDATE material_lists SET name = ? WHERE id = ?', [name, id]);
  }

  deleteMaterialList(id) {
    this.db.run('DELETE FROM material_items WHERE list_id = ?', [id]);
    this.run('DELETE FROM material_lists WHERE id = ?', [id]);
  }

  // Ajoute un objet, ou change sa quantité s'il est déjà dans la liste (add = true : on l'ajoute à l'existant)
  setMaterialItem(listId, item, add = false) {
    const existing = this.all('SELECT id, quantity FROM material_items WHERE list_id = ? AND uuid = ?', [listId, item.uuid])[0];
    if (existing) {
      this.run('UPDATE material_items SET quantity = ?, name = ? WHERE id = ?',
        [add ? existing.quantity + item.quantity : item.quantity, item.name, existing.id]);
    } else {
      this.run('INSERT INTO material_items (list_id, name, uuid, quantity) VALUES (?, ?, ?, ?)',
        [listId, item.name, item.uuid, item.quantity]);
    }
  }

  removeMaterialItem(id) {
    this.run('DELETE FROM material_items WHERE id = ?', [id]);
  }

  checkMaterialItem(id, checked) {
    this.run('UPDATE material_items SET checked = ? WHERE id = ?', [checked ? 1 : 0, id]);
  }

  uncheckMaterials(listId) {
    this.run('UPDATE material_items SET checked = 0 WHERE list_id = ?', [listId]);
  }

  // ---------------------------------------------------------------- Objets du jeu
  countItems() {
    return this.all('SELECT count(*) AS n FROM items')[0].n;
  }

  // Remplace toute la liste (après une lecture des fichiers du jeu)
  replaceItems(items) {
    this.db.exec('BEGIN');
    try {
      this.db.run('DELETE FROM items');
      const insert = this.db.prepare('INSERT INTO items (uuid, name, title, key, source, has_icon, description) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const item of items) insert.run([item.uuid, item.name, item.title, item.key, item.source, item.hasIcon ? 1 : 0, item.description]);
      insert.free();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.scheduleSave();
  }

  // Objets dont le nom, le titre ou le nom interne contient le texte ; les noms les plus courts d'abord
  searchItems(text, limit = 60) {
    const like = `%${String(text).toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`).replace(/\s+/g, '_')}%`;
    return this.all(`SELECT uuid, name, title, key, source, has_icon FROM items
      WHERE name LIKE ? ESCAPE '\\' OR lower(key) LIKE ? ESCAPE '\\' OR lower(title) LIKE ? ESCAPE '\\'
      ORDER BY length(name), name LIMIT ?`, [like, like, like.replace(/_/g, ' '), limit])
      .map((item) => ({ ...item, hasIcon: item.has_icon === 1, has_icon: undefined }));
  }

  // ---------------------------------------------------------------- Mode invité
  // Renvoie { nom: niveau }
  getGuestLevels() {
    const result = {};
    for (const row of this.all('SELECT name, level FROM guest_levels')) result[row.name] = row.level;
    return result;
  }

  // level null : on oublie ce joueur (il sera redemandé)
  setGuestLevel(name, level) {
    this.db.run('DELETE FROM guest_levels WHERE name = ?', [name]);
    if (level) this.db.run('INSERT INTO guest_levels (name, level) VALUES (?, ?)', [name, level]);
    this.scheduleSave();
  }

  // ---------------------------------------------------------------- Réglages
  getSetting(key, fallback = null) {
    const row = this.all('SELECT value FROM settings WHERE key = ?', [key])[0];
    return row ? row.value : fallback;
  }

  setSetting(key, value) {
    this.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, String(value)]);
  }

  // ---------------------------------------------------------------- Journal
  addLog(action, details, success) {
    this.db.run('INSERT INTO activity_log (action, details, success) VALUES (?, ?, ?)',
      [String(action), String(details), success === null || success === undefined ? null : (success ? 1 : 0)]);
    this.db.run('DELETE FROM activity_log WHERE id <= (SELECT max(id) FROM activity_log) - ?', [LOG_KEEP]);
    this.scheduleSave();
  }

  // Les dernières lignes, de la plus récente à la plus ancienne
  recentLog(limit = 200) {
    return this.all('SELECT * FROM activity_log ORDER BY id DESC LIMIT ?', [limit]);
  }

  clearLog() {
    this.run('DELETE FROM activity_log');
  }

  // ---------------------------------------------------------------- Copies de sauvegarde
  addBackup(b) {
    this.run('INSERT INTO backups (save_name, file, size, automatic) VALUES (?, ?, ?, ?)',
      [b.saveName, b.file, b.size, b.automatic ? 1 : 0]);
  }

  // Les copies encore présentes sur le disque, les plus récentes d'abord
  listBackups(limit = 10) {
    return this.all('SELECT * FROM backups ORDER BY id DESC LIMIT ?', [limit * 3])
      .filter((b) => require('fs').existsSync(b.file)).slice(0, limit);
  }

  // Les fichiers des copies manuelles (à ne jamais supprimer automatiquement)
  manualBackupFiles() {
    return new Set(this.all('SELECT file FROM backups WHERE automatic = 0').map((b) => b.file));
  }

  deleteBackup(id) {
    this.run('DELETE FROM backups WHERE id = ?', [id]);
  }

  // Minutes depuis la dernière copie de cette partie (Infinity si aucune)
  minutesSinceBackup(saveName) {
    const row = this.all("SELECT (julianday('now', 'localtime') - julianday(max(created_at))) * 1440 AS m FROM backups WHERE save_name = ?", [saveName])[0];
    return row && row.m !== null ? row.m : Infinity;
  }

  // ---------------------------------------------------------------- Diagnostics IA
  addDiagnosis(d) {
    this.run('INSERT INTO diagnoses (trigger, model, status, summary, cause, actions) VALUES (?, ?, ?, ?, ?, ?)',
      [d.trigger, d.model, d.status, d.summary, d.cause, JSON.stringify(d.actions || [])]);
    this.run('DELETE FROM diagnoses WHERE id <= (SELECT max(id) FROM diagnoses) - 100');
  }

  latestDiagnosis() {
    const row = this.all('SELECT * FROM diagnoses ORDER BY id DESC LIMIT 1')[0];
    if (!row) return null;
    try { row.actions = JSON.parse(row.actions); } catch (error) { row.actions = []; }
    return row;
  }
}

module.exports = { Store };
