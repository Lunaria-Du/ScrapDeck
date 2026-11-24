// SPDX-License-Identifier: GPL-3.0-or-later
// Mirror creation : copie en miroir d'un blueprint (création enregistrée), le long d'un de ses axes.
//
// Comment le jeu range une pièce dans blueprint.json : « pos » (en cases de 0,25 m), « xaxis » et « zaxis »
// (axes locaux X et Z de la pièce dans la création : 1 = +X, 2 = +Y, 3 = +Z, négatif = sens inverse ; Y = Z × X)
// et sa taille (« bounds » pour un bloc ; pour une pièce, sa boîte dans les fichiers du jeu, *.shapeset).
// La case locale (i, j, k) occupe la case pos + i·X + j·Y + k·Z, décalée de -1 sur chaque axe de la création
// où la pièce s'étend vers le négatif. (Convention vérifiée sur les 58 blueprints de l'auteur : c'est celle qui
// donne le moins de pièces qui se chevauchent, de loin.)
// Roulements et pistons (« joints ») : PAS de décalage (posA = la case du roulement elle-même ; vérifié : les
// 1223 roulements des blueprints de l'auteur touchent ainsi leur pièce, contre 442 avec le décalage). Sans ça,
// le jeu refuse la copie : « Invalid joint positions ».
//
// Miroir le long de l'axe A : la boîte occupée par chaque pièce est retournée (case c → -c - 1 sur A). Une
// rotation ne peut pas faire un miroir : on retourne aussi UN axe local de la pièce (L' = -M·L, les deux
// autres L' = M·L), ce qui donne exactement le reflet si la pièce est symétrique par rapport à cet axe.
// Lequel : d'après ses faces collantes (« sticky » dans les fichiers du jeu, ex. « +X-Y » pour un coude de
// tuyau) : un axe est un plan de symétrie s'il colle des deux côtés ou d'aucun. On prend X si possible,
// sinon Y, sinon Z (coude : Z). Important : le jeu vérifie avec la vraie forme des pièces que chaque
// roulement touche sa pièce (sinon « Invalid joint positions ») ; avec toujours X, l'ouverture d'un coude
// partait du mauvais côté. Pièce sans axe qui convient (pièces « en coin », ex. « -X+Z+Y ») : on cherche parmi
// les 24 orientations celle qui donne exactement les faces collantes en miroir et la même place occupée.
// Si aucune ne convient, la pièce garde sa forme d'origine.
// Les roulements commandés (moteur, siège, contrôleur) sont inversés (« reverse »), pour que la copie bouge
// comme le reflet de l'original. Les blocs, couleurs, câblages et réglages ne changent pas.
const AXES = { 1: [1, 0, 0], 2: [0, 1, 0], 3: [0, 0, 1] };
const vec = (code) => AXES[Math.abs(code)].map((c) => (code < 0 ? -c : c));
const code = (v) => { const i = v.findIndex((c) => c !== 0); return (i + 1) * Math.sign(v[i]); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Cases occupées (coin minimum et maximum) d'une pièce placée à pos avec ces axes et cette taille
function box(pos, xaxis, zaxis, size, shifted = true) {
  const X = vec(xaxis); const Z = vec(zaxis); const Y = cross(Z, X);
  const locals = [X, Y, Z];
  const min = [pos.x, pos.y, pos.z];
  const max = [pos.x, pos.y, pos.z];
  for (let d = 0; d < 3; d += 1) {
    let sign = 0;
    for (let l = 0; l < 3; l += 1) {
      const step = locals[l][d] * (size[l] - 1);
      if (step < 0) min[d] += step; else max[d] += step;
      sign += locals[l][d];
    }
    if (shifted && sign < 0) { min[d] -= 1; max[d] -= 1; }
  }
  return { min, max };
}

// Position qui donne ce coin minimum pour ces axes et cette taille (l'inverse de box)
function posFor(min, xaxis, zaxis, size, shifted) {
  const zero = box({ x: 0, y: 0, z: 0 }, xaxis, zaxis, size, shifted);
  return { x: min[0] - zero.min[0], y: min[1] - zero.min[1], z: min[2] - zero.min[2] };
}

// Axe local à retourner (0 = X, 1 = Y, 2 = Z) d'après les faces collantes, ex. "+X-Y" -> 2 (Z)
function flipAxisFor(sticky) {
  if (!sticky) return 0;
  const has = (s) => String(sticky).toUpperCase().includes(s);
  for (const [i, a] of [[0, 'X'], [1, 'Y'], [2, 'Z']]) if (has(`+${a}`) === has(`-${a}`)) return i;
  return 0;
}

// Directions (dans la création) des faces collantes d'une pièce orientée ainsi, triées : "1,0,0 0,-1,0"
function stickyFaces(sticky, xaxis, zaxis) {
  const X = vec(xaxis); const Z = vec(zaxis); const L = { X, Y: cross(Z, X), Z };
  return (String(sticky).toUpperCase().match(/[+-][XYZ]/g) || [])
    .map((f) => L[f[1]].map((v) => (f[0] === '-' ? -v : v)).join(',')).sort().join(' ');
}
// Taille occupée le long de chaque axe de la création
const extents = (xaxis, zaxis, size) => { const b = box({ x: 0, y: 0, z: 0 }, xaxis, zaxis, size); return b.max.map((v, d) => v - b.min[d]).join(','); };
const ROTATIONS = [];
for (const x of [1, -1, 2, -2, 3, -3]) for (const z of [1, -1, 2, -2, 3, -3]) if (Math.abs(x) !== Math.abs(z)) ROTATIONS.push([x, z]);

// Une pièce retournée : nouvelle position et nouveaux axes (sticky : faces collantes, voir plus haut)
function flip(pos, xaxis, zaxis, size, axis, shifted = true, sticky = null) {
  const b = box(pos, xaxis, zaxis, size, shifted);
  const min = b.min.slice();
  min[axis] = -b.max[axis] - 1;
  const m = (v) => v.map((c, d) => (d === axis ? -c : c));
  const X = vec(xaxis); const Z = vec(zaxis); const Y = cross(Z, X);
  const local = flipAxisFor(sticky);
  const L = [X, Y, Z].map((v, i) => (i === local ? m(v).map((c) => -c) : m(v)));
  let newX = L[0];
  let newZ = L[2];
  if (sticky) {
    // Les faces collantes doivent être le reflet de celles d'origine, à la même place occupée
    const want = stickyFaces(sticky, xaxis, zaxis).split(' ').filter(Boolean)
      .map((f) => m(f.split(',').map(Number)).join(',')).sort().join(' ');
    const room = extents(xaxis, zaxis, size);
    const fits = ([x, z]) => stickyFaces(sticky, x, z) === want && extents(x, z, size) === room;
    if (!fits([code(newX), code(newZ)])) {
      const found = ROTATIONS.find(fits);
      if (found) { newX = vec(found[0]); newZ = vec(found[1]); }
    }
  }
  const nx = code(newX);
  const nz = code(newZ);
  return { pos: posFor(min, nx, nz, size, shifted), xaxis: nx, zaxis: nz };
}

// data : contenu de blueprint.json ; axis : 0 (X), 1 (Y) ou 2 (Z) ; sizeOf( uuid ) -> [x, y, z] ou null ;
// stickyOf( uuid ) -> faces collantes ("+X-Y"…) ou null.
// Renvoie { data (nouvelle création), unknown (pièces de taille inconnue, comptées 1 × 1 × 1) }
function mirrorBlueprint(data, axis, sizeOf, stickyOf = () => null) {
  const copy = JSON.parse(JSON.stringify(data));
  let unknown = 0;
  const sizeFor = (uuid) => {
    const s = sizeOf(String(uuid).toLowerCase());
    if (!s) { unknown += 1; return [1, 1, 1]; }
    return s;
  };
  const stickyFor = (uuid) => stickyOf(String(uuid).toLowerCase());
  for (const body of copy.bodies || []) {
    for (const child of body.childs || []) {
      if (!child.pos) continue;
      const size = child.bounds ? [child.bounds.x || 1, child.bounds.y || 1, child.bounds.z || 1] : sizeFor(child.shapeId);
      const f = flip(child.pos, child.xaxis || 1, child.zaxis || 3, size, axis, true, child.bounds ? null : stickyFor(child.shapeId));
      child.pos = f.pos;
      child.xaxis = f.xaxis;
      child.zaxis = f.zaxis;
      // Roulements commandés par ce siège / moteur / contrôleur : sens inversé
      const joints = child.controller && child.controller.joints;
      // (« reverse » est parfois écrit 0 / 1 au lieu de false / true : on garde la même forme)
      if (Array.isArray(joints)) {
        for (const j of joints) if (j && typeof j === 'object') j.reverse = typeof j.reverse === 'number' ? (j.reverse ? 0 : 1) : !j.reverse;
      }
    }
  }
  for (const joint of copy.joints || []) {
    const size = sizeFor(joint.shapeId);
    if (joint.posA) {
      const f = flip(joint.posA, joint.xaxisA || 1, joint.zaxisA || 3, size, axis, false, stickyFor(joint.shapeId));
      joint.posA = f.pos; joint.xaxisA = f.xaxis; joint.zaxisA = f.zaxis;
    }
    if (joint.posB && joint.childB !== undefined && joint.childB >= 0) {
      const f = flip(joint.posB, joint.xaxisB || 1, joint.zaxisB || 3, size, axis, false, stickyFor(joint.shapeId));
      joint.posB = f.pos; joint.xaxisB = f.xaxis; joint.zaxisB = f.zaxis;
    }
  }
  return { data: copy, unknown };
}

module.exports = { mirrorBlueprint, box, flip, flipAxisFor };
