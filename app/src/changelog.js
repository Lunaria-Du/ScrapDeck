// SPDX-License-Identifier: GPL-3.0-or-later
// Le journal des changements (CHANGELOG.md à la racine du projet), et la recherche d'une nouvelle
// version de ScrapDeck sur GitHub.
// - Le fichier est copié dans app/resources/ par les scripts de construction (le conteneur Windows ne
//   voit que app/) ; en développement, on le lit directement à la racine.
// - Une section par version : "## <version> - <date>", puis des lignes "### …" et "- …".
const fs = require('fs');
const path = require('path');

const REPO = 'Lunaria-Du/ScrapDeck';
const RELEASES_URL = `https://github.com/${REPO}/releases`;

// Compare deux versions "1.2.3" (ou "1.2.3-beta.1") : <0, 0 ou >0
function compareVersions(a, b) {
  const split = (v) => String(v || '').replace(/^v/, '').split('-');
  const [mainA, preA] = split(a);
  const [mainB, preB] = split(b);
  const numsA = mainA.split('.').map((n) => parseInt(n, 10) || 0);
  const numsB = mainB.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(numsA.length, numsB.length); i++) {
    const diff = (numsA[i] || 0) - (numsB[i] || 0);
    if (diff) return diff;
  }
  // 1.2.0-beta passe avant 1.2.0
  if (preA && !preB) return -1;
  if (!preA && preB) return 1;
  return String(preA || '').localeCompare(String(preB || ''));
}

// Texte du fichier → [{ version, date, lines: [...] }], la plus récente d'abord
function parse(text) {
  const entries = [];
  let current = null;
  let inComment = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (inComment) { if (line.includes('-->')) inComment = false; continue; }
    if (line.trim().startsWith('<!--')) { if (!line.includes('-->')) inComment = true; continue; }
    const head = line.match(/^##\s+v?(\d+\.\d+\.\d+[^\s]*)\s*(?:[-–]\s*(.+))?$/);
    if (head) {
      current = { version: head[1], date: head[2] || '', lines: [] };
      entries.push(current);
    } else if (current && line.trim()) {
      // Une ligne qui continue un point "- …" (indentée) s'ajoute au point
      const last = current.lines.length - 1;
      if (/^\s+\S/.test(line) && last >= 0 && current.lines[last].startsWith('- ')) current.lines[last] += ` ${line.trim()}`;
      else current.lines.push(line.trim());
    }
  }
  return entries;
}

function changelogFile(resourcesDir) {
  const bundled = path.join(resourcesDir, 'CHANGELOG.md');
  if (fs.existsSync(bundled)) return bundled;
  return path.join(__dirname, '..', '..', 'CHANGELOG.md');   // développement : racine du projet
}

function readChangelog(resourcesDir) {
  try {
    return parse(fs.readFileSync(changelogFile(resourcesDir), 'utf8'));
  } catch (error) {
    return [];
  }
}

// Les versions plus récentes que "since" (au plus "upTo") ; sans "since" : seulement la dernière
function entriesSince(entries, since, upTo) {
  const kept = entries.filter((e) => !upTo || compareVersions(e.version, upTo) <= 0);
  if (!since) return kept.slice(0, 1);
  return kept.filter((e) => compareVersions(e.version, since) > 0);
}

// Dernière version publiée sur GitHub. Renvoie { version, url, notes } ou null (pas de réseau, dépôt
// privé, pas de release…). Rien n'est envoyé à part la demande elle-même.
async function latestRelease(fetchImpl = fetch) {
  try {
    const response = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ScrapDeck' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const release = await response.json();
    const version = String(release.tag_name || '').replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+/.test(version)) return null;
    // Le lien ouvert dans le navigateur reste sur les releases de ce dépôt
    const url = String(release.html_url || '').startsWith(`${RELEASES_URL}/`) ? release.html_url : RELEASES_URL;
    return { version, url, notes: String(release.body || '') };
  } catch (error) {
    return null;
  }
}

// Les notes d'une release (le texte Markdown de GitHub) → mêmes lignes que parse()
function releaseLines(notes) {
  return parse(`## 0.0.0\n${notes}`)[0].lines;
}

module.exports = { compareVersions, parse, readChangelog, entriesSince, latestRelease, releaseLines, RELEASES_URL };
