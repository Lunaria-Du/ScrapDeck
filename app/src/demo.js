// SPDX-License-Identifier: GPL-3.0-or-later
// Mode démo : un faux jeu, pour montrer et tester l'interface sans lancer Scrap Mechanic.
// Il a la même forme que Connector (start, stop, send, événement 'status').
const { EventEmitter } = require('events');

const TOGGLES = { ragdoll: 'Ragdoll', invulnerable: 'Invulnerable', noaggro: 'No aggro', creative: 'Creative inventory', bulkpaint: 'Bulk paint' };
const ITEMS = ['component_kit', 'metal_block_level_1', 'metal_block_level_2', 'wood_block_level_1',
  'circuit_board', 'gas_engine', 'scrap_metal_block', 'spudgun', 'glass_block'];
const SIMPLE = { heal: 'Healed 25 HP', revive: 'Revived', mark: 'Position marked (120, -340, 12)',
  recall: 'Teleported to the marked position', tp: 'Teleported' };

class DemoConnector extends EventEmitter {
  constructor() {
    super();
    this.status = { state: 'offline', version: null };
    this.toggles = {};
    this.timer = null;
  }

  start() {
    // Fait semblant de trouver le jeu au bout d'une seconde
    this.timer = setTimeout(() => {
      this.status = { state: 'ready', version: 'demo' };
      this.emit('status', this.status);
    }, 1000);
  }

  stop() {
    clearTimeout(this.timer);
  }

  answer(order) {
    const [name, ...args] = String(order).trim().split(/\s+/);
    if (name === 'hotkeys') return [true, 'hotkeys ignored in demo mode'];
    // Mode invité : le faux jeu est hébergé par nous ; "Friend" a ScrapDeck
    if (name === 'role') return [true, 'host'];
    if (name === 'guests') {
      if (args[0] === 'set') {
        this.friendLevel = 'ask';
        for (const entry of args.slice(1)) {
          const [who, level] = entry.split('=');
          if (decodeURIComponent(who) === 'Friend') this.friendLevel = level;
        }
      }
      return [true, `2|Friend|${this.friendLevel || 'ask'}`];
    }
    if (name === 'state') return [true, Object.keys(TOGGLES).map((id) => `${id}=${this.toggles[id] ? 1 : 0}`).join(' ')];
    if (TOGGLES[name]) {
      this.toggles[name] = args[0] ? args[0] === 'on' : !this.toggles[name];
      return [true, `${TOGGLES[name]} ${this.toggles[name] ? 'on' : 'off'}`];
    }
    if (name === 'where') {
      // Une position au hasard autour de la ferme de départ
      const r = () => (Math.random() * 400 - 200).toFixed(2);
      return [true, `${r()} ${r()} ${(10 + Math.random() * 20).toFixed(2)} 0.5 0 1`];
    }
    if (SIMPLE[name]) return [true, SIMPLE[name]];
    // Succès : quelques-uns obtenus, des statistiques à moitié
    if (name === 'ach') {
      this.ach = this.ach || { save_the_babywoc: '1:1731500000', destroy_haybots: '1:1730000000', eat_pizzaburger: '1:1731000000' };
      if (args[0] === 'patch') { if (args[1]) this.achPatch = args[1] === 'on'; return [true, this.achPatch ? 'on' : 'off']; }
      if (args[0] === 'get') return [true, args.slice(1).map((k) => `${k}=${this.ach[k] || 0}`).join(' ')];
      if (args[0] === 'stat') return [true, args.slice(1).map((s) => `${s.slice(2)}=${s.startsWith('f:') ? '1234.50' : (s.length % 7) * 9}`).join(' ')];
      if (args[0] === 'set') { this.ach[args[1]] = `1:${Math.floor(Date.now() / 1000)}`; return [true, `${args[1]} unlocked`]; }
      if (args[0] === 'clear') { delete this.ach[args[1]]; return [true, `${args[1]} locked`]; }
    }
    // Listes de matériaux : un peu de chaque objet, un coffre ouvert
    if (name === 'count') return [true, ['chest=1', ...args.map((u, i) => `${u}=${(i * 7) % 20}:${i % 3 ? 5 : 0}`)].join(' ')];
    if (name === 'blueprint') return [true, 'Spawned on your Lift (2 bodies)'];
    if (name === 'perk') return [true, `Perk given: ${args[0] || 'all'}`];
    if (name === 'spawn') return [true, `Spawned 1 x ${args[0]}`];
    if (name === 'tpw') return [true, 'Teleported (open ground 12 m from the center)'];
    if (name === 'paint') return [true, `Painted 42 ${args[0] === 'all' ? 'blocks and parts' : 'blocks'}`];
    if (name === 'activate') return [true, 'Activated: Keycard reader'];
    if (name === 'copy') return [true, 'Gave 1 x Wood Block'];
    if (name === 'indestructible') return [true, 'Creation is now indestructible (3 bodies)'];
    if (name === 'waypoints') {
      return [true, '1;Beacons|Beacon #1|120.0|-40.0|14.0|180;Growlabs|Growlab #1|-900.0|1200.0|20.0|1500;'
        + 'Warehouses|Warehouse (2 floors) #1|700.0|300.0|12.0|760;Warehouses|Warehouse (3 floors) #1|-1500.0|-200.0|8.0|1510;'
        + 'Misc|Hideout|1400.0|-600.0|20.0|1530;Packing stations|Vegetable Packing Station|-300.0|900.0|15.0|950;'
        + 'Side quests|Home is Where the Woc Is|200.0|150.0|6.0|250'];
    }
    if (name === 'items') return [true, ITEMS.filter((item) => item.includes(args[0] || '')).join(' ')];
    if (name === 'give') {
      const found = ITEMS.filter((item) => item.includes(args[0] || ''));
      if (found.length !== 1 && !ITEMS.includes(args[0])) {
        return [false, found.length ? `Several items match '${args[0]}': ${found.join(', ')}` : `No item matches '${args[0]}'`];
      }
      return [true, `Gave ${args[1] || 1} x ${ITEMS.includes(args[0]) ? args[0] : found[0]}`];
    }
    // Multijoueur : un ami fictif, parfois à terre
    if (name === 'players') {
      this.friendHp = this.friendHp === undefined ? 35 : this.friendHp;
      return [true, `1|You|1|1|main|0|92|100|0|host|1;2|Friend|0|1|main|240|${this.friendHp}|100|${this.friendDowned ? 1 : 0}|${this.friendLevel || 'ask'}|0;`
        + '3|Builder42|0|7|other|-1|100|100|0||0'];
    }
    if (name === 'regroup') return [true, 'Brought 2 players to you'];
    if (name === 'player') {
      const who = { 1: 'You', 2: 'Friend', 3: 'Builder42' }[args[1]] || 'Player';
      if (args[0] === 'heal') { if (args[1] === '2') this.friendHp = 100; return [true, `${who} was healed`]; }
      if (args[0] === 'revive') return this.friendDowned && args[1] === '2' ? (this.friendDowned = false, [true, `${who} was revived`]) : [false, `${who} is not downed`];
      if (args[0] === 'tpto') return [true, `Teleported to ${who}`];
      if (args[0] === 'perk') return [true, `${who}: Perks given: Bonus health (+25 max HP), Hammer speed, Fall protection, High jump`];
      if (args[0] === 'tphere') { if (args[1] === '2') this.friendDowned = true; return [true, `${who} was brought to you`]; }
      if (args[0] === 'bags') return [true, `Brought 1 death bag (to ${args[2] === 'here' ? 'you' : who})`];
      if (args[0] === 'give') return [true, `Gave ${args[3] || 1} x ${args[2]} to ${who}`];
    }
    return [false, `unknown command: ${name}`];
  }

  send(order) {
    return new Promise((resolve) => {
      setTimeout(() => {
        const [ok, text] = this.answer(order);
        resolve({ ok, text });
      }, 120);
    });
  }
}

module.exports = { DemoConnector };
