// SPDX-License-Identifier: GPL-3.0-or-later
// Liaison avec le connecteur ScrapDeck qui tourne dans le jeu.
// Protocole : texte, une ligne par message (voir connector/README.md).
//   envoi   : "<id> <commande> [arguments...]"
//   réponse : "<id> ok <texte>"  ou  "<id> err <texte>"
const net = require('net');
const { EventEmitter } = require('events');

const HOST = '127.0.0.1';
const PORT = 38799;
const RETRY_MS = 2000;      // délai entre deux essais de connexion
const PING_MS = 1500;       // délai entre deux "ping" (pour savoir si une partie est chargée)
const ANSWER_TIMEOUT_MS = 15000;   // certains ordres attendent que le jeu charge une zone

class Connector extends EventEmitter {
  // options.token : le jeton de sécurité, donné au connecteur dès la connexion (ordre « auth », connecteur 0.19)
  constructor(options = {}) {
    super();
    this.token = options.token || null;
    this.socket = null;
    this.buffer = '';
    this.nextId = 1;
    this.pending = new Map();   // id -> { resolve, timer }
    this.status = { state: 'offline', version: null };
    this.stopped = false;
    this.retryTimer = null;
    this.pingTimer = null;
  }

  // Lance la connexion automatique (et la reconnexion si le jeu se ferme)
  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    if (this.socket) this.socket.destroy();
  }

  setStatus(state, version) {
    if (this.status.state === state && this.status.version === version) return;
    this.status = { state, version };
    this.emit('status', this.status);
  }

  connect() {
    if (this.stopped) return;
    const socket = net.createConnection({ host: HOST, port: PORT });
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.setNoDelay(true);

    socket.on('connect', () => {
      this.buffer = '';
      if (this.token) {
        // En premier, avant tout autre ordre. Un connecteur plus ancien répond « err » : on continue quand même.
        this.raw(`auth ${this.token}`).then((answer) => {
          if (!answer.ok && /token/i.test(answer.text)) this.emit('auth-failed', answer.text);
        });
      }
      this.ping();
      this.pingTimer = setInterval(() => this.ping(), PING_MS);
    });

    socket.on('data', (text) => {
      this.buffer += text;
      let end;
      while ((end = this.buffer.indexOf('\n')) >= 0) {
        this.onLine(this.buffer.slice(0, end).trim());
        this.buffer = this.buffer.slice(end + 1);
      }
    });

    socket.on('error', () => {});   // 'close' suit toujours : c'est lui qui gère
    socket.on('close', () => {
      clearInterval(this.pingTimer);
      this.socket = null;
      for (const [id, wait] of this.pending) {
        clearTimeout(wait.timer);
        wait.resolve({ ok: false, text: 'Connection to the game was lost' });
        this.pending.delete(id);
      }
      this.setStatus('offline', null);
      if (!this.stopped) this.retryTimer = setTimeout(() => this.connect(), RETRY_MS);
    });
  }

  onLine(line) {
    // Événement venu du jeu (pas une réponse) : un raccourci clavier a lancé une fonction
    if (line.startsWith('*')) {
      const event = /^\*(\S+) (ok|err) ?(.*)$/.exec(line);
      if (event) this.emit('event', { order: event[1], ok: event[2] === 'ok', text: event[3] });
      return;
    }
    const match = /^(\S+) (ok|err) ?(.*)$/.exec(line);
    if (!match) return;
    const wait = this.pending.get(match[1]);
    if (!wait) return;
    clearTimeout(wait.timer);
    this.pending.delete(match[1]);
    wait.resolve({ ok: match[2] === 'ok', text: match[3] });
  }

  // Demande au connecteur s'il est là et si une partie est chargée
  async ping() {
    const answer = await this.raw('ping');
    if (!answer.ok) return;
    const version = (/connector=(\S+)/.exec(answer.text) || [])[1] || null;
    const inWorld = /world=yes/.test(answer.text);
    this.setStatus(inWorld ? 'ready' : 'menu', version);
  }

  raw(order) {
    return new Promise((resolve) => {
      if (!this.socket || this.socket.connecting) {
        resolve({ ok: false, text: 'Not connected to the game' });
        return;
      }
      const id = String(this.nextId++);
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, text: 'The game did not answer' });
      }, ANSWER_TIMEOUT_MS);
      this.pending.set(id, { resolve, timer });
      this.socket.write(`${id} ${order}\n`);
    });
  }

  // Envoie un ordre (ex. "ragdoll"). Renvoie toujours { ok, text }, jamais d'exception.
  send(order) {
    return this.raw(String(order).replace(/[\r\n]+/g, ' ').trim());
  }
}

module.exports = { Connector, HOST, PORT };
