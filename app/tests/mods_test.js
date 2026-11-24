// SPDX-License-Identifier: GPL-3.0-or-later
// Test du gestionnaire de mods sur un faux dossier de jeu (sans le vrai jeu ni Electron).
// Lancer : node app/tests/mods_test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const AdmZip = require('adm-zip');
const { ModManager, cleanName } = require('../src/mods');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scrapdeck-mods-'));
const game = path.join(tmp, 'Scrap Mechanic');
const data = path.join(tmp, 'data');
const put = (rel, content) => {
  const file = path.join(game, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const get = (rel) => {
  try { return fs.readFileSync(path.join(game, ...rel.split('/')), 'utf8'); } catch { return null; }
};
const lines = (n, extra = {}) => Array.from({ length: n }, (_, i) => extra[i] || `line ${i}`).join('\n') + '\n';

// Jeu d'origine
const SEAT = 'Survival/Scripts/game/interactables/DriverSeat.lua';
const TAPE = 'Survival/Scripts/game/units/TapeBotUnit.lua';
const BANK = 'Data/Audio/Banks/Master Bank.bank';
put(SEAT, lines(40, { 5: 'DriverSeat.maxChildCount = 20' }));
put(TAPE, lines(30, { 10: 'local damage = 50' }).replace(/\n/g, '\r\n'));
put(BANK, Buffer.from([1, 2, 3, 0, 4]));
put('Release/vcruntime140_1_.dll', 'loader');
put('Data/Scripts/game/DriverSeat.lua', lines(10));   // même nom ailleurs : il faut choisir le bon

let running = false;
let build = '100';
const mm = new ModManager({ dataDir: data, gameDir: () => game, isGameRunning: () => running, readBuild: () => ({ build }) });
const ok = (r, what) => { assert(r.ok, `${what}: ${r.text}`); return r; };

// 1. Fichier modifié à la main (siège)
const seatFile = path.join(tmp, 'DriverSeat.lua');
fs.writeFileSync(seatFile, lines(40, { 5: 'DriverSeat.maxChildCount = 100' }));
let a = ok(mm.analyze([seatFile]), 'analyze seat');
assert.strictEqual(a.modKind, 'files');
assert.strictEqual(a.files[0].path, SEAT, 'closest file chosen');
assert.strictEqual(a.files[0].op, 'patch');
assert.deepStrictEqual(a.files[0].suggestions.slice(0, 2).sort(), ['Data/Scripts/game/DriverSeat.lua', SEAT].sort());
ok(mm.add(a.token, { name: 'Driver seat 100' }), 'add seat');

// 2. Zip façon Nexus avec les dossiers du jeu (fichier CRLF réécrit en LF, nouveau fichier, son, script)
const zip = new AdmZip();
zip.addFile('Forgiving/files/Survival/Scripts/game/units/TapeBotUnit.lua', Buffer.from(lines(30, { 10: 'local damage = 5' })));
zip.addFile('Forgiving/files/Survival/Objects/Database/ShapeSets/thing.shapeset', Buffer.from('{"x":1}\n'));
zip.addFile('Forgiving/files/data/audio/banks/Master Bank.bank', Buffer.from([9, 9, 0, 9]));
zip.addFile('Forgiving/README.txt', Buffer.from('hello'));
zip.addFile('Forgiving/Install.bat', Buffer.from('echo'));
const zipFile = path.join(tmp, 'Forgiving 12 1.0 2026-10-12T12-18Z abc.zip');
zip.writeZip(zipFile);
a = ok(mm.analyze([zipFile]), 'analyze zip');
assert.strictEqual(a.modKind, 'game');
assert.strictEqual(a.name, 'Forgiving');
const ops = Object.fromEntries(a.files.filter((f) => f.path).map((f) => [f.path, f.op]));
assert(a.files.some((f) => f.from.endsWith('Install.bat') && f.op === 'skip' && f.why === 'install script'));
assert.strictEqual(ops[TAPE], 'patch');
assert.strictEqual(ops[BANK], 'replace', 'case-insensitive path resolved to the real one');
assert.strictEqual(ops['Survival/Objects/Database/ShapeSets/thing.shapeset'], 'new');
assert.strictEqual(a.files.find((f) => f.path === TAPE).changes, 2, 'CRLF vs LF: only the real change');
assert(a.warnings.some((w) => /install script/.test(w)));
assert(a.everyone);
ok(mm.add(a.token), 'add zip');

// 3. Mod DLL
const dll = new AdmZip();
dll.addFile('FastPhysics/files/FastPhysics.dll', Buffer.from('MZdll'));
dll.addFile('FastPhysics/files/FastPhysics.ini', Buffer.from('a=1\n'));
dll.addFile('FastPhysics/files/SMModLoader.dll', Buffer.from('MZloader'));
dll.addFile('FastPhysics/files/install.ps1', Buffer.from('x'));
const dllFile = path.join(tmp, 'FastPhysics 63 1.1.0 2026-10-19T17-22Z ymKJxRq3t.zip');
dll.writeZip(dllFile);
a = ok(mm.analyze([dllFile]), 'analyze dll');
assert.strictEqual(a.modKind, 'dll');
assert.strictEqual(a.name, 'FastPhysics');
assert(!a.everyone, 'DLL mod: host only');
assert.deepStrictEqual(a.files.filter((f) => f.path).map((f) => `${f.path}:${f.op}`).sort(), ['Release/DLLModules/FastPhysics.dll:new', 'Release/DLLModules/FastPhysics.ini:config']);
ok(mm.add(a.token), 'add dll');

// 4. Installer tout
running = true;
assert(!mm.installAll().ok, 'refused while the game runs');
running = false;
ok(mm.installAll(), 'install all');
assert(get(SEAT).includes('maxChildCount = 100'));
assert(get(TAPE).includes('local damage = 5\r\n'), 'patched file keeps CRLF');
assert.strictEqual(get('Release/DLLModules/FastPhysics.ini'), 'a=1\n');
let list = mm.list();
assert(list.mods.every((m) => m.status === 'on'), JSON.stringify(list.mods.map((m) => [m.id, m.status])));
const firstSeat = get(SEAT);

// 5. Réinstaller ne change rien ; un réglage modifié par l'utilisateur est gardé
put('Release/DLLModules/FastPhysics.ini', 'a=2\n');
let r = ok(mm.reinstall(), 'reinstall');
assert.strictEqual(r.written, 0, 'nothing rewritten');
assert.strictEqual(get('Release/DLLModules/FastPhysics.ini'), 'a=2\n');

// 6. Mise à jour du jeu : Steam remet les fichiers, avec un changement loin du mod
build = '101';
put(SEAT, lines(40, { 5: 'DriverSeat.maxChildCount = 20', 35: 'new game code' }));
put(TAPE, lines(30, { 10: 'local damage = 50' }).replace(/\n/g, '\r\n'));
list = mm.list();
assert.strictEqual(list.mods.find((m) => m.id === 'driver-seat-100').status, 'gone');
ok(mm.reinstall(), 'reinstall after update');
assert(get(SEAT).includes('maxChildCount = 100') && get(SEAT).includes('new game code'), 'patch applied on the new version');
assert.notStrictEqual(get(SEAT), firstSeat);

// 7. Mise à jour qui change l'endroit du mod : mod sauté, les autres restent
put(SEAT, lines(40, { 4: 'changed by devs', 5: 'DriverSeat.maxChildCount = 25', 6: 'also changed' }));
r = mm.reinstall();
assert(!r.ok && /Skipped: Driver seat 100/.test(r.text), r.text);
assert(get(SEAT).includes('maxChildCount = 25'), 'game file left as the game has it');
list = mm.list();
assert.strictEqual(list.mods.find((m) => m.id === 'driver-seat-100').status, 'failed');
assert.strictEqual(list.mods.find((m) => m.id === 'forgiving').status, 'on');

// 8. Désinstaller un mod puis tout
r = mm.uninstall('forgiving');
assert(/Skipped: Driver seat 100/.test(r.text), 'the seat conflict is still reported');
assert(get(TAPE).includes('local damage = 50\r\n'));
assert.strictEqual(get('Survival/Objects/Database/ShapeSets/thing.shapeset'), null, 'new file removed');
assert.deepStrictEqual([...fs.readFileSync(path.join(game, ...BANK.split('/')))], [1, 2, 3, 0, 4], 'binary restored');
ok(mm.uninstallAll(), 'uninstall all');
assert.strictEqual(get('Release/DLLModules/FastPhysics.dll'), null);
assert.deepStrictEqual(mm.loadState().files, {}, 'nothing left in the state');

// 9. Empreinte et comparaison
put(SEAT, lines(40, { 5: 'DriverSeat.maxChildCount = 20' }));
const rep1 = ok(mm.report(), 'report');
const rep2 = mm.report();
assert.strictEqual(rep1.fingerprint, rep2.fingerprint, 'stable fingerprint');
assert(mm.compare(rep1).match, 'same as myself');
ok(mm.install('forgiving'), 'install forgiving');
const cmp = mm.compare(rep1);
assert(!cmp.match);
assert(cmp.differences.some((d) => d.path === TAPE && d.what === 'different' && d.yours.includes('Forgiving')), JSON.stringify(cmp.differences));
assert(cmp.differences.some((d) => d.path.endsWith('thing.shapeset') && d.what === 'only yours'));

// 10. Export / import d'un mod au format ScrapDeck
const exported = path.join(tmp, 'forgiving.zip');
ok(mm.exportMod('forgiving', exported), 'export');
a = ok(mm.analyze([exported]), 'analyze export');
assert.strictEqual(a.modKind, 'scrapdeck');
assert(a.duplicate && a.duplicate.identical, 'an exported mod re-imported is a duplicate');
assert(!mm.add(a.token, { name: 'Forgiving copy' }).ok, 'identical duplicate refused');
a = ok(mm.analyze([exported]), 'analyze export again');
assert.strictEqual(mm.libraryIds().length, 3, 'nothing added');

// 11. Supprimer
ok(mm.remove('forgiving'), 'remove');
assert(get(TAPE).includes('local damage = 50\r\n'), 'removed mod is uninstalled first');
assert(!mm.libraryIds().includes('forgiving'));

// 12. Image : une icône collée dans la planche, la planche change avec une mise à jour
const Png = require('../src/png');
const ATLAS = 'Survival/Gui/IconMapSurvival.png';
const blank = (w, h) => ({ width: w, height: h, pixels: Buffer.alloc(w * h * 4) });
const square = (img, x0, y0, size, v) => {
  for (let y = y0; y < y0 + size; y += 1) for (let x = x0; x < x0 + size; x += 1) img.pixels.fill(v, (y * img.width + x) * 4, (y * img.width + x) * 4 + 4);
};
const atlas = blank(384, 384);
square(atlas, 0, 0, 96, 50);
put(ATLAS, Png.encode(atlas));
const modded = blank(384, 384);
square(modded, 0, 0, 96, 50);
square(modded, 288, 288, 96, 200);   // l'icône du mod, en bas à droite
const icon = new AdmZip();
icon.addFile('Survival/Gui/IconMapSurvival.png', Png.encode(modded));
const iconZip = path.join(tmp, 'Icon mod.zip');
icon.writeZip(iconZip);
a = ok(mm.analyze([iconZip]), 'analyze image');
assert.strictEqual(a.files[0].op, 'image');
assert.strictEqual(a.files[0].changes, 9, '96 px icon = 3x3 tiles of 32 px');
r = ok(mm.add(a.token, { name: 'Icon mod' }), 'add image');
r.id = 'icon-mod';
ok(mm.install(r.id), 'install image');
let now = Png.decode(fs.readFileSync(path.join(game, ...ATLAS.split('/'))));
assert.strictEqual(now.pixels[(300 * 384 + 300) * 4], 200, 'icon pasted');
const updated = blank(384, 384);
square(updated, 0, 0, 96, 50);
square(updated, 96, 0, 96, 77);   // nouvelle icône du jeu
put(ATLAS, Png.encode(updated));
ok(mm.reinstall(), 'reinstall image');
now = Png.decode(fs.readFileSync(path.join(game, ...ATLAS.split('/'))));
assert.strictEqual(now.pixels[(300 * 384 + 300) * 4], 200, 'icon pasted again');
assert.strictEqual(now.pixels[(10 * 384 + 100) * 4], 77, 'new game icon kept');
ok(mm.uninstall(r.id), 'uninstall image');
assert(fs.readFileSync(path.join(game, ...ATLAS.split('/'))).equals(Png.encode(updated)), 'atlas restored');
const exp2 = path.join(tmp, 'icon.zip');
ok(mm.exportMod(r.id, exp2), 'export image');
assert(new AdmZip(exp2).getEntries().some((e) => e.entryName.endsWith('.rgba')), 'tiles exported');

// 13. Fichier sans place (façon ComfortLogic d'origine) : on choisit sa place à la main
const cl = new AdmZip();
cl.addFile('ComfortLogic/files/ComfortLogic.dll', Buffer.from('MZcl'));
cl.addFile('ComfortLogic/files/ComfortLogic.ini', Buffer.from('b=1\n'));
cl.addFile('ComfortLogic/files/comfortlogic_clear_index.png', Buffer.from('PNGDATA'));
cl.addFile('ComfortLogic/files/SMModLoader.dll', Buffer.from('MZloader'));
const clZip = path.join(tmp, 'ComfortLogic 1.0.0 60 1 2026-10-12T12-18Z SlAyig0T1.zip');
cl.writeZip(clZip);
a = ok(mm.analyze([clZip]), 'analyze comfortlogic');
let pngRow = a.files.find((f) => f.from.endsWith('.png'));
assert.strictEqual(pngRow.op, 'skip');
assert.strictEqual(pngRow.suggestions[0], 'Data/Gui/comfortlogic_clear_index.png', 'png suggestion');
assert(a.warnings.some((w) => /no place/.test(w)));
assert(!mm.place(a.token, pngRow.index, '../etc/passwd').ok, 'outside the game refused');
a = ok(mm.place(a.token, pngRow.index, 'Data/Gui/'), 'place png in a folder');
pngRow = a.files.find((f) => f.from.endsWith('.png'));
assert.strictEqual(pngRow.path, 'Data/Gui/comfortlogic_clear_index.png');
assert.strictEqual(pngRow.op, 'new');
const iniRow = a.files.find((f) => f.from.endsWith('.ini'));
a = ok(mm.place(a.token, iniRow.index, null), 'leave the ini out');
assert.strictEqual(a.files.find((f) => f.from.endsWith('.ini')).op, 'skip');
r = ok(mm.add(a.token, { name: 'ComfortLogic' }), 'add comfortlogic');
assert.deepStrictEqual(mm.readMod('comfortlogic').entries.map((e) => e.path).sort(), ['Data/Gui/comfortlogic_clear_index.png', 'Release/DLLModules/ComfortLogic.dll']);

// 14. Même nom, autre contenu : remplacer (le mod installé est réappliqué)
ok(mm.install('comfortlogic'), 'install comfortlogic');
cl.updateFile('ComfortLogic/files/ComfortLogic.dll', Buffer.from('MZcl v2'));
cl.writeZip(clZip);
a = ok(mm.analyze([clZip]), 'analyze comfortlogic v2');
assert(a.duplicate && !a.duplicate.identical && a.duplicate.id === 'comfortlogic', 'same name detected');
r = ok(mm.add(a.token, { name: 'ComfortLogic', replace: true }), 'replace comfortlogic');
assert.strictEqual(get('Release/DLLModules/ComfortLogic.dll'), 'MZcl v2', 'new version installed');
assert(!mm.libraryIds().includes('comfortlogic-2'));

// 15. Pack : export de tout, import dans une autre bibliothèque, installation d'un coup
const packFile = path.join(tmp, 'pack.zip');
ok(mm.exportPack(packFile), 'export pack');
const other = new ModManager({ dataDir: path.join(tmp, 'friend'), gameDir: () => game, isGameRunning: () => false, readBuild: () => ({ build }) });
ok(other.uninstallAll(), 'friend starts clean');   // (même dossier de jeu : la 1re bibliothèque n'y est plus pour rien)
mm.uninstallAll();
a = ok(other.analyze([packFile]), 'analyze pack');
assert.strictEqual(a.kind, 'pack');
assert.strictEqual(a.mods.length, mm.libraryIds().length);
r = ok(other.add(a.token, { install: true }), 'add pack');
assert.deepStrictEqual(other.libraryIds(), mm.libraryIds(), 'same mods, same ids');
assert(get('Release/DLLModules/ComfortLogic.dll') === 'MZcl v2', 'installed mods of the pack are installed');
a = ok(other.analyze([packFile]), 'analyze pack again');
assert(a.mods.every((m) => m.duplicate && m.duplicate.identical), 'all already there');

// 16. Le cas de l'ami : son jeu contient encore les mods posés par l'ancien installateur
{
  const pristine = {
    'Survival/Scripts/game/interactables/DriverSeat.lua': lines(40, { 5: 'DriverSeat.maxChildCount = 20' }),
    'Survival/Scripts/game/SurvivalGame.lua': lines(30),
    'Survival/Gui/IconMapSurvival.png': null,
  };
  const hostGame = path.join(tmp, 'host-game');
  const friendGame = path.join(tmp, 'friend-game');
  const write = (root, rel, content) => {
    const file = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const read = (root, rel) => { try { return fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8'); } catch { return null; } };
  for (const root of [hostGame, friendGame]) {
    for (const [rel, content] of Object.entries(pristine)) if (content) write(root, rel, content);
  }
  // Les mods, faits sur le jeu d'origine de l'hôte
  const host = new ModManager({ dataDir: path.join(tmp, 'host-data'), gameDir: () => hostGame, isGameRunning: () => false, readBuild: () => ({ build: '7' }) });
  const seatMod = path.join(tmp, 'seat16.zip');
  const z1 = new AdmZip();
  z1.addFile('Seat/Survival/Scripts/game/interactables/DriverSeat.lua', Buffer.from(lines(40, { 5: 'DriverSeat.maxChildCount = 100' })));
  z1.writeZip(seatMod);
  const radarMod = path.join(tmp, 'radar16.zip');
  const z2 = new AdmZip();
  z2.addFile('Radar/Survival/Scripts/game/SurvivalGame.lua', Buffer.from(lines(30) + '-- BEGIN RADAR\nradar()\n-- END RADAR\n'));
  z2.addFile('Radar/Survival/Gui/SeekerbotRadar/status.png', Buffer.from('PNG1'));
  z2.writeZip(radarMod);
  for (const zipPath of [seatMod, radarMod]) ok(host.add(ok(host.analyze([zipPath]), 'host analyze').token, {}), 'host add');
  ok(host.installAll(), 'host install');
  const packPath = path.join(tmp, 'pack16.zip');
  ok(host.exportPack(packPath), 'host pack');

  // Chez l'ami : les mêmes mods, déjà posés par l'ancien installateur (+ un fichier nouveau resté là)
  write(friendGame, 'Survival/Scripts/game/interactables/DriverSeat.lua', read(hostGame, 'Survival/Scripts/game/interactables/DriverSeat.lua'));
  write(friendGame, 'Survival/Scripts/game/SurvivalGame.lua', read(hostGame, 'Survival/Scripts/game/SurvivalGame.lua'));
  write(friendGame, 'Survival/Gui/SeekerbotRadar/status.png', 'PNG1');
  const friend = new ModManager({ dataDir: path.join(tmp, 'friend-data'), gameDir: () => friendGame, isGameRunning: () => false, readBuild: () => ({ build: '7' }) });
  const seatAgain = friend.analyze([seatMod]);
  assert(seatAgain.empty && seatAgain.warnings.some((w) => /already exactly like this/.test(w)), 'import warns that the file is already modded');
  friend.pending.clear();
  r = friend.add(ok(friend.analyze([packPath]), 'friend pack').token, { install: true });
  assert(/Already in the game files/.test(r.text), r.text);
  assert.strictEqual((read(friendGame, 'Survival/Scripts/game/SurvivalGame.lua').match(/BEGIN RADAR/g) || []).length, 1, 'radar block NOT added twice');
  let fl = friend.list().mods;
  assert(fl.every((m) => m.status === 'failed' && /Steam/.test(m.detail)), JSON.stringify(fl.map((m) => [m.id, m.status, m.detail])));

  // Steam remet les fichiers d'origine (le fichier nouveau reste), puis Reinstall
  for (const [rel, content] of Object.entries(pristine)) if (content) write(friendGame, rel, content);
  ok(friend.reinstall(), 'friend reinstall after verify');
  fl = friend.list().mods;
  assert(fl.every((m) => m.status === 'on'), JSON.stringify(fl.map((m) => [m.id, m.status, m.detail])));
  for (const rel of ['Survival/Scripts/game/interactables/DriverSeat.lua', 'Survival/Scripts/game/SurvivalGame.lua']) {
    assert.strictEqual(read(friendGame, rel), read(hostGame, rel), `${rel} identical to the host`);
  }
  const cmp = friend.compare(host.report());
  assert(cmp.match, JSON.stringify(cmp.differences));
  // Une image différente (ex. écrite par un autre outil) ne compte pas dans l'empreinte
  write(friendGame, 'Survival/Gui/SeekerbotRadar/status.png', 'PNG-other');
  const cmp2 = friend.compare(host.report());
  assert(cmp2.match && cmp2.others.length === 1, JSON.stringify(cmp2));
  write(friendGame, 'Survival/Gui/SeekerbotRadar/status.png', 'PNG1');
  // Le reste de l'ancienne installation appartient maintenant au mod : retiré à la désinstallation
  ok(friend.uninstallAll(), 'friend uninstall');
  assert.strictEqual(read(friendGame, 'Survival/Gui/SeekerbotRadar/status.png'), null, 'leftover removed');
  assert.strictEqual(read(friendGame, 'Survival/Scripts/game/SurvivalGame.lua'), pristine['Survival/Scripts/game/SurvivalGame.lua']);
}

assert.strictEqual(cleanName('ComfortLogic 1.0.0 60 1 2026-10-12T12-18Z SlAyig0T1.zip'), 'ComfortLogic');
assert.strictEqual(cleanName('Seekerbot Radar 58 1 2026-09-28T20-42Z NEbihWyra'), 'Seekerbot Radar');
assert.strictEqual(cleanName('Trash Can 62 1.0.0 2026-10-12T13-11Z iuHx2nJav.zip'), 'Trash Can');
assert.strictEqual(cleanName('Forgiving Tapebots.zip'), 'Forgiving Tapebots');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('mods_test: all checks passed');
