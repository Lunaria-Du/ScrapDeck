// SPDX-License-Identifier: GPL-3.0-or-later
// Traduit une touche (ou un bouton de souris) du navigateur en raccourci pour le connecteur.
// Un raccourci = { mods, vk, label }
//   mods : 1 = Ctrl, 2 = Shift, 4 = Alt (on additionne)
//   vk   : code Windows de la touche ("virtual key"), celui que le jeu voit
window.KEYS = (() => {
  // Touches reconnues par leur position sur le clavier (event.code)
  const BY_CODE = {
    Space: [32, 'Space'], Enter: [13, 'Enter'], Tab: [9, 'Tab'], Backspace: [8, 'Backspace'],
    Insert: [45, 'Insert'], Delete: [46, 'Delete'], Home: [36, 'Home'], End: [35, 'End'],
    PageUp: [33, 'PageUp'], PageDown: [34, 'PageDown'],
    ArrowLeft: [37, 'Left'], ArrowUp: [38, 'Up'], ArrowRight: [39, 'Right'], ArrowDown: [40, 'Down'],
    NumpadMultiply: [106, 'Num *'], NumpadAdd: [107, 'Num +'], NumpadSubtract: [109, 'Num -'],
    NumpadDecimal: [110, 'Num .'], NumpadDivide: [111, 'Num /'],
    Pause: [19, 'Pause'], ScrollLock: [145, 'ScrollLock'],
  };
  for (let i = 1; i <= 24; i++) BY_CODE[`F${i}`] = [111 + i, `F${i}`];
  for (let i = 0; i <= 9; i++) {
    BY_CODE[`Digit${i}`] = [48 + i, String(i)];
    BY_CODE[`Numpad${i}`] = [96 + i, `Num ${i}`];
  }
  const MODIFIERS = ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta'];
  const MOUSE = { 1: [4, 'Mouse middle'], 3: [5, 'Mouse back'], 4: [6, 'Mouse forward'] };

  function withMods(event, vk, name) {
    const mods = (event.ctrlKey ? 1 : 0) | (event.shiftKey ? 2 : 0) | (event.altKey ? 4 : 0);
    const label = [event.ctrlKey && 'Ctrl', event.shiftKey && 'Shift', event.altKey && 'Alt', name]
      .filter(Boolean).join('+');
    return { mods, vk, label };
  }

  // Renvoie un raccourci, 'modifier' (Ctrl/Shift/Alt seul), ou null (touche non gérée)
  function fromKeyboard(event) {
    if (MODIFIERS.includes(event.key)) return 'modifier';
    // Les lettres : on prend le caractère tapé, pour respecter AZERTY / QWERTY
    if (/^[a-zA-Z]$/.test(event.key)) {
      const letter = event.key.toUpperCase();
      return withMods(event, letter.charCodeAt(0), letter);
    }
    const known = BY_CODE[event.code];
    return known ? withMods(event, known[0], known[1]) : null;
  }

  // Boutons de souris acceptés : milieu, précédent, suivant (pas gauche ni droit)
  function fromMouse(event) {
    const known = MOUSE[event.button];
    return known ? withMods(event, known[0], known[1]) : null;
  }

  return { fromKeyboard, fromMouse };
})();
