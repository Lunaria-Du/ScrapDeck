// SPDX-License-Identifier: GPL-3.0-or-later
// Pont entre l'interface (page web) et le programme principal.
// L'interface n'a accès qu'à ces quelques fonctions, rien d'autre du système.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('scrapdeck', {
  // Jeu
  getState: () => ipcRenderer.invoke('get-state'),
  order: (text) => ipcRenderer.invoke('order', text),
  setDemo: (on) => ipcRenderer.invoke('set-demo', on),
  onStatus: (callback) => ipcRenderer.on('status', (_event, status) => callback(status)),
  onGameEvent: (callback) => ipcRenderer.on('game-event', (_event, data) => callback(data)),
  // Mode invité (chez l'hôte : ce qu'on permet à chaque joueur qui a ScrapDeck)
  guestLevels: () => ipcRenderer.invoke('guest-levels'),
  setGuestLevel: (name, level) => ipcRenderer.invoke('guest-level-set', name, level),
  // Listes de matériaux
  materialsList: () => ipcRenderer.invoke('materials-list'),
  materialsAdd: (name) => ipcRenderer.invoke('materials-add', name),
  materialsRename: (id, name) => ipcRenderer.invoke('materials-rename', id, name),
  materialsDelete: (id) => ipcRenderer.invoke('materials-delete', id),
  materialsItemSet: (listId, item, add) => ipcRenderer.invoke('materials-item-set', listId, item, add),
  materialsItemRemove: (id) => ipcRenderer.invoke('materials-item-remove', id),
  materialsItemCheck: (id, checked) => ipcRenderer.invoke('materials-item-check', id, checked),
  materialsUncheck: (listId) => ipcRenderer.invoke('materials-uncheck', listId),
  // Blueprints
  blueprintsList: () => ipcRenderer.invoke('blueprints-list'),
  blueprintIcon: (id) => ipcRenderer.invoke('blueprint-icon', id),
  blueprintMaterials: (id) => ipcRenderer.invoke('blueprint-materials', id),
  blueprintEdit: (id, fields) => ipcRenderer.invoke('blueprint-edit', id, fields),
  blueprintTrash: (id) => ipcRenderer.invoke('blueprint-trash', id),
  blueprintRestore: (entry) => ipcRenderer.invoke('blueprint-restore', entry),
  blueprintToList: (id, name) => ipcRenderer.invoke('blueprint-to-list', id, name),
  blueprintSpawn: (id, rotation) => ipcRenderer.invoke('blueprint-spawn', id, rotation),
  blueprintMirror: (id, axis) => ipcRenderer.invoke('blueprint-mirror', id, axis),
  blueprintIconSet: (id) => ipcRenderer.invoke('blueprint-icon-set', id),
  blueprintIconReset: (id) => ipcRenderer.invoke('blueprint-icon-reset', id),
  // Succès
  achievementsList: () => ipcRenderer.invoke('achievements-list'),
  achievementIcon: (key, unlocked) => ipcRenderer.invoke('achievement-icon', key, unlocked),
  // Raccourcis
  getHotkeys: () => ipcRenderer.invoke('get-hotkeys'),
  setHotkey: (feature, binding) => ipcRenderer.invoke('set-hotkey', feature, binding),
  clearHotkeys: () => ipcRenderer.invoke('clear-hotkeys'),
  // Positions
  listPositions: () => ipcRenderer.invoke('positions-list'),
  addPosition: (name) => ipcRenderer.invoke('positions-add', name),
  renamePosition: (id, name) => ipcRenderer.invoke('positions-rename', id, name),
  deletePosition: (id) => ipcRenderer.invoke('positions-delete', id),
  setPositionIcon: (id, icon) => ipcRenderer.invoke('positions-icon', id, icon),
  teleport: (id) => ipcRenderer.invoke('positions-teleport', id),
  // Journal
  saveLog: (entry) => ipcRenderer.invoke('log-add', entry),
  recentLog: () => ipcRenderer.invoke('log-recent'),
  clearLog: () => ipcRenderer.invoke('log-clear'),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
  chooseGameDir: () => ipcRenderer.invoke('choose-game-dir'),
  gameFonts: () => ipcRenderer.invoke('game-fonts'),
  gameIcons: () => ipcRenderer.invoke('game-icons'),
  itemIcons: (uuids) => ipcRenderer.invoke('item-icons', uuids),
  itemsSearch: (text) => ipcRenderer.invoke('items-search', text),
  itemsInfo: () => ipcRenderer.invoke('items-info'),
  getSetting: (key) => ipcRenderer.invoke('setting-get', key),
  setSetting: (key, value) => ipcRenderer.invoke('setting-set', key, value),
  // Installation du connecteur dans le jeu
  installCheck: () => ipcRenderer.invoke('install-check'),
  installRun: () => ipcRenderer.invoke('install-run'),
  installRemove: () => ipcRenderer.invoke('install-remove'),
  // Journal des changements ('connector' : depuis le connecteur du jeu ; 'all' : tout) et nouvelles versions
  changelog: (which) => ipcRenderer.invoke('changelog', which),
  checkAppUpdate: () => ipcRenderer.invoke('app-update-check'),
  openRelease: (url) => ipcRenderer.invoke('open-release', url),
  onInstallNeeded: (callback) => ipcRenderer.on('install-needed', (_event, state) => callback(state)),
  // Mise à jour Steam du jeu
  onGameUpdated: (callback) => ipcRenderer.on('game-updated', (_event, update) => callback(update)),
  gameUpdateAck: () => ipcRenderer.invoke('game-update-ack'),
  // Mods
  modsList: () => ipcRenderer.invoke('mods-list'),
  modsPick: () => ipcRenderer.invoke('mods-pick'),
  modsPlace: (token, index, rel) => ipcRenderer.invoke('mods-place', token, index, rel),
  modsAdd: (token, options) => ipcRenderer.invoke('mods-add', token, options),
  modsExportPack: () => ipcRenderer.invoke('mods-export-pack'),
  steamVerify: () => ipcRenderer.invoke('steam-verify'),
  modsCancel: (token) => ipcRenderer.invoke('mods-cancel', token),
  modsInstall: (id) => ipcRenderer.invoke('mods-install', id),
  modsUninstall: (id) => ipcRenderer.invoke('mods-uninstall', id),
  modsInstallAll: () => ipcRenderer.invoke('mods-install-all'),
  modsUninstallAll: () => ipcRenderer.invoke('mods-uninstall-all'),
  modsReinstall: () => ipcRenderer.invoke('mods-reinstall'),
  modsRemove: (id) => ipcRenderer.invoke('mods-remove', id),
  modsExport: (id) => ipcRenderer.invoke('mods-export', id),
  modsFingerprint: () => ipcRenderer.invoke('mods-fingerprint'),
  modsReportSave: () => ipcRenderer.invoke('mods-report-save'),
  modsCompare: () => ipcRenderer.invoke('mods-compare'),
  // Copies de sauvegarde
  listBackups: () => ipcRenderer.invoke('backups-list'),
  backupNow: () => ipcRenderer.invoke('backup-now'),
  restoreBackup: (id) => ipcRenderer.invoke('backup-restore', id),
  deleteBackup: (id) => ipcRenderer.invoke('backup-delete', id),
  openBackupsFolder: () => ipcRenderer.invoke('open-backups-folder'),
  onBackupDone: (callback) => ipcRenderer.on('backup-done', (_event, result) => callback(result)),
  // IA (module détachable)
  aiSettings: (changes) => ipcRenderer.invoke('ai-settings', changes),
  aiDiagnose: () => ipcRenderer.invoke('ai-diagnose'),
  aiTest: () => ipcRenderer.invoke('ai-test'),
  aiLatest: () => ipcRenderer.invoke('ai-latest'),
  onAiResult: (callback) => ipcRenderer.on('ai-result', (_event, data) => callback(data)),
  onAiBusy: (callback) => ipcRenderer.on('ai-busy', (_event, busy) => callback(busy)),
});
