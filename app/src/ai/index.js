// SPDX-License-Identifier: GPL-3.0-or-later
// Module IA de ScrapDeck : diagnostic des problèmes à partir des journaux.
// Module détachable : rien d'autre dans l'application n'en dépend. Pour l'enlever, supprimer
// le dossier src/ai : l'application démarre alors sans la partie IA (voir main.js).
const { buildContext } = require('./context');
const { listModels, generateJson, AiError } = require('./gemini');

const MAX_ATTEMPTS = 4;   // nombre de modèles essayés au plus

const SYSTEM = `You are the troubleshooting assistant of ScrapDeck, a toolkit for the game Scrap Mechanic.
How ScrapDeck works:
- A "connector" (ScrapDeck.dll) is loaded by the game through "SM Mod Loader" (a proxy vcruntime140_1.dll in the game's Release folder, with the real one renamed vcruntime140_1_orig.dll). The loader loads every DLL in Release/DLLModules.
- The connector loads Lua files from Release/DLLModules/ScrapDeck into the Survival game script when a world loads, then listens on 127.0.0.1:38799 for orders from the ScrapDeck app. Its log is ScrapDeck.log (rewritten at each game start).
- Normal connector log: "hook lua_pcall: ok", "net: listening on 127.0.0.1:38799", then when a world loads "SurvivalGame found", "loading ScrapDeck/...", "Lua files loaded", "remote: first server_onFixedUpdate".
- The game may run on Linux through Steam Proton. Only the host of a multiplayer game can use the connector.
- "Achievement Event will not be processed core files modified" and the Lua tracebacks right after it are caused by file mods of the game and are NOT a ScrapDeck problem, unless the user asks about them.
- Terrain asset errors and effect warnings are normal game noise.
Your job: find the most likely cause of the problem described in the trigger, from the logs. Be concrete and short, use plain words for a non-expert. Actions must be things the user can do (restart the game, check a file is present, reinstall a file, load a world...). If the logs show no problem, say so. Never invent log lines.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    status: { type: 'STRING', enum: ['problem', 'no_problem', 'unsure'] },
    summary: { type: 'STRING', description: 'One sentence: what is wrong (or that all is fine).' },
    cause: { type: 'STRING', description: 'One or two sentences: why, quoting the key log line if any.' },
    actions: { type: 'ARRAY', items: { type: 'STRING' }, description: '0 to 3 short actions to try, most useful first.' },
  },
  required: ['status', 'summary', 'cause', 'actions'],
};

// Réponse de démonstration (mode démo sans clé), pour montrer l'interface
const DEMO_ANSWER = {
  status: 'problem',
  summary: 'Demo: the connector was not loaded by the game.',
  cause: 'Demo: the mod loader log does not list ScrapDeck.dll, so the game never started the connector.',
  actions: ['Check that ScrapDeck.dll is in Release/DLLModules', 'Restart Scrap Mechanic'],
};

class Diagnoser {
  constructor() {
    this.model = null;     // dernier modèle qui a répondu (essayé en premier la fois suivante)
    this.busy = false;
  }

  // Essaie les modèles un par un jusqu'à ce que l'un réponde.
  // Si l'utilisateur a choisi un modèle dans les réglages, seulement celui-là.
  async ask(key, chosenModel, systemText, userText, schema) {
    let candidates;
    if (chosenModel) {
      candidates = [chosenModel];
    } else {
      candidates = await listModels(key);
      if (this.model && candidates.includes(this.model)) {
        candidates = [this.model, ...candidates.filter((m) => m !== this.model)];
      }
    }
    const failures = [];
    for (const model of candidates.slice(0, MAX_ATTEMPTS)) {
      try {
        const answer = await generateJson(key, model, systemText, userText, schema);
        this.model = model;
        return { model, answer, failures };
      } catch (error) {
        if (!(error instanceof AiError) || !error.retry) throw error;
        failures.push(`${model}: ${error.message}`);
        console.log(`AI model ${model} failed, trying the next one: ${error.message}`);
      }
    }
    throw new AiError(`No AI model answered. ${failures.join(' | ')}`);
  }

  // options : { key, model, gameDir, state, recentLog, trigger }
  // Renvoie { ok, model, trigger, status, summary, cause, actions } ou { ok: false, text }
  async diagnose(options) {
    if (this.busy) return { ok: false, text: 'A diagnosis is already running' };
    if (!options.key) {
      if (options.state.demo) return { ok: true, model: 'demo', trigger: options.trigger, ...DEMO_ANSWER };
      return { ok: false, text: 'No AI key: add one in Settings' };
    }
    this.busy = true;
    try {
      const { model, answer } = await this.ask(options.key, options.model, SYSTEM, buildContext(options), SCHEMA);
      return {
        ok: true,
        model,
        trigger: options.trigger,
        status: String(answer.status || 'unsure'),
        summary: String(answer.summary || ''),
        cause: String(answer.cause || ''),
        actions: Array.isArray(answer.actions) ? answer.actions.slice(0, 3).map(String) : [],
      };
    } catch (error) {
      if (!(error instanceof AiError)) console.error(error);
      return { ok: false, text: error instanceof AiError ? error.message : `AI failed: ${error.message}` };
    } finally {
      this.busy = false;
    }
  }

  // Vérifie une clé avec un tout petit appel. Renvoie { ok, model, text }
  async testKey(key, chosenModel) {
    try {
      const { model, answer, failures } = await this.ask(key, chosenModel, 'Reply with the JSON {"ok": true}.', 'Test',
        { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' } }, required: ['ok'] });
      if (answer.ok !== true) return { ok: false, model, text: 'The AI answered, but not as expected' };
      const skipped = failures.length ? ` (${failures.length} busy model${failures.length > 1 ? 's' : ''} skipped)` : '';
      return { ok: true, model, text: `Key works (model ${model})${skipped}` };
    } catch (error) {
      if (!(error instanceof AiError)) console.error(error);
      return { ok: false, text: error instanceof AiError ? error.message : `AI failed: ${error.message}` };
    }
  }

  // À appeler quand la clé change
  reset() {
    this.model = null;
  }
}

module.exports = { Diagnoser, buildContext };
