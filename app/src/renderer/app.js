// SPDX-License-Identifier: GPL-3.0-or-later
// Interface de ScrapDeck (la page affichée dans la fenêtre).
const api = window.scrapdeck;
let state = { state: 'offline', version: null, demo: false };
// Mode invité : { kind: 'host' } ou { kind: 'guest', state, host, level } (réponse du jeu à "role").
// state : 'starting' / 'waiting' (le jeu se présente à l'hôte), 'ok' (l'hôte a répondu), 'nohost' (pas de ScrapDeck)
let role = { kind: 'host' };

const STATUS_TEXT = {
  offline: ['Game not found', 'Waiting for Scrap Mechanic…'],
  menu: ['Connected', 'Load a world to use the toolkit'],
  ready: ['Connected', 'Ready'],
};

// ---------------------------------------------------------------- Polices du jeu
// Lues dans le dossier du jeu au démarrage ; sans elles, l'interface garde ses polices de secours.
(async () => {
  try {
    const fonts = await api.gameFonts();
    for (const [key, data] of Object.entries(fonts || {})) {
      const [family, weight] = key.split(':');
      const face = new FontFace(family, data, { weight });
      await face.load();
      document.fonts.add(face);
    }
  } catch {
    // pas grave : polices de secours
  }
})();

// ---------------------------------------------------------------- Journal
// Une ligne affichée (time : texte de l'heure ; atEnd : ajoutée en bas, pour l'historique)
function showLogLine(time, what, text, kind, atEnd) {
  const line = document.createElement('li');
  for (const [cls, value] of [['time', time], ['what', what], [kind, text]]) {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = value;
    line.appendChild(span);
  }
  const list = document.getElementById('log');
  if (atEnd) list.appendChild(line);
  else list.prepend(line);
}

// Ajoute une ligne au journal : affichée tout de suite et gardée dans la base
function addLog(what, text, kind) {
  showLogLine(new Date().toLocaleTimeString('en-GB'), what, text, kind, false);
  api.saveLog({ action: what, details: text, kind });
}

// Au démarrage : les dernières lignes gardées dans la base
async function loadLogHistory() {
  for (const row of await api.recentLog()) {
    const kind = row.success === 1 ? 'ok' : row.success === 0 ? 'err' : 'info';
    // "2026-11-10 14:55:58" -> "10/11 14:55:58"
    const [date, time] = row.created_at.split(' ');
    const [, month, day] = date.split('-');
    showLogLine(`${day}/${month} ${time}`, row.action, row.details, kind, true);
  }
}

// ---------------------------------------------------------------- État de la connexion
function showStatus(next) {
  const changed = next.state !== state.state || next.demo !== state.demo;
  state = next;
  const [title, detail] = STATUS_TEXT[state.state];
  const box = document.getElementById('status');
  box.className = `status ${state.state}`;
  document.getElementById('status-title').textContent = state.demo && state.state !== 'offline' ? 'Demo mode' : title;
  document.getElementById('status-detail').textContent = state.demo && state.state === 'ready' ? 'Fake game' : detail;
  document.getElementById('demo-toggle').checked = state.demo;
  document.getElementById('info-address').textContent = state.demo ? 'Demo mode (no real game)' : state.address;
  document.getElementById('info-db').textContent = state.dbFile;
  document.getElementById('info-game').textContent = state.gameDir || 'Not found: click Choose… and select the Scrap Mechanic folder';
  showAiSettings(state.ai);
  document.getElementById('info-versions').textContent =
    `ScrapDeck ${state.appVersion} · connector ${state.version || 'not connected'}`;
  document.getElementById('toolkit-note').textContent =
    state.state === 'ready' ? '' : (state.state === 'menu' ? 'Load a world to use the toolkit.' : 'Waiting for the game.');
  // (.no-world : boutons qui n'ont pas besoin d'une partie chargée, ex. page Mods)
  for (const button of document.querySelectorAll('.run:not(#diagnose):not(.no-world)')) button.disabled = state.state !== 'ready';
  if (changed) restored.clear();
  if (changed && state.state === 'ready') refreshRole().then(restoreToggles).then(refreshToggles);
  else if (changed) { refreshRole(); refreshToggles(); }
  applyRole();
  if (changed) addLog('Connection', state.demo ? (state.state === 'offline' ? 'Demo mode: starting' : 'Demo mode: fake game connected') : `${title} (${detail})`, 'info');
}

// ---------------------------------------------------------------- Raccourcis clavier
let hotkeys = {};          // { ordre: { mods, vk, label } }
let capturing = null;      // { feature, button } pendant qu'on attend une touche
const keyButtons = new Map();   // ordre -> bouton

function showHotkeys(next) {
  hotkeys = next;
  for (const [order, button] of keyButtons) {
    const key = hotkeys[order];
    button.textContent = key ? key.label : 'Not set';
    button.classList.toggle('bound', Boolean(key));
    button.classList.remove('listening');
  }
}

function stopCapture() {
  capturing = null;
  showHotkeys(hotkeys);
}

function startCapture(feature, button) {
  stopCapture();
  capturing = { feature, button };
  button.textContent = 'Press a key…';
  button.classList.add('listening');
}

async function finishCapture(binding) {
  const { feature } = capturing;
  const previous = Object.entries(hotkeys).find(([order, key]) =>
    order !== feature.order && key.mods === binding.mods && key.vk === binding.vk);
  capturing = null;
  showHotkeys(await api.setHotkey(feature.order, binding));
  addLog('Hotkey', `${binding.label} → ${feature.name}`, 'info');
  if (previous) addLog('Hotkey', `${binding.label} was removed from ${featureName(previous[0])}`, 'info');
}

function featureName(order) {
  for (const group of window.FEATURES) {
    const found = group.items.find((item) => item.order === order);
    if (found) return found.name;
  }
  return order;
}

// Pendant la capture, la prochaine touche (ou bouton de souris) devient le raccourci
window.addEventListener('keydown', (event) => {
  if (!capturing) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Escape') { stopCapture(); return; }
  const binding = window.KEYS.fromKeyboard(event);
  if (binding === 'modifier') return;            // Ctrl/Shift/Alt seuls : on attend la suite
  if (!binding) { capturing.button.textContent = 'Key not supported'; return; }
  finishCapture(binding);
}, true);

window.addEventListener('mousedown', (event) => {
  if (!capturing) return;
  const binding = window.KEYS.fromMouse(event);
  if (binding) {
    event.preventDefault();
    event.stopPropagation();
    finishCapture(binding);
  } else if (event.target !== capturing.button) {
    stopCapture();                               // clic ailleurs : on annule
  }
}, true);

// ---------------------------------------------------------------- Fonctions du Toolkit
const toggles = new Map();      // ordre -> case à cocher (fonctions à interrupteur)

async function runFeature(feature, button, argument) {
  button.disabled = true;
  const answer = await api.order(argument ? `${feature.order} ${argument}` : feature.order);
  addLog(feature.name, answer.text, answer.ok ? 'ok' : 'err');
  button.disabled = state.state !== 'ready' || Boolean(guestBlock(feature));
  return answer;
}

// Une réponse d'interrupteur finit par " on" ou " off" : on met la case dans le bon état
function applyToggleText(order, text) {
  const box = toggles.get(order);
  const match = / (on|off)$/.exec(text);
  if (box && match) box.checked = match[1] === 'on';
}

// Demande au jeu l'état réel de tous les interrupteurs (réponse : "invulnerable=1 noaggro=0")
async function refreshToggles() {
  if (state.state !== 'ready') {
    for (const box of toggles.values()) box.checked = false;
    return;
  }
  const answer = await api.order('state');
  if (!answer.ok) return;
  for (const part of answer.text.split(' ')) {
    const [order, value] = part.split('=');
    if (toggles.has(order)) toggles.get(order).checked = value === '1';
  }
}

const featureCards = [];      // { feature, card, controls } : pour griser ce qu'un invité n'a pas le droit d'utiliser
// Les commandes d'une carte (choix, raccourci, bouton) dans une boîte : elle passe sous le texte si la carte est étroite
function controlsBox(...elements) {
  const box = document.createElement('div');
  box.className = 'controls';
  box.append(...elements);
  return box;
}

function buildFeatures() {
  const SCOPE_HELP = {
    all: 'Server side: applies to every player in the world',
    you: 'Only you (the host): your character, what you aim at, or your screen',
  };
  const root = document.getElementById('features');
  for (const group of window.FEATURES) {
    // Une colonne par catégorie (Cheats, Building…), comme le Toolkit d'origine
    const column = document.createElement('section');
    column.className = 'group';
    const title = document.createElement('h2');
    title.textContent = group.category;
    const grid = document.createElement('div');
    grid.className = 'grid';
    for (const feature of group.items) {
      const card = document.createElement('div');
      card.className = feature.order ? 'card' : 'card soon';
      const text = document.createElement('div');
      text.className = 'text';
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = feature.name;
      if (feature.scope) {
        // Portée : tous les joueurs (réglage de la partie, côté serveur) ou toi seulement
        const scope = document.createElement('span');
        scope.className = `badge-scope ${feature.scope}`;
        scope.textContent = feature.scope === 'all' ? 'All players' : 'You only';
        scope.title = SCOPE_HELP[feature.scope];
        name.appendChild(scope);
      }
      if (feature.wip) {
        // Travail en cours : la fonction marche en partie, le détail au survol
        const wip = document.createElement('span');
        wip.className = 'badge-wip';
        wip.textContent = 'WIP';
        wip.title = feature.wip;
        name.appendChild(wip);
      }
      if (feature.warning) {
        // Fonction qui marche mais avec un défaut connu : petit badge, le détail au survol
        const warn = document.createElement('span');
        warn.className = 'badge-warn';
        warn.textContent = 'Buggy';
        warn.title = feature.warning;
        name.appendChild(warn);
      }
      const hint = document.createElement('div');
      hint.className = 'hint';
      hint.textContent = feature.hint;
      text.append(name, hint);
      card.appendChild(text);
      if (feature.screen) {
        // Fonction qui se trouve sur un autre écran : le bouton y mène
        const open = document.createElement('button');
        open.className = 'ghost';
        open.textContent = 'Open';
        open.addEventListener('click', () => document.querySelector(`[data-screen="${feature.screen}"]`).click());
        card.className = 'card';
        featureCards.push({ feature, card, controls: [] });
        card.appendChild(open);
        grid.appendChild(card);
        continue;
      }
      if (feature.order) {
        let button;
        let select = null;
        if (feature.toggle) {
          // Interrupteur : on envoie l'état voulu, puis on affiche celui que le jeu confirme
          button = document.createElement('input');
          button.type = 'checkbox';
          button.className = 'switch run';
          button.addEventListener('change', async () => {
            const wanted = button.checked;
            // Interrupteur avec un choix (ex. Bulk paint : blocks / all, ou une couleur) : le choix part avec "on"
            const choice = select ? select.value.replace('#', '') : '';
            const argument = wanted && select ? `on ${choice}` : (wanted ? 'on' : 'off');
            const answer = await runFeature(feature, button, argument);
            if (answer.ok) {
              applyToggleText(feature.order, answer.text);
              if (feature.remember && !state.demo) {
                api.setSetting(`toggle_${feature.order}`, wanted ? 1 : 0);
                if (wanted && select) api.setSetting(`toggle_arg_${feature.order}`, choice);
              }
            } else {
              button.checked = !wanted;
            }
          });
          toggles.set(feature.order, button);
        } else {
          button = document.createElement('button');
          button.className = 'run';
          button.textContent = 'Run';
          button.addEventListener('click', () => runFeature(feature, button, select && select.value));
        }
        button.disabled = true;
        if (feature.options || feature.color) {
          if (feature.color) {
            // Choix d'une couleur : la dernière choisie est retenue
            select = document.createElement('input');
            select.type = 'color';
            select.className = 'color-pick';
            select.value = '#ff8800';
            api.getSetting(`toggle_arg_${feature.order}`).then((saved) => {
              if (saved && /^[0-9a-f]{6}$/i.test(saved)) select.value = `#${saved}`;
            });
          } else {
            select = document.createElement('select');
            for (const option of feature.options) select.add(new Option(option, option));
          }
          // Interrupteur déjà allumé : changer le choix l'applique tout de suite (plus besoin d'éteindre / rallumer)
          if (feature.toggle) {
            select.addEventListener('change', async () => {
              if (!button.checked || button.disabled) return;
              const choice = select.value.replace('#', '');
              const answer = await runFeature(feature, button, `on ${choice}`);
              if (answer.ok) {
                applyToggleText(feature.order, answer.text);
                if (feature.remember && !state.demo) api.setSetting(`toggle_arg_${feature.order}`, choice);
              }
            });
          }
          if (!feature.toggle) {
            // Bouton « Run » avec un choix (Unit spawner, Perks) : pas de raccourci, la touche ne porte pas le choix
            card.appendChild(controlsBox(select, button));
            featureCards.push({ feature, card, controls: [select, button] });
            grid.appendChild(card);
            continue;
          }
          // Interrupteur avec un choix : un raccourci est possible, il allume ou éteint avec le dernier choix
          // (le connecteur retient le dernier réglage : vitesse, couleur, matière…)
        }
        const keyButton = document.createElement('button');
        keyButton.className = 'key';
        keyButton.title = 'Click to set a hotkey, right-click to remove it';
        keyButton.addEventListener('click', () => startCapture(feature, keyButton));
        keyButton.addEventListener('contextmenu', async (event) => {
          event.preventDefault();
          if (!hotkeys[feature.order]) return;
          showHotkeys(await api.setHotkey(feature.order, null));
          addLog('Hotkey', `Removed from ${feature.name}`, 'info');
        });
        keyButtons.set(feature.order, keyButton);
        card.appendChild(select ? controlsBox(select, keyButton, button) : controlsBox(keyButton, button));
        featureCards.push({ feature, card, controls: select ? [select, button] : [button] });
      } else {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'Soon';
        card.appendChild(tag);
      }
      grid.appendChild(card);
    }
    column.append(title, grid);
    root.appendChild(column);
  }
}

// ---------------------------------------------------------------- Recherche dans le Toolkit
// Filtre les fonctions par nom ou description ; une catégorie sans résultat est cachée
const toolkitSearch = document.getElementById('toolkit-search');
function filterFeatures() {
  const query = toolkitSearch.value.trim().toLowerCase();
  const columns = new Map();
  for (const { feature, card } of featureCards) {
    const show = !query || `${feature.name} ${feature.hint || ''}`.toLowerCase().includes(query);
    card.hidden = !show;
    const column = card.parentElement && card.parentElement.parentElement;
    if (column) columns.set(column, (columns.get(column) || 0) + (show ? 1 : 0));
  }
  for (const [column, count] of columns) column.hidden = count === 0;
  document.getElementById('toolkit-empty').hidden = !query || [...columns.values()].some((n) => n > 0);
}
toolkitSearch.addEventListener('input', filterFeatures);
toolkitSearch.addEventListener('keydown', (event) => { if (event.key === 'Escape') { toolkitSearch.value = ''; filterFeatures(); } });

// ---------------------------------------------------------------- Onglets : ordre choisi (glisser-déposer)
// L'ordre est retenu (réglage tab_order) ; sans réglage, l'ordre de la page (Log en dernier)
const tabBar = document.querySelector('.tabs');
function applyTabOrder(order) {
  const names = String(order || '').split(',').filter(Boolean);
  if (!names.length) return;
  const buttons = new Map([...tabBar.querySelectorAll('.nav')].map((b) => [b.dataset.screen, b]));
  for (const name of names) if (buttons.has(name)) tabBar.appendChild(buttons.get(name));
}
api.getSetting('tab_order').then(applyTabOrder);
let draggedTab = null;
for (const button of tabBar.querySelectorAll('.nav')) {
  button.draggable = true;
  button.addEventListener('dragstart', (event) => { draggedTab = button; button.classList.add('dragging'); event.dataTransfer.effectAllowed = 'move'; });
  button.addEventListener('dragend', () => { draggedTab = null; for (const b of tabBar.querySelectorAll('.nav')) b.classList.remove('dragging', 'drop-before', 'drop-after'); });
  button.addEventListener('dragover', (event) => {
    if (!draggedTab || draggedTab === button) return;
    event.preventDefault();
    const before = event.offsetX < button.offsetWidth / 2;
    button.classList.toggle('drop-before', before);
    button.classList.toggle('drop-after', !before);
  });
  button.addEventListener('dragleave', () => button.classList.remove('drop-before', 'drop-after'));
  button.addEventListener('drop', (event) => {
    if (!draggedTab || draggedTab === button) return;
    event.preventDefault();
    const before = event.offsetX < button.offsetWidth / 2;
    tabBar.insertBefore(draggedTab, before ? button : button.nextSibling);
    api.setSetting('tab_order', [...tabBar.querySelectorAll('.nav')].map((b) => b.dataset.screen).join(','));
  });
}

// ---------------------------------------------------------------- Navigation et démarrage
for (const button of document.querySelectorAll('.nav')) {
  button.addEventListener('click', () => {
    document.querySelector('.nav.active').classList.remove('active');
    document.querySelector('.screen.active').classList.remove('active');
    button.classList.add('active');
    document.getElementById(`screen-${button.dataset.screen}`).classList.add('active');
  });
}
document.getElementById('log-clear').addEventListener('click', async () => {
  await api.clearLog();
  document.getElementById('log').replaceChildren();
});
document.getElementById('open-data').addEventListener('click', () => api.openDataFolder());
document.getElementById('demo-toggle').addEventListener('change', async (event) => {
  showStatus(await api.setDemo(event.target.checked));
});

document.getElementById('hotkeys-clear').addEventListener('click', async () => {
  showHotkeys(await api.clearHotkeys());
  addLog('Hotkey', 'All hotkeys removed', 'info');
});

buildFeatures();
api.getHotkeys().then(showHotkeys);
loadLogHistory();
// L'état des interrupteurs peut changer dans le jeu (ex. le personnage se relève) : on le relit souvent
setInterval(() => {
  if (state.state !== 'ready') return;
  refreshToggles();
  refreshRole().then(() => { if (role.kind === 'host') checkGuests(); });
}, 3000);
api.onGameEvent((data) => {
  if (data.order === 'guest') { guestEvent(data.text); return; }
  addLog(`${featureName(data.order)} (hotkey)`, data.text, data.ok ? 'ok' : 'err');
  if (data.ok) {
    applyToggleText(data.order, data.text);
    const feature = findFeature(data.order);
    const match = / (on|off)$/.exec(data.text);
    if (feature && feature.remember && match && !state.demo) api.setSetting(`toggle_${data.order}`, match[1] === 'on' ? 1 : 0);
  }
});

// ---------------------------------------------------------------- Écran Items
const itemName = document.getElementById('item-name');
const itemQuantity = document.getElementById('item-quantity');
const itemGive = document.getElementById('item-give');
const itemMessage = document.getElementById('item-message');
const itemList = document.getElementById('item-list');
let searchTimer = null;

// Pendant la frappe : les objets dont le nom contient le texte, dans la base de ScrapDeck (lue dans les
// fichiers du jeu, donc même sans le jeu). Base vide (dossier du jeu inconnu) : on demande au jeu s'il est là.
let pickedItem = null;   // l'objet choisi dans la liste (donné par son uuid, plus sûr que le nom)
async function findItems(raw) {
  const text = raw.replace(/\s+/g, '_');
  let found = await api.itemsSearch(raw);
  if (!found.length && state.state === 'ready') {
    const answer = await api.order(`items ${text}`);
    // Chaque objet arrive sous la forme nom:uuid (anciens connecteurs : nom seul)
    found = answer.ok && answer.text ? answer.text.split(' ').filter(Boolean).map((part) => {
      const [name, uuid] = part.split(':');
      return { name, uuid, title: prettyItem(name), hasIcon: true };
    }) : [];
  }
  return found;
}
async function searchItems() {
  const text = itemName.value.trim().replace(/\s+/g, '_');
  itemList.replaceChildren();
  pickedItem = null;
  if (text.length < 2) { itemMessage.textContent = 'Type at least 2 letters.'; return; }
  const found = await findItems(itemName.value.trim());
  if (text !== itemName.value.trim().replace(/\s+/g, '_')) return;   // la saisie a changé entre-temps
  pickedItem = found.find((item) => item.name === text) || null;
  itemMessage.textContent = found.length ? `${found.length}${found.length >= 60 ? '+' : ''} matching items (click one):`
    : (state.state === 'ready' || itemCount.textContent ? 'No item matches.' : 'No item list yet: set the game folder in Settings, or load a world.');
  const chips = {};
  for (const item of found) {
    const chip = document.createElement('button');
    chip.className = 'chip item-chip';
    chip.title = item.key ? `${item.name} (${item.key})` : item.name;
    const label = document.createElement('span');
    label.textContent = item.title || prettyItem(item.name);
    chip.appendChild(label);
    chip.addEventListener('click', () => { itemName.value = item.name; searchItems(); itemName.focus(); });
    itemList.appendChild(chip);
    if (item.uuid && item.hasIcon !== false) chips[item.uuid] = chip;
  }
  // Les images arrivent ensuite (découpées dans les planches d'icônes du jeu)
  const uuids = Object.keys(chips);
  if (!uuids.length) return;
  const icons = await api.itemIcons(uuids);
  for (const [uuid, data] of Object.entries(icons || {})) {
    if (!chips[uuid] || !chips[uuid].isConnected) continue;
    const image = document.createElement('img');
    image.src = data;
    image.alt = '';
    chips[uuid].prepend(image);
  }
}
const itemCount = document.getElementById('item-count');
api.itemsInfo().then((info) => { itemCount.textContent = info && info.count ? `${info.count} items known from the game files.` : ''; });

async function giveItem() {
  const text = itemName.value.trim().replace(/\s+/g, '_');
  if (!text) return;
  const quantity = Math.max(1, Math.min(100000, parseInt(itemQuantity.value, 10) || 1));
  itemGive.disabled = true;
  // L'objet choisi est donné par son uuid (le nom peut différer d'une langue ou d'une version du jeu à l'autre)
  const target = pickedItem && pickedItem.name === text && pickedItem.uuid ? pickedItem.uuid : text;
  const answer = await api.order(`give ${target} ${quantity}`);
  addLog('Give', answer.text, answer.ok ? 'ok' : 'err');
  itemMessage.textContent = answer.text;
  itemGive.disabled = state.state !== 'ready';
}

itemName.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchItems, 250);
});
itemName.addEventListener('keydown', (event) => { if (event.key === 'Enter') giveItem(); });
itemGive.addEventListener('click', giveItem);
api.onStatus(showStatus);
api.getState().then(showStatus);

// ---------------------------------------------------------------- Icônes du jeu
// Icônes des balises (lues dans le dossier du jeu) : carré blanc avec le dessin en creux. On les
// affiche en « masque » sur un fond coloré, comme la boussole du jeu colore les balises.
let gameIcons = {};
// Numéros d'icône et de couleur des balises, dans l'ordre du jeu (boussole, BEACON_COLORS)
const BEACON_ICONS = ['arrowdown', 'arrowup', 'exclamation', 'question', 'car', 'house', 'boat', 'scrapbot',
  'tree', 'saw', 'boatwater', 'campfire', 'wrench', 'flower', 'farmer', 'cow', 'berring', 'shape', 'burger',
  'cogwheel', 'logo', 'heart', 'waterdrop', 'x'];
const BEACON_COLORS = ['#4f6cff', '#af7dff', '#00ffff', '#90ff78', '#ffd046', '#ffffc0', '#ff6619', '#ff3737'];
// Icônes proposées pour les positions enregistrées
const POSITION_ICONS = [...BEACON_ICONS, 'ship', 'mechanicstation'];
const DEFAULT_POSITION_ICON = 'x';

function iconElement(name, color) {
  const icon = document.createElement('span');
  icon.className = 'place-icon';
  const data = gameIcons[name];
  if (data) {
    icon.style.webkitMaskImage = `url("${data}")`;
    if (color) icon.style.backgroundColor = color;
  } else {
    icon.classList.add('missing');   // jeu introuvable : simple pastille
  }
  return icon;
}

// ---------------------------------------------------------------- Écran Positions
const positionName = document.getElementById('position-name');
const positionSave = document.getElementById('position-save');
const positionMessage = document.getElementById('position-message');
const positionList = document.getElementById('position-list');

function formatCoords(p) {
  return `${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}`;
}

function showPositions(rows) {
  positionList.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No saved position yet. Load a world, stand somewhere and click "Save current position".';
    positionList.appendChild(empty);
    return;
  }
  for (const p of rows) {
    const row = document.createElement('div');
    row.className = 'card';

    // Icône : un clic ouvre le choix des icônes
    const iconButton = document.createElement('button');
    iconButton.className = 'icon-button';
    iconButton.title = 'Change the icon';
    iconButton.appendChild(iconElement(p.icon || DEFAULT_POSITION_ICON));
    iconButton.addEventListener('click', (event) => {
      event.stopPropagation();
      openIconPicker(iconButton, p);
    });

    // Le nom se modifie directement : on valide avec Entrée ou en cliquant ailleurs
    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'inline-name';
    name.value = p.name;
    name.maxLength = 60;
    name.title = 'Click to rename';
    const commit = async () => {
      if (name.value.trim() && name.value.trim() !== p.name) {
        addLog('Positions', `Renamed "${p.name}" to "${name.value.trim()}"`, 'info');
        showPositions(await api.renamePosition(p.id, name.value));
      } else {
        name.value = p.name;
      }
    };
    name.addEventListener('keydown', (event) => { if (event.key === 'Enter') name.blur(); });
    name.addEventListener('blur', commit);

    const info = document.createElement('div');
    info.className = 'hint';
    info.textContent = `${formatCoords(p)} · world ${p.world_id} · ${p.created_at.slice(0, 16)}`;
    const text = document.createElement('div');
    text.className = 'text';
    text.append(name, info);

    const go = document.createElement('button');
    go.className = 'run';
    go.textContent = 'Teleport';
    go.disabled = state.state !== 'ready';
    go.addEventListener('click', async () => {
      go.disabled = true;
      const answer = await api.teleport(p.id);
      addLog(`Teleport: ${p.name}`, answer.text, answer.ok ? 'ok' : 'err');
      positionMessage.textContent = answer.text;
      go.disabled = state.state !== 'ready';
    });

    const remove = document.createElement('button');
    remove.className = 'ghost';
    remove.textContent = 'Delete';
    remove.addEventListener('click', async () => {
      // Deux clics pour supprimer, pour éviter les erreurs
      if (remove.dataset.confirm !== '1') {
        remove.dataset.confirm = '1';
        remove.textContent = 'Sure?';
        setTimeout(() => { remove.dataset.confirm = ''; remove.textContent = 'Delete'; }, 3000);
        return;
      }
      addLog('Positions', `Deleted "${p.name}"`, 'info');
      showPositions(await api.deletePosition(p.id));
    });

    row.append(iconButton, text, go, remove);
    positionList.appendChild(row);
  }
}

// Petite fenêtre avec toutes les icônes, sous le bouton cliqué
let iconPicker = null;
function closeIconPicker() {
  if (iconPicker) iconPicker.remove();
  iconPicker = null;
}
function openIconPicker(anchor, position) {
  closeIconPicker();
  iconPicker = document.createElement('div');
  iconPicker.className = 'icon-picker';
  for (const name of POSITION_ICONS) {
    if (!gameIcons[name]) continue;
    const choice = document.createElement('button');
    choice.className = 'icon-button';
    if (name === (position.icon || DEFAULT_POSITION_ICON)) choice.classList.add('selected');
    choice.title = name;
    choice.appendChild(iconElement(name));
    choice.addEventListener('click', async () => {
      closeIconPicker();
      showPositions(await api.setPositionIcon(position.id, name));
    });
    iconPicker.appendChild(choice);
  }
  if (!iconPicker.children.length) {
    iconPicker.textContent = 'Game icons not found (game folder?)';
  }
  document.body.appendChild(iconPicker);
  const box = anchor.getBoundingClientRect();
  iconPicker.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - iconPicker.offsetWidth - 8))}px`;
  iconPicker.style.top = `${box.bottom + 6}px`;
}
document.addEventListener('click', (event) => {
  if (iconPicker && !iconPicker.contains(event.target)) closeIconPicker();
});

async function savePosition() {
  positionSave.disabled = true;
  const answer = await api.addPosition(positionName.value);
  addLog('Positions', answer.text, answer.ok ? 'ok' : 'err');
  positionMessage.textContent = answer.text;
  if (answer.ok) positionName.value = '';
  showPositions(await api.listPositions());
  positionSave.disabled = state.state !== 'ready';
}

positionSave.addEventListener('click', savePosition);
positionName.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !positionSave.disabled) savePosition(); });
api.gameIcons().then((icons) => {
  gameIcons = icons || {};
  api.listPositions().then(showPositions);
});

// ---------------------------------------------------------------- IA (module détachable)
let aiBusy = false;

function showAiSettings(settings) {
  if (!settings) return;
  // Sans module IA, ou IA coupée : on cache tout ce qui la concerne (sauf l'interrupteur)
  for (const el of document.querySelectorAll('.ai-only')) el.hidden = !settings.available;
  document.getElementById('diagnosis').hidden = !settings.available || !settings.enabled;
  document.getElementById('ai-enabled').checked = settings.enabled;
  document.getElementById('ai-auto').checked = settings.auto;
  document.getElementById('ai-auto').disabled = !settings.enabled;
  document.getElementById('ai-key-state').textContent = settings.hasKey
    ? 'A key is saved.'
    : 'No key yet. Create one for free at aistudio.google.com (Get API key).';
  const model = document.getElementById('ai-model');
  if (document.activeElement !== model) model.value = settings.model;
}

function showDiagnosis(d) {
  const meta = document.getElementById('diagnosis-meta');
  const body = document.getElementById('diagnosis-body');
  body.replaceChildren();
  if (!d) return;
  if (d.ok === false) {
    meta.textContent = d.text;
    meta.className = 'err';
    return;
  }
  meta.className = '';
  const when = d.created_at ? d.created_at.slice(0, 16) : '';
  const automatic = d.trigger && d.trigger.startsWith('Automatic') ? 'automatic · ' : '';
  meta.textContent = `${when} · ${automatic}${d.model}`;
  const summary = document.createElement('p');
  summary.className = `diag-summary ${d.status === 'no_problem' ? 'ok' : d.status === 'problem' ? 'err' : ''}`;
  summary.textContent = d.summary;
  const cause = document.createElement('p');
  cause.className = 'diag-cause';
  cause.textContent = d.cause;
  body.append(summary, cause);
  if (d.actions && d.actions.length) {
    const list = document.createElement('ol');
    for (const action of d.actions) {
      const item = document.createElement('li');
      item.textContent = action;
      list.appendChild(item);
    }
    body.appendChild(list);
  }
}

function setAiBusy(busy) {
  aiBusy = busy;
  const button = document.getElementById('diagnose');
  button.disabled = busy;
  button.textContent = busy ? 'Thinking…' : 'Diagnose now';
}

async function updateAi(changes) {
  showAiSettings(await api.aiSettings(changes));
}

document.getElementById('diagnose').addEventListener('click', async () => {
  if (aiBusy) return;
  const result = await api.aiDiagnose();
  if (!result.ok) showDiagnosis(result);
});
document.getElementById('ai-enabled').addEventListener('change', (e) => updateAi({ enabled: e.target.checked }));
document.getElementById('ai-auto').addEventListener('change', (e) => updateAi({ auto: e.target.checked }));
// Message flottant en bas de la fenêtre, visible quel que soit l'écran
let toastTimer = null;
function toast(text, kind) {
  const box = document.getElementById('toast');
  box.textContent = text;
  box.className = kind || '';
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 8000);
}
document.getElementById('toast').addEventListener('click', (e) => { e.currentTarget.hidden = true; });

// Teste la clé enregistrée et affiche le résultat sous le champ
async function testKey() {
  const out = document.getElementById('ai-key-test-result');
  out.className = '';
  out.textContent = 'Testing the key…';
  const result = await api.aiTest();
  out.className = result.ok ? 'ok' : 'err';
  out.textContent = result.text;
  showLogLine(new Date().toLocaleTimeString('en-GB'), 'AI key test', result.text, result.ok ? 'ok' : 'err', false);
}

document.getElementById('ai-key-save').addEventListener('click', async () => {
  const input = document.getElementById('ai-key');
  if (!input.value.trim()) return;
  await updateAi({ key: input.value });
  input.value = '';
  addLog('AI', 'API key saved', 'info');
  testKey();   // on vérifie tout de suite que la clé marche
});
document.getElementById('ai-key-test').addEventListener('click', testKey);
document.getElementById('ai-key-clear').addEventListener('click', async () => {
  await updateAi({ key: '' });
  addLog('AI', 'API key removed', 'info');
});
document.getElementById('ai-model-save').addEventListener('click', () => updateAi({ model: document.getElementById('ai-model').value }));
document.getElementById('choose-game').addEventListener('click', async () => {
  const result = await api.chooseGameDir();
  if (result.text) addLog('Game folder', result.text, result.ok ? 'ok' : 'err');
  showStatus(await api.getState());
});

api.onAiBusy((busy) => {
  setAiBusy(busy);
  if (busy) toast('AI diagnosis running…');
});
api.onAiResult((d) => {
  showDiagnosis(d);
  // Le résultat est aussi écrit dans le journal par le programme principal : on l'affiche
  if (d && d.ok !== false) showLogLine(new Date().toLocaleTimeString('en-GB'), 'AI diagnosis', d.summary, d.status === 'no_problem' ? 'ok' : 'info', false);
  else if (d) showLogLine(new Date().toLocaleTimeString('en-GB'), 'AI diagnosis', d.text, 'err', false);
  // Petit point sur "Log" si on n'y est pas, et un message visible partout
  const nav = document.querySelector('[data-screen="log"]');
  if (!nav.classList.contains('active')) nav.classList.add('badge');
  if (d && d.ok === false) toast(`AI diagnosis failed: ${d.text}`, 'err');
  else if (d) toast(`AI diagnosis: ${d.summary} (see Log)`, d.status === 'no_problem' ? 'ok' : '');
});
document.querySelector('[data-screen="log"]').addEventListener('click', (e) => e.currentTarget.classList.remove('badge'));
api.aiLatest().then(showDiagnosis);

// ---------------------------------------------------------------- Interrupteurs remis à leur état
function findFeature(order) {
  for (const group of window.FEATURES) {
    const found = group.items.find((item) => item.order === order);
    if (found) return found;
  }
  return null;
}

// Quand une partie se charge : on rallume les interrupteurs "remember" qu'on avait laissés allumés
// Chez un invité : seulement ce que l'hôte permet ; le reste sera remis quand il l'aura permis (refreshRole).
const restored = new Set();    // ordres déjà remis depuis le chargement de la partie
async function restoreToggles() {
  if (state.demo) return;
  for (const group of window.FEATURES) {
    for (const feature of group.items) {
      if (!feature.remember || restored.has(feature.order) || guestBlock(feature)) continue;
      restored.add(feature.order);
      if ((await api.getSetting(`toggle_${feature.order}`)) !== '1') continue;
      // Interrupteur avec un choix retenu (couleur...) : on le renvoie aussi
      const saved = await api.getSetting(`toggle_arg_${feature.order}`);
      const answer = await api.order(saved ? `${feature.order} on ${saved}` : `${feature.order} on`);
      addLog(`${feature.name} (restored)`, answer.text, answer.ok ? 'ok' : 'err');
    }
  }
}

// ---------------------------------------------------------------- Copies de sauvegarde
function formatSize(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function showBackups() {
  const list = document.getElementById('backup-list');
  list.replaceChildren();
  const rows = await api.listBackups();
  if (!rows.length) {
    const empty = document.createElement('li');
    empty.textContent = 'No copy yet.';
    list.appendChild(empty);
  }
  for (const b of rows) {
    const item = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = `${b.created_at.slice(0, 16)} · ${b.save_name} · ${formatSize(b.size)}${b.automatic ? '' : ' · manual'}`;
    const restore = document.createElement('button');
    restore.className = 'ghost';
    restore.textContent = 'Restore';
    restore.title = 'Put this copy back in place of the world (close the game first)';
    restore.addEventListener('click', async () => {
      if (!window.confirm(`Replace the world "${b.save_name}" with the copy of ${b.created_at.slice(0, 16)}?\n\nThe game must be closed. The current state is kept as another copy first.`)) return;
      restore.disabled = true;
      const result = await api.restoreBackup(b.id);
      restore.disabled = false;
      toast(result.text, result.ok ? 'ok' : 'err');
      showLogLine(new Date().toLocaleTimeString('en-GB'), 'Restore', result.text, result.ok ? 'ok' : 'err', false);
      if (result.ok) showBackups();
    });
    const remove = document.createElement('button');
    remove.className = 'ghost';
    remove.textContent = 'Delete';
    remove.title = 'Delete this copy from the disk';
    remove.addEventListener('click', async () => {
      if (!window.confirm(`Delete the copy of "${b.save_name}" from ${b.created_at.slice(0, 16)}?\n\nIt cannot be undone.`)) return;
      remove.disabled = true;
      const result = await api.deleteBackup(b.id);
      remove.disabled = false;
      toast(result.text, result.ok ? 'ok' : 'err');
      showLogLine(new Date().toLocaleTimeString('en-GB'), 'Delete backup', result.text, result.ok ? 'ok' : 'err', false);
      if (result.ok) showBackups();
    });
    item.append(text, restore, remove);
    list.appendChild(item);
  }
}

(async () => {
  document.getElementById('backup-auto').checked = (await api.getSetting('backup_auto')) !== '0';
  document.getElementById('backup-keep').value = (await api.getSetting('backup_keep')) || '5';
  showBackups();
})();
document.getElementById('backup-auto').addEventListener('change', (e) => api.setSetting('backup_auto', e.target.checked ? 1 : 0));
document.getElementById('backup-keep').addEventListener('change', (e) => {
  const value = Math.max(1, Math.min(50, parseInt(e.target.value, 10) || 5));
  e.target.value = value;
  api.setSetting('backup_keep', value);
});
document.getElementById('backup-now').addEventListener('click', async () => {
  const result = await api.backupNow();
  if (!result.ok) toast(result.text, 'err');
});
document.getElementById('backup-open').addEventListener('click', () => api.openBackupsFolder());
api.onBackupDone((result) => {
  showLogLine(new Date().toLocaleTimeString('en-GB'), 'Backup', result.text, result.ok ? 'ok' : 'err', false);
  toast(result.text, result.ok ? 'ok' : 'err');
  showBackups();
});

// ---------------------------------------------------------------- Installation du connecteur dans le jeu
const LOADER_TEXT = {
  'sm-mod-loader': 'Mod loader: SM Mod Loader (installed)',
  'sm-dll-injector': 'Mod loader: SM-DLL-Injector (installed)',
  missing: 'Mod loader: not installed (ScrapDeck will install SM-DLL-Injector by QuestionableM, GPL 3.0)',
  broken: 'Mod loader: broken (the original vcruntime140_1.dll is missing)',
  unknown: 'Mod loader: unknown vcruntime140_1.dll (left as is)',
};
const CONNECTOR_TEXT = { ok: 'Connector: up to date', outdated: 'Connector: outdated', missing: 'Connector: not installed' };

function showInstall(st, message) {
  if (!st) return;
  document.getElementById('install-loader').textContent = LOADER_TEXT[st.loader] || st.loader;
  document.getElementById('install-connector').textContent = CONNECTOR_TEXT[st.connector]
    + (st.changes.length ? ` (${st.changes.join(', ')})` : '');
  const out = document.getElementById('install-message');
  const notes = [...st.problems];
  if (st.running) notes.push('The game is running: close it to install or remove.');
  out.textContent = message || notes.join(' ');
  out.className = message ? '' : (notes.length ? 'err' : '');
}

function showInstallBanner(st) {
  const needsLoader = st.loader === 'missing';
  const title = st.connector === 'outdated' ? 'The ScrapDeck connector in the game is outdated'
    : st.connector === 'missing' ? 'The ScrapDeck connector is not installed in the game'
    : 'No mod loader is installed in the game';
  let text = needsLoader ? 'ScrapDeck will also install a mod loader (SM-DLL-Injector by QuestionableM). ' : '';
  if (st.loader === 'broken') text = st.problems[st.problems.length - 1];
  else if (st.running) text += 'Close Scrap Mechanic first, then click Install.';
  else text += 'It is needed for every feature. It only takes a second.';
  document.getElementById('install-banner-title').textContent = title;
  document.getElementById('install-banner-text').textContent = text;
  document.getElementById('install-banner-go').textContent = st.connector === 'outdated' ? 'Update' : 'Install';
  document.getElementById('install-banner-go').hidden = st.loader === 'broken';
  document.getElementById('install-banner-news').hidden = st.connector !== 'outdated';
  document.getElementById('install-banner').hidden = false;
}

// Fenêtre d'installation : insiste fortement, mais "Later" reste toujours possible.
// Après "Later", la bannière en haut reste affichée comme rappel.
function showInstallModal(st, error) {
  const outdated = st.connector === 'outdated';
  const broken = st.loader === 'broken';
  const title = broken ? 'The mod loader in the game is broken'
    : outdated ? 'Update needed: the game is using an old ScrapDeck connector'
    : 'Install needed: ScrapDeck is not set up in the game yet';
  const text = broken ? st.problems[st.problems.length - 1]
    : outdated ? 'This version of ScrapDeck comes with a newer connector than the one in your game. We strongly recommend updating before you play.'
    : 'ScrapDeck talks to the game through a small connector. Without it, nothing in ScrapDeck can work.';
  const risks = broken ? []
    : outdated ? ['New features will not show up in the game', 'Some buttons may fail or act strangely', 'Fixes from this version will not apply']
    : ['No feature, hotkey or chat command will work', 'ScrapDeck will stay "offline"'];
  let hint = st.loader === 'missing' ? 'A mod loader (SM-DLL-Injector by QuestionableM) will be installed too. ' : '';
  hint += st.running ? 'Close Scrap Mechanic first, then click the button.' : 'It only takes a second. Your saves are not touched.';
  if (error) hint = error;

  document.getElementById('install-modal-title').textContent = title;
  document.getElementById('install-modal-text').textContent = text;
  const list = document.getElementById('install-modal-risks');
  list.replaceChildren(...risks.map((r) => Object.assign(document.createElement('li'), { textContent: r })));
  list.hidden = risks.length === 0;
  const hintEl = document.getElementById('install-modal-hint');
  hintEl.textContent = hint;
  hintEl.classList.toggle('err', Boolean(error) || st.running);
  const go = document.getElementById('install-modal-go');
  go.textContent = outdated ? 'Update now' : 'Install now';
  go.hidden = broken;
  document.getElementById('install-modal-later').textContent = broken ? 'Close' : 'Later';
  document.getElementById('install-modal-news').hidden = !outdated || broken;
  document.getElementById('install-banner').hidden = true;
  document.getElementById('install-modal').hidden = false;
  (broken ? document.getElementById('install-modal-later') : go).focus();
}

function laterInstall() {
  document.getElementById('install-modal').hidden = true;
  document.getElementById('install-banner').hidden = false;   // rappel discret en haut
}

async function runInstall() {
  const result = await api.installRun();
  showLogLine(new Date().toLocaleTimeString('en-GB'), 'Install', result.text, result.ok ? 'ok' : 'err', false);
  toast(result.text, result.ok ? 'ok' : 'err');
  showInstall(result.state, result.text);
  if (result.ok) {
    document.getElementById('install-banner').hidden = true;
    document.getElementById('install-modal').hidden = true;
  } else {
    showInstallBanner(result.state);
    showInstallModal(result.state, result.text);
  }
}

document.getElementById('install-banner-go').addEventListener('click', runInstall);
document.getElementById('install-banner-later').addEventListener('click', () => { document.getElementById('install-banner').hidden = true; });
document.getElementById('install-modal-go').addEventListener('click', runInstall);
document.getElementById('install-modal-later').addEventListener('click', laterInstall);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!document.getElementById('changelog-modal').hidden) document.getElementById('changelog-modal').hidden = true;
  else if (!document.getElementById('update-modal').hidden) closeGameUpdate();
  else if (!document.getElementById('install-modal').hidden) laterInstall();
});
document.getElementById('install-go').addEventListener('click', runInstall);

// ---------------------------------------------------------------- Journal des changements, nouvelles versions
// Le Markdown du journal, en texte seulement (rien n'est lu comme du HTML) : titres, points, paragraphes
const plainText = (line) => line.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

function renderChangelog(container, sections) {
  container.replaceChildren();
  for (const section of sections) {
    if (section.title) {
      const title = document.createElement('h3');
      title.textContent = section.title;
      if (section.date) title.appendChild(Object.assign(document.createElement('small'), { textContent: section.date }));
      container.appendChild(title);
    }
    let list = null;
    for (const line of section.lines) {
      const bullet = line.match(/^[-*]\s+(.*)$/);
      if (bullet) {
        if (!list) container.appendChild(list = document.createElement('ul'));
        list.appendChild(Object.assign(document.createElement('li'), { textContent: plainText(bullet[1]) }));
        continue;
      }
      list = null;
      const heading = line.match(/^#{1,4}\s+(.*)$/);
      container.appendChild(Object.assign(document.createElement(heading ? 'h4' : 'p'), { textContent: plainText(heading ? heading[1] : line) }));
    }
  }
}

let changelogGo = null;
function showChangelog({ title, text, sections, goLabel, onGo }) {
  document.getElementById('changelog-modal-title').textContent = title;
  document.getElementById('changelog-modal-text').textContent = text || '';
  const body = document.getElementById('changelog-modal-body');
  renderChangelog(body, sections);
  if (!body.childElementCount) body.appendChild(Object.assign(document.createElement('p'), { textContent: 'No notes for this version.' }));
  body.scrollTop = 0;
  const go = document.getElementById('changelog-modal-go');
  go.textContent = goLabel || '';
  go.hidden = !goLabel;
  changelogGo = onGo || null;
  document.getElementById('changelog-modal').hidden = false;
  document.getElementById('changelog-modal-close').focus();
}
const versionSections = (entries) => entries.map((e) => ({ title: `ScrapDeck ${e.version}`, date: e.date, lines: e.lines }));

// Ce qui a changé depuis la version du connecteur qui est dans le jeu
async function showConnectorNews() {
  const log = await api.changelog('connector');
  showChangelog({
    title: "What's new",
    text: log.since ? `Changes since ScrapDeck ${log.since}, the version your game's connector came with.`
      : `Changes in ScrapDeck ${log.appVersion}.`,
    sections: versionSections(log.entries),
  });
}
document.getElementById('install-banner-news').addEventListener('click', showConnectorNews);
document.getElementById('install-modal-news').addEventListener('click', showConnectorNews);
document.getElementById('changelog-all').addEventListener('click', async () => {
  const log = await api.changelog('all');
  showChangelog({ title: "What's new", text: `Every version up to ScrapDeck ${log.appVersion}, newest first.`, sections: versionSections(log.entries) });
});
document.getElementById('changelog-modal-close').addEventListener('click', () => { document.getElementById('changelog-modal').hidden = true; });
document.getElementById('changelog-modal-go').addEventListener('click', () => {
  document.getElementById('changelog-modal').hidden = true;
  if (changelogGo) changelogGo();
});

// Une version plus récente sur GitHub (une seule demande par lancement, si le réglage est allumé)
async function checkAppUpdate() {
  const release = await api.checkAppUpdate();
  if (!release) return;
  document.getElementById('app-update-title').textContent = `ScrapDeck ${release.version} is available`;
  document.getElementById('app-update-text').textContent = `You have ${release.current}. Download it from GitHub, then replace your copy of ScrapDeck.`;
  document.getElementById('app-update-banner').hidden = false;
  document.getElementById('app-update-news').onclick = () => showChangelog({
    title: `ScrapDeck ${release.version}`, text: `You have ${release.current}.`, sections: [{ lines: release.lines }],
    goLabel: 'Download', onGo: () => api.openRelease(release.url),
  });
  document.getElementById('app-update-download').onclick = () => api.openRelease(release.url);
}
document.getElementById('app-update-later').addEventListener('click', () => { document.getElementById('app-update-banner').hidden = true; });
(async () => {
  const toggle = document.getElementById('update-check');
  toggle.checked = (await api.getSetting('update_check')) !== '0';
  toggle.addEventListener('change', () => {
    api.setSetting('update_check', toggle.checked ? 1 : 0);
    if (toggle.checked) checkAppUpdate();
    else document.getElementById('app-update-banner').hidden = true;
  });
  checkAppUpdate();
})();
document.getElementById('install-check').addEventListener('click', async () => showInstall(await api.installCheck()));
document.getElementById('install-remove').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  if (button.dataset.confirm !== '1') {
    button.dataset.confirm = '1';
    button.textContent = 'Sure?';
    setTimeout(() => { button.dataset.confirm = ''; button.textContent = 'Remove'; }, 3000);
    return;
  }
  const result = await api.installRemove();
  showLogLine(new Date().toLocaleTimeString('en-GB'), 'Uninstall', result.text, result.ok ? 'ok' : 'err', false);
  toast(result.text, result.ok ? 'ok' : 'err');
  showInstall(result.state, result.text);
});
api.onInstallNeeded((st) => { showInstall(st); showInstallBanner(st); showInstallModal(st); });

// ---------------------------------------------------------------- Mise à jour Steam du jeu
function showGameUpdate(update) {
  const when = update.updatedAt ? ` on ${new Date(update.updatedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : '';
  const builds = update.from.startsWith('exe-') ? '' : ` (build ${update.from} → ${update.to})`;
  document.getElementById('update-modal-text').textContent =
    `Steam installed a new version of the game${builds}${when}. Updates put the original game files back:`;
  document.getElementById('update-modal').hidden = false;
  document.getElementById('update-modal-check').focus();
  api.modsList().then((state) => {
    modsState = state;
    document.getElementById('update-modal-mods').hidden = !state.mods.some((m) => m.status !== 'off');
  });
}

async function closeGameUpdate() {
  document.getElementById('update-modal').hidden = true;
  await api.gameUpdateAck();
}

api.onGameUpdated((update) => {
  addLog('Game update', 'Scrap Mechanic was updated by Steam', 'info');
  showGameUpdate(update);
});
document.getElementById('update-modal-ok').addEventListener('click', closeGameUpdate);
document.getElementById('update-modal-check').addEventListener('click', async () => {
  await closeGameUpdate();
  const st = await api.installCheck();
  showInstall(st);
  if (st.connector !== 'ok' || st.loader === 'missing' || st.loader === 'broken') {
    showInstallBanner(st);
    showInstallModal(st);
  } else {
    toast('The connector is still installed and up to date', 'ok');
  }
});
api.installCheck().then((st) => showInstall(st));

// ---------------------------------------------------------------- Lieux connus (Waypoint teleport)
// Réponse du jeu : "<world_id>;<catégorie>|<nom>|x|y|z|distance;..."
async function refreshPlaces() {
  const list = document.getElementById('places-list');
  const message = document.getElementById('places-message');
  list.replaceChildren();
  if (state.state !== 'ready') { message.textContent = 'Load a world first.'; return; }
  message.textContent = 'Reading the map…';
  const answer = await api.order('waypoints');
  if (!answer.ok) { message.textContent = answer.text; return; }
  const [worldId, ...entries] = answer.text.split(';').filter(Boolean);
  message.textContent = entries.length ? `${entries.length} places, nearest first. You are invulnerable during the teleport, then put on open ground near the place.` : 'No known place found.';
  let category = null;
  for (const entry of entries) {
    const [cat, name, x, y, z, distance, beaconIcon, beaconColor] = entry.split('|');
    if (cat !== category) {
      category = cat;
      const title = document.createElement('div');
      title.className = 'hint';
      title.textContent = cat;
      list.appendChild(title);
    }
    const card = document.createElement('div');
    card.className = 'card';
    const text = document.createElement('div');
    text.className = 'text';
    const label = document.createElement('div');
    label.className = 'name';
    label.textContent = name;
    const info = document.createElement('div');
    info.className = 'hint';
    info.textContent = `${Number(distance) >= 1000 ? `${(distance / 1000).toFixed(1)} km` : `${distance} m`} away`;
    text.append(label, info);
    const icon = beaconIcon !== undefined
      ? iconElement(BEACON_ICONS[Number(beaconIcon)] || 'x', BEACON_COLORS[Number(beaconColor) - 1])
      : iconElement(placeIcon(cat, name));
    const go = document.createElement('button');
    go.className = 'run';
    go.textContent = 'Teleport';
    go.disabled = state.state !== 'ready';
    go.addEventListener('click', async () => {
      go.disabled = true;
      go.textContent = 'Teleporting…';
      const result = await api.order(`tpw ${x} ${y} ${z} ${worldId}`);
      go.textContent = 'Teleport';
      addLog(`Teleport: ${name}`, result.text, result.ok ? 'ok' : 'err');
      message.textContent = result.text;
      go.disabled = state.state !== 'ready';
    });
    card.append(icon, text, go);
    list.appendChild(card);
  }
}

// Icône d'un lieu connu (autre qu'une balise), d'après sa catégorie ou son nom
function placeIcon(category, name) {
  if (category === 'Warehouses') return 'house';
  if (category === 'Growlabs') return 'flower';
  if (category === 'Side quests') return 'exclamation';
  if (category === 'Packing stations') return 'burger';
  if (name.startsWith('Hideout')) return 'farmer';
  if (name.startsWith('Mechanic')) return 'mechanicstation';
  if (name.startsWith('Farmbot')) return 'scrapbot';
  if (name.startsWith('Start')) return 'ship';
  return 'question';
}
document.getElementById('places-refresh').addEventListener('click', refreshPlaces);

// ---------------------------------------------------------------- Écran Mods
const modsList = document.getElementById('mods-list');
const modsMessage = document.getElementById('mods-message');
let modsState = null;
const MOD_STATUS = {
  on: ['Installed', 'on'],
  off: ['Not installed', 'off'],
  gone: ['Removed by a game update', 'warn'],
  failed: ['Skipped', 'err'],
};
const KIND_TEXT = {
  game: 'Mod with game folders',
  dll: 'DLL mod (loaded by the mod loader)',
  files: 'Modified game files',
  scrapdeck: 'Mod exported from ScrapDeck',
};

function twoClicks(button, label, run) {
  button.addEventListener('click', () => {
    if (button.dataset.confirm !== '1') {
      button.dataset.confirm = '1';
      button.textContent = 'Sure?';
      setTimeout(() => { button.dataset.confirm = ''; button.textContent = label; }, 3000);
      return;
    }
    run();
  });
}

// Résultat d'une action : message, journal, liste à jour
function modResult(action, result) {
  if (result.canceled) return;
  if (result.text) {
    modsMessage.textContent = result.text;
    addLog(action, result.text, result.ok ? 'ok' : 'err');
    toast(result.text, result.ok ? 'ok' : 'err');
  }
  if (result.list) showMods(result.list);
}

function showMods(state) {
  modsState = state;
  modsList.replaceChildren();
  const locked = state.running;
  for (const id of ['mods-install-all', 'mods-uninstall-all']) document.getElementById(id).disabled = locked || !state.mods.length;
  const notes = [];
  if (!state.gameDir) notes.push('Scrap Mechanic folder not found (see Settings).');
  if (locked) notes.push('Close Scrap Mechanic to install or remove mods.');
  notes.push(...(state.warnings || []));
  if (notes.length) modsMessage.textContent = notes.join(' ');
  if (!state.mods.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No mod yet. Click "Import mod…" and choose a mod zip, or game files you changed by hand.';
    modsList.appendChild(empty);
    return;
  }
  for (const mod of state.mods) {
    const card = document.createElement('div');
    card.className = 'card';
    const text = document.createElement('div');
    text.className = 'text';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = mod.name;
    const scope = document.createElement('span');
    scope.className = `badge-scope ${mod.everyone ? 'all' : 'you'}`;
    scope.textContent = mod.everyone ? 'Every player needs it' : 'Host only';
    scope.title = mod.everyone
      ? 'It changes files the game compares in multiplayer: every player needs the same mod'
      : 'A DLL mod: only who has it gets the effect, the others can join without it';
    name.appendChild(scope);
    const [label, kind] = MOD_STATUS[mod.status] || MOD_STATUS.off;
    const status = document.createElement('span');
    status.className = `mod-status ${kind}`;
    status.textContent = label;
    name.appendChild(status);
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = [mod.summary, mod.detail].filter(Boolean).join(' · ');
    hint.title = mod.files.join('\n');
    text.append(name, hint);
    card.appendChild(text);

    const run = (button, action, call) => {
      button.disabled = true;
      return call().then((r) => modResult(action, r)).finally(() => { button.disabled = false; });
    };
    const main = document.createElement('button');
    main.disabled = locked;
    if (mod.status === 'off') {
      main.className = 'run no-world';
      main.textContent = 'Install';
      main.addEventListener('click', () => run(main, `Install ${mod.name}`, () => api.modsInstall(mod.id)));
    } else if (mod.status === 'gone' || mod.status === 'failed') {
      main.className = 'run no-world';
      main.textContent = 'Reinstall';
      main.addEventListener('click', () => run(main, 'Reinstall mods', () => api.modsReinstall()));
    } else {
      main.className = 'ghost';
      main.textContent = 'Uninstall';
      const remove = () => run(main, `Uninstall ${mod.name}`, () => api.modsUninstall(mod.id));
      // Un mod qui ajoute des objets : les objets posés disparaissent, on demande confirmation
      if (mod.addsObjects) twoClicks(main, 'Uninstall', remove);
      else main.addEventListener('click', remove);
      if (mod.addsObjects) main.title = 'Objects of this mod placed in your worlds will disappear';
    }
    card.appendChild(main);
    if (mod.status === 'failed') {
      const off = document.createElement('button');
      off.className = 'ghost';
      off.textContent = 'Uninstall';
      off.disabled = locked;
      off.addEventListener('click', () => run(off, `Uninstall ${mod.name}`, () => api.modsUninstall(mod.id)));
      card.appendChild(off);
    }
    const share = document.createElement('button');
    share.className = 'ghost';
    share.textContent = 'Export';
    share.title = 'Save this mod as a zip, to give it to another ScrapDeck user';
    share.addEventListener('click', () => run(share, `Export ${mod.name}`, () => api.modsExport(mod.id)));
    const del = document.createElement('button');
    del.className = 'ghost';
    del.textContent = 'Delete';
    del.title = 'Remove this mod from ScrapDeck (uninstalled first)';
    del.disabled = locked && mod.status !== 'off';
    twoClicks(del, 'Delete', () => run(del, `Delete ${mod.name}`, () => api.modsRemove(mod.id)));
    card.append(share, del);
    modsList.appendChild(card);
  }
}

async function refreshMods() {
  showMods(await api.modsList());
}

// ---- Import : ScrapDeck montre ce qu'il a compris avant d'ajouter le mod, et on peut changer la place
// de chaque fichier (suggestions, autre place tapée à la main, ou le laisser de côté)
let modImport = null;
const OP_TEXT = { new: 'new file', replace: 'replaced', config: 'settings (kept if you changed them)', same: 'identical to your game file, skipped', twice: 'same place as another file, skipped' };
const OTHER = '__other__';
const LEAVE = '__leave__';

function opText(file) {
  if (file.op === 'patch') return `changed (${file.changes} lines)`;
  if (file.op === 'image') return `image changed (${file.changes} area(s))`;
  if (file.op === 'skip') return file.why === 'left out' ? 'left out' : `left out: ${file.why}`;
  return OP_TEXT[file.op] || file.op;
}

async function placeFile(index, rel) {
  const again = await api.modsPlace(modImport.token, index, rel);
  if (again.ok) showModImport(again);
  else document.getElementById('mod-modal-dup').textContent = again.text;
}

// Choix de la place d'un fichier
function placeControl(file) {
  const box = document.createElement('div');
  box.className = 'mod-file-path';
  if (file.fixed) {
    box.textContent = file.path;
    return box;
  }
  const select = document.createElement('select');
  const add = (value, text, selected) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    option.selected = selected;
    select.appendChild(option);
  };
  for (const rel of file.suggestions || []) add(rel, rel, rel === file.path);
  add(OTHER, 'Other place…', false);
  add(LEAVE, 'Leave out', !file.path);
  select.addEventListener('change', () => {
    if (select.value === LEAVE) { placeFile(file.index, null); return; }
    if (select.value !== OTHER) { placeFile(file.index, select.value); return; }
    // Autre place : on tape le chemin dans le jeu (un dossier se termine par /)
    const input = document.createElement('input');
    input.type = 'text';
    input.spellcheck = false;
    input.placeholder = 'e.g. Survival/Gui/ or Data/Gui/my_icon.png';
    input.value = file.path || (file.suggestions && file.suggestions[0]) || '';
    const ok = document.createElement('button');
    ok.className = 'run no-world small-run';
    ok.textContent = 'OK';
    const submit = () => placeFile(file.index, input.value);
    ok.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    box.replaceChildren(input, ok);
    box.classList.add('editing');
    input.focus();
  });
  box.appendChild(select);
  return box;
}

function showModImport(preview) {
  modImport = preview;
  const pack = preview.kind === 'pack';
  const nameInput = document.getElementById('mod-modal-name');
  document.getElementById('mod-modal-title').textContent = pack ? 'Import mods pack' : 'Import mod';
  document.querySelector('#mod-modal .mod-name').hidden = pack;
  if (!pack && nameInput.dataset.token !== preview.token) nameInput.value = preview.name;
  nameInput.dataset.token = preview.token;
  const files = document.getElementById('mod-modal-files');
  files.replaceChildren();
  const dupText = document.getElementById('mod-modal-dup');
  dupText.textContent = '';
  const replaceRow = document.getElementById('mod-modal-replace-row');
  replaceRow.hidden = true;
  let blocked = false;

  if (pack) {
    document.getElementById('mod-modal-kind').textContent = `${preview.mods.length} mod(s) · ${preview.source}`;
    for (const mod of preview.mods) {
      const row = document.createElement('div');
      row.className = 'mod-file';
      const where = document.createElement('div');
      where.className = 'mod-file-path';
      where.textContent = mod.name + (mod.installed ? '  ·  installed in the pack' : '');
      const what = document.createElement('span');
      what.className = 'mod-file-op';
      what.textContent = !mod.duplicate ? 'new' : mod.duplicate.identical ? 'already in your mods' : `replaces your "${mod.duplicate.name}"`;
      row.append(where, what);
      files.appendChild(row);
    }
    document.getElementById('mod-modal-add-install').title = 'Adds the mods, then installs the ones that were installed in the pack';
  } else {
    document.getElementById('mod-modal-kind').textContent = `${KIND_TEXT[preview.modKind] || preview.modKind} · ${preview.source}`
      + (preview.everyone ? ' · every player needs it' : ' · host only');
    for (const file of preview.files) {
      const row = document.createElement('div');
      row.className = `mod-file ${file.op}`;
      const left = document.createElement('div');
      left.className = 'mod-file-left';
      const from = document.createElement('div');
      from.className = 'mod-file-from';
      from.textContent = file.from;
      left.append(from, placeControl(file));
      const op = document.createElement('span');
      op.className = 'mod-file-op';
      op.textContent = opText(file);
      row.append(left, op);
      files.appendChild(row);
    }
    document.getElementById('mod-modal-add-install').title = '';
    // Déjà dans la bibliothèque ?
    if (preview.duplicate && preview.duplicate.identical) {
      dupText.textContent = `Already in your mods: "${preview.duplicate.name}" (same files).`;
      blocked = true;
    } else if (preview.duplicate) {
      replaceRow.hidden = false;
      document.getElementById('mod-modal-replace').checked = true;
      replaceRow.querySelector('span').textContent = `Replace "${preview.duplicate.name}" (a mod with this name is already in your mods)`;
    }
    if (preview.empty) {
      dupText.textContent = 'Nothing to add: every file is identical to the game or left out.';
      blocked = true;
    }
  }
  const warnings = document.getElementById('mod-modal-warnings');
  warnings.replaceChildren();
  for (const w of preview.warnings || []) {
    const li = document.createElement('li');
    li.textContent = w;
    warnings.appendChild(li);
  }
  warnings.hidden = !(preview.warnings || []).length;
  document.getElementById('mod-modal-add').disabled = blocked;
  document.getElementById('mod-modal-add-install').disabled = blocked || Boolean(modsState && modsState.running);
  document.getElementById('mod-modal').hidden = false;
  if (!pack) nameInput.focus();
}

function closeModImport() {
  if (modImport) api.modsCancel(modImport.token);
  modImport = null;
  document.getElementById('mod-modal').hidden = true;
}

async function addModImport(installNow) {
  if (!modImport) return;
  const token = modImport.token;
  const replace = !document.getElementById('mod-modal-replace-row').hidden && document.getElementById('mod-modal-replace').checked;
  modImport = null;
  document.getElementById('mod-modal').hidden = true;
  modResult('Import mod', await api.modsAdd(token, { name: document.getElementById('mod-modal-name').value, install: installNow, replace }));
}

document.getElementById('mods-export-pack').addEventListener('click', async () => modResult('Export mods', await api.modsExportPack()));
document.getElementById('mods-verify').addEventListener('click', async () => modResult('Verify game files', await api.steamVerify()));
document.getElementById('mods-import').addEventListener('click', async () => {
  const preview = await api.modsPick();
  if (preview.canceled) return;
  if (!preview.ok) { modResult('Import mod', preview); return; }
  showModImport(preview);
});
document.getElementById('mod-modal-cancel').addEventListener('click', closeModImport);
document.getElementById('mod-modal-add').addEventListener('click', () => addModImport(false));
document.getElementById('mod-modal-add-install').addEventListener('click', () => addModImport(true));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.getElementById('mod-modal').hidden) closeModImport();
});
document.getElementById('mods-install-all').addEventListener('click', async () => modResult('Install all mods', await api.modsInstallAll()));
twoClicks(document.getElementById('mods-uninstall-all'), 'Uninstall all', async () => modResult('Uninstall all mods', await api.modsUninstallAll()));
document.getElementById('mods-refresh').addEventListener('click', () => { modsMessage.textContent = ''; refreshMods(); });
document.querySelector('[data-screen="mods"]').addEventListener('click', refreshMods);

// ---- Multijoueur : empreinte, rapport, comparaison
document.getElementById('mods-fingerprint-go').addEventListener('click', async () => {
  const result = await api.modsFingerprint();
  if (!result.ok) { modResult('Mods fingerprint', result); return; }
  document.getElementById('mods-fingerprint').textContent = result.fingerprint;
  document.getElementById('mods-fingerprint-detail').textContent =
    `Game build ${result.build || '?'} · ${result.files} game files checked · mods: ${result.mods.length ? result.mods.join(', ') : 'none'}`;
});
document.getElementById('mods-report-save').addEventListener('click', async () => {
  const result = await api.modsReportSave();
  if (result.fingerprint) document.getElementById('mods-fingerprint').textContent = result.fingerprint;
  modResult('Mods report', result);
});
document.getElementById('mods-compare').addEventListener('click', async () => {
  const result = await api.modsCompare();
  if (result.canceled) return;
  const box = document.getElementById('mods-compare-result');
  box.replaceChildren();
  if (!result.ok) { modResult('Compare mods', result); return; }
  document.getElementById('mods-fingerprint').textContent = result.yours.fingerprint;
  const head = document.createElement('p');
  head.className = `compare-head ${result.match ? 'ok' : 'err'}`;
  if (result.match) head.textContent = `Same files (${result.yours.fingerprint}): you can play together.`;
  else if (!result.sameBuild) head.textContent = `Different game versions (yours: build ${result.yours.build}, theirs: build ${result.theirs.build}): update the game on both sides first.`;
  else head.textContent = `${result.total} file(s) differ: joining will fail ("Invalid checksum"). Yours: ${result.yours.fingerprint}, theirs: ${result.theirs.fingerprint}.`;
  box.appendChild(head);
  if (!result.match) {
    const mods = document.createElement('p');
    mods.className = 'note';
    mods.textContent = `Your mods: ${result.yours.mods.join(', ') || 'none'}. Their mods: ${result.theirs.mods.join(', ') || 'none'}.`;
    box.appendChild(mods);
  }
  const list = document.createElement('div');
  list.className = 'mod-files';
  for (const d of result.differences) {
    const row = document.createElement('div');
    row.className = 'mod-file';
    const where = document.createElement('div');
    where.className = 'mod-file-path';
    where.textContent = d.path;
    const what = document.createElement('span');
    what.className = 'mod-file-op';
    const who = [...new Set([...d.yours, ...d.theirs])];
    what.textContent = `${d.what}${who.length ? ` · ${who.join(', ')}` : ''}`;
    row.append(where, what);
    list.appendChild(row);
  }
  if (result.differences.length) box.appendChild(list);
  // Autres fichiers (images, sons, DLL) : le jeu ne les compare pas, simple information
  if (result.others && result.others.length) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = `${result.others.length} other file(s) differ (images, sounds, DLL…). The game does not compare them: they do not block joining.`;
    box.appendChild(note);
    const more = document.createElement('div');
    more.className = 'mod-files others';
    for (const d of result.others) {
      const row = document.createElement('div');
      row.className = 'mod-file';
      const where = document.createElement('div');
      where.className = 'mod-file-path';
      where.textContent = d.path;
      const what = document.createElement('span');
      what.className = 'mod-file-op';
      const who = [...new Set([...d.yours, ...d.theirs])];
      what.textContent = `${d.what}${who.length ? ` · ${who.join(', ')}` : ''}`;
      row.append(where, what);
      more.appendChild(row);
    }
    box.appendChild(more);
  }
  addLog('Compare mods', head.textContent, result.match ? 'ok' : 'err');
});

// ---- Fenêtre de mise à jour Steam : bouton « Reinstall mods » si des mods étaient installés
api.modsList().then((state) => {
  modsState = state;
  document.getElementById('update-modal-mods').hidden = !state.mods.some((m) => m.status !== 'off');
});
document.getElementById('update-modal-mods').addEventListener('click', async (e) => {
  e.currentTarget.disabled = true;
  const result = await api.modsReinstall();
  e.currentTarget.disabled = false;
  modResult('Reinstall mods', result);
  if (!/^Close/.test(result.text)) closeGameUpdate();
});

// ---------------------------------------------------------------- Écran Players (multijoueur)
// Réponse du jeu à "players" : "<id>|<nom>|<hôte>|<monde>|<lieu>|<distance>|<pv>|<pv max>|<à terre>;..."
const playersList = document.getElementById('players-list');
const playersMessage = document.getElementById('players-message');
let playersTimer = null;
let giveOpenFor = null;   // id du joueur dont la zone « Give » est ouverte (gardée entre deux rafraîchissements)
let giveDraft = { item: '', quantity: '1', focus: false };   // ce qui est tapé dans la zone « Give »

// (depuis le mode invité, en plus : "|<scrapdeck>|<moi>" ; scrapdeck = "", "host", "ask", "none", "self" ou "all")
function parsePlayers(text) {
  return (text || '').split(';').filter(Boolean).map((line) => {
    const [id, name, host, world, place, distance, hp, maxhp, downed, scrapdeck, me] = line.split('|');
    return {
      id: Number(id), name, host: host === '1', world: Number(world), place, distance: Number(distance),
      hp: hp === '' ? null : Number(hp), maxhp: maxhp === '' ? null : Number(maxhp), downed: downed === '1',
      scrapdeck: scrapdeck || '', me: me === undefined ? host === '1' : me === '1',
    };
  });
}

// Chez l'hôte : niveau accordé à un invité qui a ScrapDeck
function levelPicker(player) {
  const box = document.createElement('label');
  box.className = 'player-level';
  box.title = 'What this player can do with their ScrapDeck in your game';
  box.append('ScrapDeck');
  const select = document.createElement('select');
  for (const [value, label] of [['ask', 'Not decided'], ['none', 'Blocked'], ['self', 'Self only'], ['all', 'Everything']]) {
    select.add(new Option(label, value));
  }
  select.value = player.scrapdeck;
  select.addEventListener('change', () => setGuestLevel(player.name, select.value === 'ask' ? null : select.value));
  box.appendChild(select);
  return box;
}

async function playerAction(button, label, order) {
  button.disabled = true;
  const answer = await api.order(order);
  button.disabled = false;
  playersMessage.textContent = answer.text;
  addLog(label, answer.text, answer.ok ? 'ok' : 'err');
  toast(answer.text, answer.ok ? 'ok' : 'err');
  refreshPlayers();
}

function playerButton(text, title, label, order, extra = '') {
  const button = document.createElement('button');
  button.className = `run ${extra}`.trim();
  button.textContent = text;
  button.title = title;
  button.addEventListener('click', () => playerAction(button, label, order));
  return button;
}

// Zone « Give » : recherche d'objet (comme l'écran Items) et quantité
function giveBox(player) {
  const box = document.createElement('div');
  box.className = 'player-give';
  const name = document.createElement('input');
  name.type = 'text';
  name.placeholder = 'Item name, e.g. component';
  name.spellcheck = false;
  name.autocomplete = 'off';
  const quantity = document.createElement('input');
  quantity.type = 'number';
  quantity.min = '1';
  quantity.max = '100000';
  name.value = giveDraft.item;
  quantity.value = giveDraft.quantity;
  name.addEventListener('input', () => { giveDraft.item = name.value; });
  quantity.addEventListener('input', () => { giveDraft.quantity = quantity.value; });
  const go = document.createElement('button');
  go.className = 'run';
  go.textContent = `Give to ${player.name}`;
  const chips = document.createElement('div');
  chips.className = 'chips';
  let timer = null;
  name.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const text = name.value.trim().replace(/\s+/g, '_');
      chips.replaceChildren();
      if (text.length < 2) return;
      const answer = await api.order(`items ${text}`);
      if (!answer.ok || text !== name.value.trim().replace(/\s+/g, '_')) return;
      for (const part of answer.text.split(' ').filter(Boolean).slice(0, 24)) {
        const item = part.split(':')[0];
        const chip = document.createElement('button');
        chip.className = 'chip';
        chip.textContent = item;
        chip.addEventListener('click', () => { name.value = item; giveDraft.item = item; chips.replaceChildren(); name.focus(); });
        chips.appendChild(chip);
      }
    }, 250);
  });
  const give = () => {
    const item = name.value.trim().replace(/\s+/g, '_');
    if (!item) return;
    const count = Math.max(1, Math.min(100000, parseInt(quantity.value, 10) || 1));
    playerAction(go, `Give to ${player.name}`, `player give ${player.id} ${item} ${count}`);
  };
  go.addEventListener('click', give);
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') give(); });
  const row = document.createElement('div');
  row.className = 'give-row';
  row.append(name, quantity, go);
  box.append(row, chips);
  if (giveDraft.focus) {
    giveDraft.focus = false;
    setTimeout(() => name.focus(), 0);
  }
  return box;
}

// force = false (rafraîchissement automatique) : on ne touche pas à la liste pendant qu'une zone « Give »
// est ouverte, pour ne pas effacer ce qu'on tape
let lastPlayers = [];
function showPlayers(players, force = true) {
  lastPlayers = players;
  if (!force && giveOpenFor !== null) return;
  if (!force && playersList.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
  playersList.replaceChildren();
  if (!players.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Nobody in the game.';
    playersList.appendChild(empty);
    return;
  }
  for (const player of players) {
    const card = document.createElement('div');
    card.className = 'card player-card';
    const main = document.createElement('div');
    main.className = 'player-main';
    const text = document.createElement('div');
    text.className = 'text';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = player.name;
    if (player.me || player.host) {
      const you = document.createElement('span');
      you.className = 'badge-scope you';
      you.textContent = player.me && player.host ? 'You (host)' : player.me ? 'You' : 'Host';
      name.appendChild(you);
    }
    if (player.scrapdeck && !player.host && role.kind === 'host') {
      const tag = document.createElement('span');
      tag.className = 'badge-scope all';
      tag.textContent = 'ScrapDeck';
      tag.title = 'This player has ScrapDeck too';
      name.appendChild(tag);
    }
    if (player.downed) {
      const down = document.createElement('span');
      down.className = 'mod-status err';
      down.textContent = 'Downed';
      name.appendChild(down);
    }
    const info = document.createElement('div');
    info.className = 'hint';
    const where = player.world < 0 ? 'no character (loading or dead)'
      : player.me ? (player.place === 'main' ? 'main world' : 'in a warehouse, mine or other world')
      : player.distance >= 0 ? `${player.distance >= 1000 ? `${(player.distance / 1000).toFixed(1)} km` : `${player.distance} m`} away${player.place === 'main' ? '' : ' (warehouse, mine…)'}`
      : player.place === 'main' ? 'in the main world, you are elsewhere' : 'in another world (warehouse, mine…)';
    info.textContent = where;
    text.append(name, info);
    if (player.hp !== null && player.maxhp) {
      const bar = document.createElement('div');
      bar.className = 'hp-bar';
      bar.title = `${player.hp} / ${player.maxhp} HP`;
      const fill = document.createElement('span');
      fill.style.width = `${Math.max(0, Math.min(100, (player.hp / player.maxhp) * 100))}%`;
      if (player.hp / player.maxhp < 0.3) fill.className = 'low';
      bar.appendChild(fill);
      const label = document.createElement('small');
      label.textContent = `${player.hp} / ${player.maxhp} HP`;
      text.append(bar, label);
    }
    main.appendChild(text);

    const buttons = document.createElement('div');
    buttons.className = 'row-buttons';
    // Invité : seulement aller vers les autres joueurs
    if (role.kind === 'guest') {
      if (!player.me) buttons.append(playerButton('TP to', `Go next to ${player.name}`, `TP to ${player.name}`, `player tpto ${player.id}`));
      main.appendChild(buttons);
      card.appendChild(main);
      playersList.appendChild(card);
      continue;
    }
    if (player.scrapdeck && !player.host) buttons.appendChild(levelPicker(player));
    if (!player.host) {
      buttons.append(
        playerButton('TP to', `Go next to ${player.name}`, `TP to ${player.name}`, `player tpto ${player.id}`),
        playerButton('TP here', `Bring ${player.name} next to you`, `TP here ${player.name}`, `player tphere ${player.id}`));
    }
    buttons.append(playerButton('Heal', 'Fill the health bar', `Heal ${player.name}`, `player heal ${player.id}`));
    buttons.append(playerButton('Perks', 'Give every burger perk (bonus health, hammer speed, fall protection, high jump)', `Perks for ${player.name}`, `player perk ${player.id} all`));
    const revive = playerButton('Revive', 'Get up from a downed state', `Revive ${player.name}`, `player revive ${player.id}`);
    if (!player.downed) revive.classList.add('quiet');
    buttons.append(revive,
      playerButton('Bags', player.host ? 'Bring your death bags to you' : `Bring ${player.name}'s death bags to them`, `Death bags of ${player.name}`, `player bags ${player.id}`));
    if (!player.host) {
      buttons.append(playerButton('Bags → me', `Bring ${player.name}'s death bags to you`, `Death bags of ${player.name}`, `player bags ${player.id} here`, 'quiet'));
    }
    const giveToggle = document.createElement('button');
    giveToggle.className = 'ghost';
    giveToggle.textContent = giveOpenFor === player.id ? 'Close' : 'Give…';
    giveToggle.addEventListener('click', () => {
      giveOpenFor = giveOpenFor === player.id ? null : player.id;
      giveDraft = { item: '', quantity: '1', focus: true };
      showPlayers(players);
    });
    buttons.appendChild(giveToggle);
    main.appendChild(buttons);
    card.appendChild(main);
    if (giveOpenFor === player.id) card.appendChild(giveBox(player));
    playersList.appendChild(card);
  }
}

async function refreshPlayers(force = true) {
  if (state.state !== 'ready') {
    playersList.replaceChildren();
    playersMessage.textContent = 'Load a world to see the players.';
    return;
  }
  const answer = await api.order('players');
  if (!answer.ok) { playersMessage.textContent = answer.text; return; }
  const players = parsePlayers(answer.text);
  if (playersMessage.textContent.startsWith('Load a world')) playersMessage.textContent = '';
  document.getElementById('players-regroup').disabled = role.kind === 'guest' || players.filter((p) => !p.host).length === 0;
  showPlayers(players, force);
}

// Rafraîchi toutes les 3 secondes tant que l'écran est affiché
function watchPlayers() {
  clearInterval(playersTimer);
  playersTimer = null;
  if (!document.getElementById('screen-players').classList.contains('active')) return;
  refreshPlayers();
  playersTimer = setInterval(() => {
    if (!document.getElementById('screen-players').classList.contains('active')) { clearInterval(playersTimer); playersTimer = null; return; }
    refreshPlayers(false);
  }, 3000);
}
for (const button of document.querySelectorAll('.nav')) button.addEventListener('click', () => setTimeout(watchPlayers, 0));
document.getElementById('players-refresh').addEventListener('click', () => refreshPlayers(true));
document.getElementById('players-regroup').addEventListener('click', (e) => playerAction(e.currentTarget, 'Regroup', 'regroup'));

// ---------------------------------------------------------------- Mode invité
// Chez un invité (partie hébergée par un autre joueur qui a ScrapDeck) : bandeau en haut, et les fonctions
// que l'hôte ne permet pas sont grisées. Chez l'hôte : fenêtre « X has ScrapDeck » et niveaux dans Players.

// Raison pour laquelle un invité ne peut pas utiliser cette fonction ('' s'il le peut, ou si on est l'hôte)
function guestBlock(feature) {
  if (role.kind !== 'guest' || !feature) return '';
  const need = feature.guest;
  if (need === 'free') return '';
  if (!need) return 'Only the host can use this (it changes the game for everyone)';
  if (role.state === 'nohost') return 'The host does not have ScrapDeck';
  if (role.state !== 'ok') return "Waiting for the host's game";
  if (role.level === 'ask') return `Waiting for ${role.host} to allow ScrapDeck`;
  if (role.level === 'none') return `${role.host} blocked ScrapDeck for you`;
  if (need === 'all' && role.level !== 'all') return `${role.host} only allows actions on yourself`;
  return '';
}

function applyRole() {
  const ready = state.state === 'ready';
  for (const { feature, card, controls } of featureCards) {
    const why = ready ? guestBlock(feature) : '';
    card.classList.toggle('guest-locked', Boolean(why));
    card.classList.toggle('waiting', Boolean(why) && Boolean(feature.guest));
    card.title = why;
    for (const control of controls) control.disabled = !ready || Boolean(why);
  }
  const banner = document.getElementById('role-banner');
  banner.hidden = !ready || role.kind !== 'guest';
  document.getElementById('players-regroup').hidden = role.kind === 'guest';
  document.getElementById('players-intro').textContent = role.kind === 'guest'
    ? 'Players in this game. As a guest, you can only teleport to them; the host does the rest.'
    : 'Players in your game. Only you, the host, need ScrapDeck: the others have nothing to install. A player who has ScrapDeck too can use it on your game if you allow it.';
  if (banner.hidden) return;
  const host = role.host || 'the host';
  const [title, text, blocked] = {
    starting: ["Guest in someone else's game", "Asking the host's game whether it has ScrapDeck…", false],
    waiting: ["Guest in someone else's game", "Asking the host's game whether it has ScrapDeck…", false],
    nohost: ["Guest in someone else's game", 'The host does not have ScrapDeck: only your screen settings work (full bright, fog, render distance, detail).', true],
  }[role.state] || {
    ask: [`Guest in ${host}'s game`, `Waiting for ${host} to allow ScrapDeck. Until then, only your screen settings work.`, true],
    none: [`Guest in ${host}'s game`, `${host} blocked ScrapDeck for you: only your screen settings work.`, true],
    self: [`Guest in ${host}'s game`, `${host} allows you to use ScrapDeck on yourself. Game settings stay with ${host}.`, false],
    all: [`Guest in ${host}'s game`, `${host} allows you everything except the game settings, which stay with ${host}.`, false],
  }[role.level] || [`Guest in ${host}'s game`, '', false];
  document.getElementById('role-banner-title').textContent = title;
  document.getElementById('role-banner-text').textContent = text;
  banner.classList.toggle('blocked', blocked);
}

// Demande au jeu si on est l'hôte ou un invité (un connecteur plus ancien ne connaît pas "role" : hôte)
async function refreshRole() {
  let next = { kind: 'host' };
  if (state.state === 'ready') {
    const answer = await api.order('role');
    const parts = answer.ok ? answer.text.split('|') : [];
    if (parts[0] === 'guest') next = { kind: 'guest', state: parts[1], host: parts[2], level: parts[3] };
  }
  const before = JSON.stringify(role);
  if (before === JSON.stringify(next)) return;
  const wasBlocked = featureCards.filter(({ feature }) => guestBlock(feature)).length;
  role = next;
  applyRole();
  if (role.kind === 'guest' && role.state === 'ok') {
    addLog('Guest mode', `In ${role.host}'s game: ${{ ask: 'waiting for permission', none: 'blocked by the host', self: 'allowed on yourself', all: 'allowed (everything except game settings)' }[role.level] || role.level}`, role.level === 'self' || role.level === 'all' ? 'ok' : 'info');
  } else if (role.kind === 'guest' && role.state === 'nohost') {
    addLog('Guest mode', 'The host does not have ScrapDeck: only your screen settings work', 'info');
  }
  // L'hôte vient de permettre plus : on remet les interrupteurs retenus qui ne l'étaient pas encore
  if (featureCards.filter(({ feature }) => guestBlock(feature)).length < wasBlocked) restoreToggles().then(refreshToggles);
  if (document.getElementById('screen-players').classList.contains('active')) refreshPlayers(true);
}

// Chez l'hôte : invités qui ont ScrapDeck et attendent une réponse -> fenêtre
let guestLevels = {};          // { nom: niveau } retenus dans la base
const guestAsked = new Set();  // noms pour lesquels on a déjà ouvert la fenêtre (ou qu'on a laissés sans réponse)
const guestQueue = [];
api.guestLevels().then((levels) => { guestLevels = levels || {}; });

async function checkGuests() {
  const answer = await api.order('guests');
  if (!answer.ok) return;
  for (const entry of answer.text.split(';').filter(Boolean)) {
    const [, name, level] = entry.split('|');
    if (level !== 'ask' || !name) continue;
    if (guestLevels[name]) {
      // Déjà décidé (ScrapDeck ouvert après l'arrivée de l'invité, par exemple) : on le redit au jeu
      setGuestLevel(name, guestLevels[name], true);
    } else if (!guestAsked.has(name) && !guestQueue.includes(name)) {
      guestQueue.push(name);
    }
  }
  showGuestModal();
}

function showGuestModal() {
  const modal = document.getElementById('guest-modal');
  if (!modal.hidden || !guestQueue.length) return;
  const name = guestQueue[0];
  document.getElementById('guest-modal-title').textContent = `${name} has ScrapDeck`;
  document.getElementById('guest-modal-text').textContent =
    `${name} joined your game with ScrapDeck and wants to use it here. What do you allow?`;
  modal.hidden = false;
  addLog('Guest mode', `${name} has ScrapDeck and is waiting for your answer`, 'info');
  toast(`${name} has ScrapDeck: allow or block it`, '');
}

function answerGuestModal(level) {
  const name = guestQueue.shift();
  document.getElementById('guest-modal').hidden = true;
  if (name) {
    guestAsked.add(name);
    if (level) setGuestLevel(name, level);
    else addLog('Guest mode', `${name}: no answer, blocked until you choose in Players`, 'info');
  }
  setTimeout(showGuestModal, 300);
}

const LEVEL_TEXT = { none: 'blocked', self: 'self only', all: 'everything' };
async function setGuestLevel(name, level, quiet = false) {
  guestLevels = await api.setGuestLevel(name, level);
  if (!quiet) {
    addLog('Guest mode', level ? `${name}: ${LEVEL_TEXT[level]}` : `${name}: not decided (will be asked again)`, 'info');
    if (!level) guestAsked.delete(name);
  }
  if (document.getElementById('screen-players').classList.contains('active')) refreshPlayers(true);
}

// Messages du jeu (chez l'hôte) : un invité attend une réponse, ou a utilisé une fonction
function guestEvent(text) {
  const [kind, ...rest] = String(text).split('|');
  if (kind === 'ask') {
    checkGuests();
  } else if (kind === 'used') {
    const [name, order, result, detail] = rest;
    addLog(`Guest ${name}`, `${order}: ${detail}`, result === 'ok' ? 'ok' : 'err');
  }
}

document.getElementById('guest-modal-block').addEventListener('click', () => answerGuestModal('none'));
document.getElementById('guest-modal-self').addEventListener('click', () => answerGuestModal('self'));
document.getElementById('guest-modal-all').addEventListener('click', () => answerGuestModal('all'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.getElementById('guest-modal').hidden) answerGuestModal(null);
});

// ---------------------------------------------------------------- Écran Achievements (succès Steam)
// La liste vient des fichiers du jeu ; l'état (obtenu ou non, date, statistiques) est demandé à Steam par
// le connecteur ("ach get / stat / set / clear / patch"), qui répond même dans le menu du jeu.
const achList = document.getElementById('ach-list');
const achMessage = document.getElementById('ach-message');
const achPatch = document.getElementById('ach-patch');
let achievements = null;       // liste lue dans les fichiers du jeu
let achState = {};             // clé -> { done, when }
let achStats = {};             // statistique -> valeur

function formatValue(value) {
  return value >= 10000 ? value.toLocaleString('en-US', { maximumFractionDigits: 0 }) : String(Math.round(value * 100) / 100);
}

// Progression d'un succès d'après ses statistiques : { value, target, text } ou null
function achProgress(a) {
  const goals = a.goals.filter((g) => achStats[g.stat] !== undefined);
  if (!goals.length) return null;
  if (goals.length > 1) {
    // Plusieurs objectifs (ex. toutes les quêtes du constructeur) : combien sont atteints
    const done = goals.filter((g) => achStats[g.stat] >= g.target).length;
    return { value: done, target: goals.length, text: `${done} / ${goals.length} done` };
  }
  const g = goals[0];
  const value = Math.min(achStats[g.stat], g.target);
  return { value, target: g.target, text: `${formatValue(achStats[g.stat])} / ${formatValue(g.target)}` };
}

function showAchievements() {
  achList.replaceChildren();
  achIconQueue = [];
  if (!achievements) return;
  const unlocked = achievements.filter((a) => achState[a.key] && achState[a.key].done).length;
  document.getElementById('ach-summary').textContent = `${unlocked} / ${achievements.length} unlocked`;
  const filter = document.getElementById('ach-filter').value;
  const connected = state.state !== 'offline';
  for (const a of achievements) {
    const st = achState[a.key];
    const done = Boolean(st && st.done);
    if ((filter === 'locked' && done) || (filter === 'unlocked' && !done)) continue;
    const card = document.createElement('div');
    card.className = `card ach-card${done ? ' unlocked' : ''}`;
    const icon = document.createElement('img');
    icon.className = 'ach-icon';
    icon.alt = '';
    const cached = achIcons[`${a.key}-${done}`];
    if (cached) icon.src = cached; else if (st) achIconQueue.push({ key: a.key, done, img: icon });
    card.appendChild(icon);
    const text = document.createElement('div');
    text.className = 'text';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = a.name;
    const status = document.createElement('span');
    status.className = `mod-status ${done ? 'on' : 'off'}`;
    status.textContent = !st ? 'Unknown' : done ? 'Unlocked' : 'Locked';
    name.appendChild(status);
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = a.description;
    text.append(name, hint);
    if (done && st.when) {
      const when = document.createElement('small');
      when.textContent = `Unlocked on ${new Date(st.when * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`;
      text.appendChild(when);
    }
    const progress = achProgress(a);
    if (progress && !done) {
      const bar = document.createElement('div');
      bar.className = 'hp-bar';
      const fill = document.createElement('span');
      fill.style.width = `${Math.max(0, Math.min(100, (progress.value / progress.target) * 100))}%`;
      bar.appendChild(fill);
      const label = document.createElement('small');
      label.textContent = progress.text;
      text.append(bar, label);
    }
    card.appendChild(text);
    // Obtenir / retirer : agit sur le vrai profil Steam, donc deux clics
    const label = done ? 'Unclaim' : 'Claim';
    const button = document.createElement('button');
    button.className = done ? 'ghost no-world' : 'run no-world';
    button.textContent = label;
    button.title = done ? 'Remove this achievement from your Steam profile' : 'Unlock this achievement on your Steam profile';
    button.disabled = !connected || !st;
    twoClicks(button, label, async () => {
      button.disabled = true;
      const answer = await api.order(`ach ${done ? 'clear' : 'set'} ${a.key}`);
      addLog(`Achievement: ${a.name}`, answer.text, answer.ok ? 'ok' : 'err');
      toast(answer.ok ? `${a.name}: ${done ? 'locked' : 'unlocked'}` : answer.text, answer.ok ? 'ok' : 'err');
      refreshAchievements();
    });
    card.appendChild(button);
    achList.appendChild(card);
  }
  loadAchIcons();
}

// Images des succès : une à la fois (Steam les charge parfois au 1er appel : on redemande au rafraîchissement)
const achIcons = {};            // "clé-obtenu" -> image
let achIconQueue = [];
let achIconBusy = false;
async function loadAchIcons() {
  if (achIconBusy) return;
  achIconBusy = true;
  while (achIconQueue.length) {
    const { key, done, img } = achIconQueue.shift();
    const id = `${key}-${done}`;
    if (!achIcons[id]) {
      const data = await api.achievementIcon(key, done);
      if (data) achIcons[id] = data;
    }
    if (achIcons[id] && img.isConnected) img.src = achIcons[id];
  }
  achIconBusy = false;
}

async function refreshAchievements() {
  if (!achievements) {
    const result = await api.achievementsList();
    if (!result.ok) { achMessage.textContent = result.text; return; }
    achievements = result.list;
  }
  if (state.state === 'offline') {
    achMessage.textContent = 'Start the game to see your achievements (the main menu is enough).';
    achState = {};
    achPatch.disabled = true;
    showAchievements();
    return;
  }
  const patchAnswer = await api.order('ach patch');
  achPatch.disabled = !patchAnswer.ok || patchAnswer.text === 'unsupported';
  achPatch.checked = patchAnswer.ok && patchAnswer.text === 'on';
  document.getElementById('ach-patch-hint').textContent = patchAnswer.ok && patchAnswer.text === 'unsupported'
    ? 'Not supported by this game version (see ScrapDeck.log).'
    : !patchAnswer.ok ? `Needs connector 0.16 or newer (${patchAnswer.text}).`
    : 'With file mods installed, the game stops counting achievements. Turn this on to count them again (remembered between launches).';
  const answer = await api.order(`ach get ${achievements.map((a) => a.key).join(' ')}`);
  if (!answer.ok) { achMessage.textContent = answer.text; showAchievements(); return; }
  achState = {};
  for (const part of answer.text.split(' ')) {
    const [key, value] = part.split('=');
    if (!value || value === '?') continue;
    const [done, when] = value.split(':');
    achState[key] = { done: done === '1', when: Number(when) || 0 };
  }
  const stats = new Map();
  for (const a of achievements) for (const g of a.goals) stats.set(g.stat, g.type);
  achStats = {};
  if (stats.size) {
    const statAnswer = await api.order(`ach stat ${[...stats].map(([stat, type]) => `${type}:${stat}`).join(' ')}`);
    if (statAnswer.ok) {
      for (const part of statAnswer.text.split(' ')) {
        const [stat, value] = part.split('=');
        if (value && value !== '?') achStats[stat] = Number(value);
      }
    }
  }
  achMessage.textContent = '';
  showAchievements();
}

achPatch.addEventListener('change', async () => {
  const wanted = achPatch.checked;
  achPatch.disabled = true;
  const answer = await api.order(`ach patch ${wanted ? 'on' : 'off'}`);
  achPatch.disabled = false;
  const ok = answer.ok && answer.text === (wanted ? 'on' : 'off');
  addLog('Achievements with modded files', ok ? (wanted ? 'on' : 'off') : answer.text, ok ? 'ok' : 'err');
  if (!ok) achPatch.checked = !wanted;
});
document.getElementById('ach-refresh').addEventListener('click', refreshAchievements);
document.getElementById('ach-filter').addEventListener('change', showAchievements);
document.querySelector('[data-screen="achievements"]').addEventListener('click', refreshAchievements);

// ---------------------------------------------------------------- Écran Materials (listes de matériaux)
// Des listes d'objets gardées dans la base de ScrapDeck. Pendant qu'une partie est chargée, le jeu dit
// toutes les 1,5 s combien on en a ("count" : inventaire + coffre ouvert). Une case par objet : « c'est bon ».
const matTabs = document.getElementById('mat-tabs');
const matItems = document.getElementById('mat-items');
const matMessage = document.getElementById('mat-message');
const matItemInput = document.getElementById('mat-item');
const matChips = document.getElementById('mat-chips');
let materials = [];            // listes (avec leurs objets)
let matCurrent = null;         // id de la liste affichée
let matCounts = {};            // uuid -> { inv, chest }
let matChestOpen = false;
let matPicked = null;          // { name, uuid } choisi dans la recherche
let matTimer = null;
let matSearchTimer = null;
const matIcons = {};           // uuid -> image (data URL), ou '' si pas d'image

const matList = () => materials.find((l) => l.id === matCurrent) || null;
const prettyItem = (name) => String(name).replace(/_/g, ' ');

function matNeed(item) {
  const c = matCounts[item.uuid];
  const have = c ? c.inv + c.chest : null;
  return { have, missing: have === null ? null : Math.max(0, item.quantity - have) };
}

async function loadMatIcons(uuids) {
  const wanted = uuids.filter((u) => matIcons[u] === undefined);
  if (!wanted.length) return;
  const icons = await api.itemIcons(wanted);
  for (const u of wanted) matIcons[u] = (icons && icons[u]) || '';
}

function showMaterials() {
  matTabs.replaceChildren();
  if (!materials.some((l) => l.id === matCurrent)) matCurrent = materials.length ? materials[0].id : null;
  for (const list of materials) {
    const tab = document.createElement('button');
    tab.className = `chip${list.id === matCurrent ? ' selected' : ''}`;
    tab.textContent = `${list.name} (${list.items.length})`;
    tab.addEventListener('click', () => { matCurrent = list.id; matCounts = {}; showMaterials(); refreshCounts(); });
    matTabs.appendChild(tab);
  }
  const list = matList();
  document.getElementById('mat-detail').hidden = !list;
  document.getElementById('mat-empty').hidden = Boolean(list);
  if (!list) return;
  const nameInput = document.getElementById('mat-name');
  if (document.activeElement !== nameInput) nameInput.value = list.name;
  const ready = state.state === 'ready';
  document.getElementById('mat-give').disabled = !ready || !list.items.length;
  // Ajouter un objet marche sans le jeu (liste des objets dans la base), sauf si cette liste est vide
  document.getElementById('mat-add').disabled = !ready && !itemCount.textContent;

  const done = list.items.filter((i) => i.checked || (matNeed(i).missing === 0)).length;
  document.getElementById('mat-summary').textContent = list.items.length
    ? `${done} / ${list.items.length} ready${ready ? (matChestOpen ? ' · counting your inventory + the container you look at' : ' · counting your inventory (look at a chest or open it to count it too)') : ''}`
    : 'Empty list';

  matItems.replaceChildren();
  for (const item of list.items) {
    const { have, missing } = matNeed(item);
    const c = matCounts[item.uuid];
    const card = document.createElement('div');
    card.className = `card mat-item${item.checked ? ' checked' : ''}`;
    if (matIcons[item.uuid]) {
      const img = document.createElement('img');
      img.src = matIcons[item.uuid];
      img.alt = '';
      card.appendChild(img);
    } else {
      const space = document.createElement('span');
      space.className = 'icon-space';
      card.appendChild(space);
    }
    const text = document.createElement('div');
    text.className = 'text';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = prettyItem(item.name);
    if (have !== null) {
      const badge = document.createElement('span');
      badge.className = `mod-status ${missing === 0 ? 'on' : 'warn'}`;
      badge.textContent = missing === 0 ? 'Enough' : `${missing} missing`;
      name.appendChild(badge);
    }
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = have === null ? (ready ? 'Counting…' : 'Load a world to count what you have')
      : `You have ${c.inv}${matChestOpen ? ` + ${c.chest} in the container` : ''}`;
    text.append(name, hint);
    const qty = document.createElement('input');
    qty.type = 'number';
    qty.min = '1';
    qty.max = '100000';
    qty.value = String(item.quantity);
    qty.title = 'How many you need';
    qty.addEventListener('change', async () => {
      materials = await api.materialsItemSet(list.id, { name: item.name, uuid: item.uuid, quantity: qty.value }, false);
      showMaterials();
    });
    const check = document.createElement('label');
    check.className = 'mat-check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = item.checked;
    box.addEventListener('change', async () => { materials = await api.materialsItemCheck(item.id, box.checked); showMaterials(); });
    check.append(box, 'Got it');
    const remove = document.createElement('button');
    remove.className = 'ghost small';
    remove.textContent = '×';
    remove.title = 'Remove from the list';
    remove.addEventListener('click', async () => { materials = await api.materialsItemRemove(item.id); showMaterials(); });
    card.append(text, qty, check, remove);
    matItems.appendChild(card);
  }
}

async function loadMaterials() {
  materials = await api.materialsList();
  await loadMatIcons([...new Set(materials.flatMap((l) => l.items.map((i) => i.uuid)))]);
  showMaterials();
}

// Combien on a de chaque objet de la liste affichée (inventaire + coffre ouvert)
async function refreshCounts() {
  const list = matList();
  if (!list || !list.items.length || state.state !== 'ready') { matCounts = {}; showMaterials(); return; }
  const uuids = list.items.map((i) => i.uuid);
  const counts = {};
  let chest = false;
  for (let i = 0; i < uuids.length; i += 100) {
    const answer = await api.order(`count ${uuids.slice(i, i + 100).join(' ')}`);
    if (!answer.ok) { matMessage.textContent = answer.text; return; }
    for (const part of answer.text.split(' ')) {
      const [key, value] = part.split('=');
      if (key === 'chest') { chest = chest || value === '1'; continue; }
      const [inv, inChest] = (value || '').split(':').map(Number);
      counts[key] = { inv: inv || 0, chest: inChest || 0 };
    }
  }
  if (matMessage.textContent && /count|command/i.test(matMessage.textContent)) matMessage.textContent = '';
  if (list.id !== matCurrent) return;
  matCounts = counts;
  matChestOpen = chest;
  showMaterials();
}

function watchMaterials() {
  clearInterval(matTimer);
  matTimer = null;
  if (!document.getElementById('screen-materials').classList.contains('active')) return;
  loadMaterials().then(refreshCounts);
  matTimer = setInterval(() => {
    if (!document.getElementById('screen-materials').classList.contains('active')) { clearInterval(matTimer); matTimer = null; return; }
    if (document.activeElement && document.activeElement.closest('#mat-items')) return;   // pendant qu'on change une quantité
    refreshCounts();
  }, 1500);
}
for (const button of document.querySelectorAll('.nav')) button.addEventListener('click', () => setTimeout(watchMaterials, 0));

// Recherche d'un objet à ajouter (comme l'écran Items)
async function searchMatItems() {
  const text = matItemInput.value.trim().replace(/\s+/g, '_');
  matChips.replaceChildren();
  matPicked = null;
  if (text.length < 2) return;
  const found = (await findItems(matItemInput.value.trim())).filter((f) => f.uuid);
  if (text !== matItemInput.value.trim().replace(/\s+/g, '_')) return;
  if (!found.length && state.state !== 'ready' && !itemCount.textContent) { matMessage.textContent = 'No item list yet: set the game folder in Settings, or load a world.'; return; }
  await loadMatIcons(found.map((f) => f.uuid));
  for (const item of found.slice(0, 30)) {
    const chip = document.createElement('button');
    chip.className = 'chip item-chip';
    if (matIcons[item.uuid]) {
      const img = document.createElement('img');
      img.src = matIcons[item.uuid];
      img.alt = '';
      chip.appendChild(img);
    }
    const label = document.createElement('span');
    label.textContent = item.title || prettyItem(item.name);
    chip.appendChild(label);
    chip.addEventListener('click', () => {
      matPicked = item;
      matItemInput.value = item.name;
      for (const other of matChips.children) other.classList.toggle('selected', other === chip);
      document.getElementById('mat-qty').focus();
    });
    matChips.appendChild(chip);
  }
  // Nom exact : déjà choisi
  matPicked = found.find((f) => f.name === text) || (found.length === 1 ? found[0] : null);
}

async function addMatItem() {
  const list = matList();
  if (!list) return;
  if (!matPicked) { matMessage.textContent = 'Pick an item in the list below the search first.'; return; }
  const quantity = Math.max(1, Math.min(100000, parseInt(document.getElementById('mat-qty').value, 10) || 1));
  materials = await api.materialsItemSet(list.id, { name: matPicked.name, uuid: matPicked.uuid, quantity }, true);
  matMessage.textContent = `Added ${quantity} x ${prettyItem(matPicked.name)}`;
  matItemInput.value = '';
  matChips.replaceChildren();
  matPicked = null;
  document.getElementById('mat-qty').value = '1';
  showMaterials();
  refreshCounts();
  matItemInput.focus();
}

matItemInput.addEventListener('input', () => { clearTimeout(matSearchTimer); matSearchTimer = setTimeout(searchMatItems, 250); });
matItemInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') addMatItem(); });
document.getElementById('mat-qty').addEventListener('keydown', (e) => { if (e.key === 'Enter') addMatItem(); });
document.getElementById('mat-add').addEventListener('click', addMatItem);

document.getElementById('mat-new').addEventListener('click', async () => {
  const input = document.getElementById('mat-new-name');
  const result = await api.materialsAdd(input.value);
  materials = result.lists;
  matCurrent = result.id;
  matCounts = {};
  input.value = '';
  showMaterials();
  matItemInput.focus();
});
document.getElementById('mat-new-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') document.getElementById('mat-new').click(); });
document.getElementById('mat-name').addEventListener('change', async (e) => {
  if (matCurrent !== null) { materials = await api.materialsRename(matCurrent, e.target.value); showMaterials(); }
});
document.getElementById('mat-uncheck').addEventListener('click', async () => {
  if (matCurrent !== null) { materials = await api.materialsUncheck(matCurrent); showMaterials(); }
});
twoClicks(document.getElementById('mat-delete'), 'Delete list', async () => {
  const list = matList();
  if (!list) return;
  materials = await api.materialsDelete(list.id);
  addLog('Materials', `List "${list.name}" deleted`, 'info');
  matCurrent = null;
  showMaterials();
});

// Se donner ce qui manque (objets pas encore cochés)
document.getElementById('mat-give').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  const list = matList();
  if (!list) return;
  await refreshCounts();
  const todo = list.items.filter((i) => !i.checked && matNeed(i).missing > 0);
  if (!todo.length) { matMessage.textContent = 'Nothing is missing.'; return; }
  button.disabled = true;
  let given = 0;
  const errors = [];
  for (const item of todo) {
    const answer = await api.order(`give ${item.uuid} ${matNeed(item).missing}`);
    if (answer.ok) given += 1; else errors.push(`${prettyItem(item.name)}: ${answer.text}`);
  }
  button.disabled = state.state !== 'ready';
  const text = `Gave ${given} missing item${given > 1 ? 's' : ''}${errors.length ? ` (${errors.length} failed: ${errors.join('; ')})` : ''}`;
  matMessage.textContent = text;
  addLog(`Materials: ${list.name}`, text, errors.length ? 'err' : 'ok');
  refreshCounts();
});

// ---------------------------------------------------------------- Écran Blueprints
// Les créations enregistrées du joueur (lues dans le dossier User du jeu). Renommer / décrire, mettre de
// côté (dans le dossier de ScrapDeck, récupérable), créer une liste de matériaux, faire apparaître sur le Lift.
const bpGrid = document.getElementById('bp-grid');
const bpMessage = document.getElementById('bp-message');
let bpItems = [];
let bpTrash = [];
let bpOpen = null;              // blueprint affiché dans la fenêtre
const bpIconCache = {};

function bpDate(ms) {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

async function bpIcon(item, img) {
  if (!item.hasIcon) return;
  if (bpIconCache[item.id] === undefined) bpIconCache[item.id] = await api.blueprintIcon(item.id);
  if (bpIconCache[item.id] && img.isConnected) img.src = bpIconCache[item.id];
}

function showBlueprints() {
  const query = document.getElementById('bp-search').value.trim().toLowerCase();
  const source = document.getElementById('bp-source').value;
  const shown = bpItems.filter((b) => (source === 'all' || b.source === source)
    && (!query || b.name.toLowerCase().includes(query) || b.description.toLowerCase().includes(query)));
  document.getElementById('bp-summary').textContent = `${shown.length} / ${bpItems.length} blueprints`;
  bpGrid.replaceChildren();
  // Les images se chargent au fur et à mesure qu'elles deviennent visibles
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      const item = bpItems.find((b) => b.id === entry.target.dataset.id);
      if (item) bpIcon(item, entry.target.querySelector('img'));
    }
  });
  for (const item of shown) {
    const card = document.createElement('button');
    card.className = 'bp-card';
    card.dataset.id = item.id;
    card.title = item.description || item.name;
    const img = document.createElement('img');
    img.alt = '';
    if (!item.hasIcon) img.className = 'bp-noicon';
    const name = document.createElement('span');
    name.className = 'bp-name';
    name.textContent = item.name;
    const date = document.createElement('small');
    date.textContent = `${bpDate(item.modified)}${item.source === 'workshop' ? ' · Workshop' : item.published ? ' · published' : ''}`;
    card.append(img, name, date);
    card.addEventListener('click', () => openBlueprint(item));
    bpGrid.appendChild(card);
    observer.observe(card);
  }
  const trash = document.getElementById('bp-trash');
  trash.replaceChildren();
  document.getElementById('bp-trash-title').hidden = !bpTrash.length;
  for (const entry of bpTrash) {
    const row = document.createElement('div');
    row.className = 'card';
    const text = document.createElement('div');
    text.className = 'text';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = entry.name;
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.textContent = `Set aside on ${bpDate(entry.trashedAt)}`;
    text.append(name, hint);
    const restore = document.createElement('button');
    restore.className = 'ghost no-world';
    restore.textContent = 'Restore';
    restore.addEventListener('click', async () => {
      const result = await api.blueprintRestore(entry.entry);
      addLog('Blueprints', result.text, result.ok ? 'ok' : 'err');
      bpMessage.textContent = result.text;
      loadBlueprints();
    });
    row.append(text, restore);
    trash.appendChild(row);
  }
}

async function loadBlueprints() {
  const result = await api.blueprintsList();
  if (!result.ok) { bpMessage.textContent = result.text; bpItems = []; bpTrash = []; showBlueprints(); return; }
  bpItems = result.items;
  bpTrash = result.trash || [];
  showBlueprints();
}

async function openBlueprint(item) {
  bpOpen = item;
  const modal = document.getElementById('bp-modal');
  document.getElementById('bp-modal-name').value = item.name;
  document.getElementById('bp-modal-desc').value = item.description;
  document.getElementById('bp-modal-meta').textContent = item.readOnly
    ? `Workshop subscription (managed by Steam: read only) · ${(item.size / 1024).toFixed(0)} KB`
    : `Saved on ${bpDate(item.modified)} · ${(item.size / 1024).toFixed(0)} KB${item.published ? ' · published on the Workshop' : ''}`;
  for (const id of ['bp-modal-name', 'bp-modal-desc']) document.getElementById(id).disabled = Boolean(item.readOnly);
  for (const id of ['bp-modal-save', 'bp-modal-trash', 'bp-modal-icon-set']) document.getElementById(id).hidden = Boolean(item.readOnly);
  document.getElementById('bp-modal-icon-reset').hidden = !item.customIcon;
  const icon = document.getElementById('bp-modal-icon');
  icon.removeAttribute('src');
  bpIcon(item, icon);
  document.getElementById('bp-modal-counts').textContent = 'Counting parts…';
  document.getElementById('bp-modal-items').replaceChildren();
  document.getElementById('bp-modal-message').textContent = '';
  document.getElementById('bp-modal-spawn').disabled = state.state !== 'ready' || role.kind === 'guest';
  document.getElementById('bp-modal-spawn').title = role.kind === 'guest' ? 'Only the host can spawn blueprints'
    : state.state !== 'ready' ? 'Load a world first' : 'Work in progress. Aim at the ground (or at your Lift) in game, then click';
  modal.hidden = false;
  const m = await api.blueprintMaterials(item.id);
  if (bpOpen !== item) return;
  if (!m.ok) { document.getElementById('bp-modal-counts').textContent = m.text; return; }
  document.getElementById('bp-modal-counts').textContent =
    `${m.blocks} blocks, ${m.parts} parts, ${m.joints} bearings / pistons · ${m.bodies} bod${m.bodies > 1 ? 'ies' : 'y'} · ${m.items.length} kinds of items`;
  const chips = document.getElementById('bp-modal-items');
  for (const it of m.items) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = `${it.quantity} × ${it.title}`;
    chips.appendChild(chip);
  }
}

function closeBlueprint() {
  document.getElementById('bp-modal').hidden = true;
  bpOpen = null;
}

document.getElementById('bp-modal-close').addEventListener('click', closeBlueprint);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.getElementById('bp-modal').hidden) closeBlueprint(); });
document.getElementById('bp-modal-save').addEventListener('click', async () => {
  if (!bpOpen) return;
  const result = await api.blueprintEdit(bpOpen.id, {
    name: document.getElementById('bp-modal-name').value, description: document.getElementById('bp-modal-desc').value,
  });
  document.getElementById('bp-modal-message').textContent = result.ok ? `${result.text}. The game shows it after reopening the Lift menu.` : result.text;
  addLog('Blueprints', result.text, result.ok ? 'ok' : 'err');
  if (result.ok) loadBlueprints();
});
twoClicks(document.getElementById('bp-modal-trash'), 'Set aside', async () => {
  if (!bpOpen) return;
  const result = await api.blueprintTrash(bpOpen.id);
  addLog('Blueprints', result.text, result.ok ? 'ok' : 'err');
  bpMessage.textContent = result.text;
  if (result.ok) { closeBlueprint(); loadBlueprints(); } else document.getElementById('bp-modal-message').textContent = result.text;
});
document.getElementById('bp-modal-list').addEventListener('click', async () => {
  if (!bpOpen) return;
  const result = await api.blueprintToList(bpOpen.id, document.getElementById('bp-modal-name').value);
  document.getElementById('bp-modal-message').textContent = result.ok ? `${result.text}: see the Materials tab.` : result.text;
  addLog('Blueprints', result.ok ? `Materials list "${bpOpen.name}": ${result.text}` : result.text, result.ok ? 'ok' : 'err');
  if (result.ok) matCurrent = result.id;
});
document.getElementById('bp-modal-spawn').addEventListener('click', async (e) => {
  if (!bpOpen) return;
  const button = e.currentTarget;
  button.disabled = true;
  document.getElementById('bp-modal-message').textContent = 'Spawning…';
  const answer = await api.blueprintSpawn(bpOpen.id, Number(document.getElementById('bp-modal-rotation').value));
  button.disabled = state.state !== 'ready';
  document.getElementById('bp-modal-message').textContent = answer.text;
  addLog(`Spawn ${bpOpen.name}`, answer.text, answer.ok ? 'ok' : 'err');
});
// Image choisie par l'utilisateur
async function changeBpIcon(reset) {
  if (!bpOpen) return;
  const result = reset ? await api.blueprintIconReset(bpOpen.id) : await api.blueprintIconSet(bpOpen.id);
  if (!result.text) return;   // choix annulé
  document.getElementById('bp-modal-message').textContent = result.text;
  addLog('Blueprints', `${bpOpen.name}: ${result.text}`, result.ok ? 'ok' : 'err');
  if (!result.ok) return;
  delete bpIconCache[bpOpen.id];
  bpOpen.customIcon = !reset;
  bpOpen.hasIcon = true;
  document.getElementById('bp-modal-icon-reset').hidden = reset;
  bpIcon(bpOpen, document.getElementById('bp-modal-icon'));
  showBlueprints();
}
document.getElementById('bp-modal-icon-set').addEventListener('click', () => changeBpIcon(false));
document.getElementById('bp-modal-icon-reset').addEventListener('click', () => changeBpIcon(true));
document.getElementById('bp-search').addEventListener('input', showBlueprints);
document.getElementById('bp-source').addEventListener('change', showBlueprints);
document.getElementById('bp-refresh').addEventListener('click', loadBlueprints);
document.querySelector('[data-screen="blueprints"]').addEventListener('click', () => { if (!bpItems.length) loadBlueprints(); });

// ---------------------------------------------------------------- Copie en miroir (écran Blueprints)
document.getElementById('bp-modal-mirror').addEventListener('click', async () => {
  if (!bpOpen) return;
  const result = await api.blueprintMirror(bpOpen.id, Number(document.getElementById('bp-modal-axis').value));
  document.getElementById('bp-modal-message').textContent = result.text;
  addLog('Blueprints', result.text, result.ok ? 'ok' : 'err');
  if (result.ok) loadBlueprints();
});
