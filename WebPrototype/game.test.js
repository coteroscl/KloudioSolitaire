// Regression tests for the two web-prototype bugs fixed Dec 2026:
//  1. Completed foundation sequences must clear and the pile be reused,
//     so the game can actually be won.
//  2. The winnable deal must put the 4 Aces in the tableaus, not bury
//     them face-down in the reserves.
// Run: node WebPrototype/game.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Minimal DOM stub so game.js can load outside a browser.
const el = () => ({
    classList: { add() {}, remove() {}, toggle() {} },
    style: {}, dataset: {}, textContent: '', innerHTML: '',
    disabled: false, value: '', title: '',
    appendChild() {}, addEventListener() {}, querySelectorAll: () => [],
});
const sandbox = {
    console, setTimeout: () => {},
    document: {
        getElementById: (id) => (id === 'theme-selector' ? null : el()),
        querySelectorAll: () => [],
        createElement: el,
        body: el(),
    },
};
vm.createContext(sandbox);
const src = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
vm.runInContext(src + '\n;globalThis.__game = game; globalThis.__makeCard = makeCard;', sandbox);
const game = sandbox.__game;
const makeCard = sandbox.__makeCard;
const seq = (suit, ranks) => ranks.map(r => ({ ...makeCard(suit, r, true) }));
const UP = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const DOWN = [...UP].reverse();

// --- Bug 2: winnable deal places the Aces in the tableaus ---
game.startNewGame(42);
const tableauCards = game.tableaus.flat();
assert.strictEqual(tableauCards.length, 12, 'tableaus hold 12 cards');
assert.strictEqual(tableauCards.filter(c => c.rank === 'A').length, 4,
    'all 4 dealt Aces are in the tableaus');
assert.ok(tableauCards.every(c => c.faceUp), 'tableau cards are face up');
assert.strictEqual(game.reserves.flat().length, 40, 'reserves hold 40 cards');
assert.strictEqual(game.reserves.flat().filter(c => c.rank === 'A').length, 0,
    'no Aces buried in the reserves');
assert.strictEqual(game.stockpile.length, 52, 'stockpile holds the remaining 52');
console.log('ok - winnable deal: 4 Aces face-up in tableaus, none in reserves');

// --- Bug 1a: a completed central sequence clears and the pile is reused ---
game.startNewGame(42);
game.centralFoundation = seq('hearts', UP.slice(0, 12)); // A..Q
game.tableaus[0] = seq('hearts', ['K']);
game.moveCards([game.tableaus[0][0]], 0, 'tableau', 0, 'ace');
assert.strictEqual(game.centralFoundation.length, 0, 'completed A->K pile cleared');
assert.strictEqual(game.completedPiles.length, 1, 'sequence set aside');
assert.strictEqual(game.completedPiles[0].length, 13, 'set-aside pile has 13 cards');
const ace2 = { ...makeCard('spades', 'A', true) };
assert.ok(game.canMoveToCenterFoundation(ace2), 'second sequence can start on the pile');
console.log('ok - central A->K sequence clears, second Ace can start');

// --- Bug 1b: a completed King sequence clears and the pile is reused ---
game.kingFoundations[1] = seq('clubs', DOWN.slice(0, 12)); // K..2
game.tableaus[1] = seq('clubs', ['A']);
game.moveCards([game.tableaus[1][0]], 1, 'tableau', 1, 'king');
assert.strictEqual(game.kingFoundations[1].length, 0, 'completed K->A pile cleared');
assert.strictEqual(game.completedPiles.length, 2, 'second sequence set aside');
assert.ok(game.canMoveToKingFoundation({ ...makeCard('diamonds', 'K', true) }, 1),
    'second King sequence can start on the pile');
console.log('ok - corner K->A sequence clears, second King can start');

// --- Bug 1c: win is detected when the last sequence completes ---
game.startNewGame(42);
game.reserves = [[], [], [], []];
game.tableaus = [[], [], [], []];
game.stockpile = [];
game.temporaryStacks = [];
game.completedPiles = Array.from({ length: 7 }, () => seq('hearts', UP));
game.centralFoundation = seq('spades', UP.slice(0, 12));
game.tableaus[0] = seq('spades', ['K']);
assert.ok(!game.isGameWon, 'not won while a card is still in play');
game.moveCards([game.tableaus[0][0]], 0, 'tableau', 0, 'ace');
assert.strictEqual(game.completedPiles.length, 8, 'all 8 sequences set aside');
assert.ok(game.isGameWon, 'win detected after the final sequence');
console.log('ok - win detected when all 8 sequences are set aside');

// --- Undo across a completion restores the pile (no lost/duplicated cards) ---
game.undo();
assert.strictEqual(game.centralFoundation.length, 12, 'undo restores pre-completion pile');
assert.strictEqual(game.completedPiles.length, 7, 'undo un-sets the sequence');
game.redo();
assert.strictEqual(game.completedPiles.length, 8, 'redo re-completes the sequence');
assert.ok(game.isGameWon, 'still won after redo');
console.log('ok - undo/redo across a completion is consistent');

// --- Card faces: every generated SVG path must exist on disk ---
// (Regression: path missed the nested SVG-cards-1.3 folder, so all
// face-up cards showed broken images with alt text.)
const pathMatch = src.match(/const svgPath = `([^`]+)`;/);
assert.ok(pathMatch, 'svgPath template found in game.js');
const rankMap = { A: 'ace', J: 'jack', Q: 'queen', K: 'king' };
for (const suit of ['hearts', 'diamonds', 'clubs', 'spades']) {
    for (const rank of UP) {
        const fileNameRank = rankMap[rank] || rank;
        const rel = pathMatch[1]
            .replace('${fileNameRank.toLowerCase()}', fileNameRank.toLowerCase())
            .replace('${card.suit.toLowerCase()}', suit);
        assert.ok(fs.existsSync(path.join(__dirname, rel)),
            `card face exists: ${rel}`);
    }
}
console.log('ok - all 52 card-face SVG paths resolve to files on disk');

console.log('\nAll Kloudio web regression tests passed.');
