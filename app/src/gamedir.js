// SPDX-License-Identifier: GPL-3.0-or-later
// Trouve le dossier d'installation de Scrap Mechanic (Linux et Windows).
// On regarde les bibliothèques Steam connues, y compris celles listées dans libraryfolders.vdf.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const GAME = path.join('steamapps', 'common', 'Scrap Mechanic');

function steamRoots() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const x86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const roots = [path.join(x86, 'Steam'), path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Steam')];
    // Steam peut être installé ailleurs (autre disque) : son dossier est noté dans le registre
    try {
      const out = execSync('reg query "HKCU\\Software\\Valve\\Steam" /v SteamPath', { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      const found = /SteamPath\s+REG_SZ\s+(.+)/.exec(out);
      if (found) roots.unshift(path.normalize(found[1].trim()));
    } catch (error) {
      // pas de clé : on garde les dossiers habituels
    }
    return roots;
  }
  return [
    path.join(home, '.local', 'share', 'Steam'),
    path.join(home, '.steam', 'steam'),
    path.join(home, '.steam', 'root'),
    path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),   // Flatpak
  ];
}

// Les autres bibliothèques Steam (autres disques) sont listées dans libraryfolders.vdf
function libraryFolders(root) {
  try {
    const text = fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
    return [...text.matchAll(/"path"\s+"([^"]+)"/g)].map((m) => m[1].replace(/\\\\/g, '\\'));
  } catch (error) {
    return [];
  }
}

const isGameDir = (dir) => {
  try {
    return fs.statSync(path.join(dir, 'Release', 'ScrapMechanic.exe')).isFile();
  } catch (error) {
    return false;
  }
};

function findGameDir() {
  const libraries = new Set();
  for (const root of steamRoots()) {
    libraries.add(root);
    for (const extra of libraryFolders(root)) libraries.add(extra);
  }
  for (const library of libraries) {
    const dir = path.join(library, GAME);
    if (isGameDir(dir)) return dir;
  }
  return null;
}

module.exports = { findGameDir, isGameDir };
