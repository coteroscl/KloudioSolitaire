// Regression tests for the two web-prototype bugs fixed Dec 2026:
//  1. Completed foundation sequences must clear and the pile be reused,
//     so the game can actually be won.
//  2. The shuffle must be plain random across every position, hidden
//     reserve/stockpile cards included (no rigged "winnable" deal:
//     north tableau used to show the same three Aces every game).
// Run: node WebPrototype/game.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Minimal DOM stub so game.js can load outside a browser. Elements are
// persistent per id and track children/classes so renderAll output
// (e.g. reserve count badges) can be asserted.
const elements = {};
const el = () => {
    const e = {
        children: [], classes: new Set(),
        style: { setProperty() {} }, dataset: {}, textContent: '',
        disabled: false, value: '', title: '', className: '', id: '',
        appendChild(c) { e.children.push(c); },
        prepend(c) { e.children.unshift(c); },
        addEventListener() {},
        querySelector: () => null,
        querySelectorAll: () => [],
    };
    e.classList = {
        add: (c) => e.classes.add(c),
        remove: (c) => e.classes.delete(c),
        toggle: (c, force) => { if (force) e.classes.add(c); else e.classes.delete(c); },
        contains: (c) => e.classes.has(c),
    };
    let html = '';
    Object.defineProperty(e, 'innerHTML', {
        get: () => html,
        set: (v) => { html = v; if (v === '') e.children = []; },
    });
    return e;
};
const sandbox = {
    console, setTimeout: () => {},
    document: {
        getElementById: (id) => {
            if (id === 'theme-selector') return null;
            if (!elements[id]) { elements[id] = el(); elements[id].id = id; }
            return elements[id];
        },
        querySelectorAll: () => [],
        createElement: el,
        body: el(),
    },
};
vm.createContext(sandbox);
const src = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
vm.runInContext(src + '\n;globalThis.__game = game; globalThis.__makeCard = makeCard; globalThis.__renderAll = renderAll;' +
    'globalThis.__playableTableauCount = playableTableauCount;' +
    'globalThis.__tableauFanLayout = tableauFanLayout;' +
    'globalThis.__allocateTableauSpace = allocateTableauSpace;' +
    'globalThis.__handlePileClick = handlePileClick;', sandbox);
const game = sandbox.__game;
const makeCard = sandbox.__makeCard;
const renderAll = sandbox.__renderAll;
const playableTableauCount = sandbox.__playableTableauCount;
const tableauFanLayout = sandbox.__tableauFanLayout;
const allocateTableauSpace = sandbox.__allocateTableauSpace;
const handlePileClick = sandbox.__handlePileClick;
const seq = (suit, ranks) => ranks.map(r => ({ ...makeCard(suit, r, true) }));
const UP = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const DOWN = [...UP].reverse();

// --- Bug 2: plain random deal, correct counts, full shoe ---
game.startNewGame(42);
const tableauCards = game.tableaus.flat();
assert.strictEqual(tableauCards.length, 12, 'tableaus hold 12 cards');
assert.ok(tableauCards.every(c => c.faceUp), 'tableau cards are face up');
assert.strictEqual(game.reserves.flat().length, 40, 'reserves hold 40 cards');
assert.ok(game.reserves.flat().every(c => !c.faceUp), 'reserve cards are face down');
assert.strictEqual(game.stockpile.length, 52, 'stockpile holds the remaining 52');
const shoe = [...tableauCards, ...game.reserves.flat(), ...game.stockpile];
assert.strictEqual(shoe.length, 104, 'all 104 cards dealt exactly once');
const copies = {};
for (const c of shoe) copies[`${c.rank}-${c.suit}`] = (copies[`${c.rank}-${c.suit}`] || 0) + 1;
assert.strictEqual(Object.keys(copies).length, 52, '52 distinct rank/suit pairs');
assert.ok(Object.values(copies).every(n => n === 2), 'each card appears exactly twice (two decks)');
console.log('ok - random deal: 12 tableau / 40 reserve / 52 stock, full 104-card shoe');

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

// --- Shuffle is random in every position, hidden cards included ---
// (Regression: the old rigged deal popped Aces in fixed suit order, so
// north was A-spades/A-clubs/A-diamonds every game, and nobody could
// tell whether the hidden cards were shuffled at all. With a plain
// shuffle each of the 104 dealt positions should hold an Ace about
// 8/104 of the time, reserves and stockpile included.)
const DEALS = 2000;
const aceAtPosition = new Array(104).fill(0);
const northDeals = new Set();
let tableauAces = 0, reserveAces = 0, stockAces = 0, aceFreeTableaus = 0;
for (let seed = 1; seed <= DEALS; seed++) {
    game.startNewGame(seed);
    const dealt = [...game.tableaus.flat(), ...game.reserves.flat(), ...game.stockpile];
    dealt.forEach((c, i) => { if (c.rank === 'A') aceAtPosition[i]++; });
    northDeals.add(game.tableaus[0].map(c => `${c.rank}-${c.suit}`).join(' '));
    const tA = game.tableaus.flat().filter(c => c.rank === 'A').length;
    tableauAces += tA;
    if (tA === 0) aceFreeTableaus++;
    reserveAces += game.reserves.flat().filter(c => c.rank === 'A').length;
    stockAces += game.stockpile.filter(c => c.rank === 'A').length;
}
const expectedPerPosition = DEALS * 8 / 104; // ~154
for (let i = 0; i < 104; i++) {
    assert.ok(aceAtPosition[i] > expectedPerPosition * 0.6 &&
              aceAtPosition[i] < expectedPerPosition * 1.4,
        `position ${i} gets its share of Aces (got ${aceAtPosition[i]}, expected ~${Math.round(expectedPerPosition)})`);
}
assert.ok(northDeals.size > DEALS * 0.9,
    `north tableau varies across deals (got ${northDeals.size} distinct in ${DEALS})`);
assert.ok(aceFreeTableaus > DEALS * 0.2,
    'tableaus often start with no Ace at all (no rigging)');
console.log(`ok - shuffle random everywhere: Aces per deal avg tableau ${(tableauAces/DEALS).toFixed(2)} / reserve ${(reserveAces/DEALS).toFixed(2)} / stock ${(stockAces/DEALS).toFixed(2)} (expected 0.92 / 3.08 / 4.00), north ${northDeals.size} distinct in ${DEALS}`);

// --- Reserve count badge reflects state ---
// (Face-down reserves gave no sign of how many cards were left.)
const badgeOf = (i) => elements[`reserve-${i}`].children
    .find(c => String(c.className).includes('reserve-count'));
game.startNewGame(7);
renderAll();
assert.strictEqual(badgeOf(0).textContent, '10', 'reserve badge starts at 10');
assert.ok(!elements['reserve-0'].classes.has('reserve-empty'), 'full reserve not marked empty');
game.tableaus[0] = [];
game.flipReserve(0); // flips one card, re-renders
assert.strictEqual(game.reserves[0].length, 9, 'flip takes one reserve card');
assert.strictEqual(badgeOf(0).textContent, '9', 'badge counts down after flip');
game.undo(); renderAll();
assert.strictEqual(badgeOf(0).textContent, '10', 'badge restored after undo');
game.redo(); renderAll();
assert.strictEqual(badgeOf(0).textContent, '9', 'badge re-applied after redo');
game.reserves[1] = [];
renderAll();
assert.strictEqual(badgeOf(1).textContent, '0', 'empty reserve badge shows 0');
assert.ok(elements['reserve-1'].classes.has('reserve-empty'), 'empty reserve marked distinctly');
game.startNewGame(8);
renderAll();
assert.strictEqual(badgeOf(1).textContent, '10', 'badge resets on new game');
console.log('ok - reserve count badge tracks flip/undo/redo/empty/new game');

// --- Tableau shrink: buried cards compress, playable stay readable ---
// (Regression: long north/south tableaus ran off the playing area with
// fixed fan spacing. Buried gaps must shrink first, even until ranks
// are hidden, while the playable sequence keeps readable spacing.)
const buriedPile = [
    ...seq('spades', ['K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3']),
    ...seq('hearts', ['9']), ...seq('clubs', ['8']),
    ...seq('diamonds', ['7']), ...seq('spades', ['6']),
];
assert.strictEqual(playableTableauCount(buriedPile), 4,
    'playable cards are the valid sequence at the top');
assert.strictEqual(playableTableauCount(seq('hearts', ['9', '8'])), 1,
    'same-color break leaves only the top card playable');
const longLayout = tableauFanLayout(15, 4, 260, 91, 27.3);
assert.ok(longLayout.total <= 260.01, `long tableau fits its bound (total ${longLayout.total})`);
assert.strictEqual(longLayout.playableStep, 27.3, 'playable spacing stays readable');
assert.ok(longLayout.buriedStep < 10, 'buried cards compress hard');
assert.strictEqual(longLayout.firstPlayableIndex, 11, 'visible sequence starts at the right card');
const allPlayable = tableauFanLayout(13, 13, 260, 91, 27.3);
assert.ok(allPlayable.total <= 260.01, 'even an all-playable pile fits its bound');
assert.ok(allPlayable.playableStep >= 12, 'playable spacing only shrinks as far as needed');
const shortLayout = tableauFanLayout(3, 3, 260, 91, 27.3);
assert.strictEqual(shortLayout.playableStep, 27.3, 'short tableau is not compressed');
assert.deepStrictEqual([...allocateTableauSpace([473, 146], 520, 91)], [374, 146],
    'short opposite pile keeps its fan, long pile takes the rest');
console.log('ok - tableau fan compresses buried cards first and fits its bound');

// Rendered long tableaus in all four directions fit the board and keep
// every remaining card in order (played cards are simply gone).
game.startNewGame(11);
elements.board.clientWidth = 700;
elements.board.clientHeight = 660;
const longCards = () => buriedPile.map(c => ({ ...c, id: `${c.id}-${Math.random()}` }));
game.tableaus = [longCards(), seq('hearts', ['4', '3', '2']), longCards(), seq('clubs', ['4', '3', '2'])];
renderAll();
for (const i of [0, 2]) {
    const pileEl = elements[`tableau-${i}`];
    assert.strictEqual(pileEl.children.length, 15, `tableau-${i} renders all remaining cards`);
    assert.deepStrictEqual(pileEl.children.map(c => c.id), game.tableaus[i].map(c => c.id),
        `tableau-${i} keeps card order`);
    assert.ok(parseFloat(pileEl.dataset.fanTotal) <= parseFloat(pileEl.dataset.fanAvailable) + 0.01,
        `tableau-${i} fan fits the playing area (${pileEl.dataset.fanTotal} <= ${pileEl.dataset.fanAvailable})`);
    assert.ok(pileEl.children.slice(-4).every(c => c.className.includes('tableau-playable')),
        `tableau-${i} top sequence marked playable`);
    assert.ok(pileEl.children.slice(0, -4).every(c => c.className.includes('tableau-buried')),
        `tableau-${i} buried cards marked for compression`);
}
assert.strictEqual(elements['tableau-0'].dataset.fanPlayableStep, '27.30',
    'north playable cards stay readable while buried cards shrink');
assert.strictEqual(elements['tableau-2'].dataset.fanPlayableStep, '26.00',
    'west playable cards stay readable while buried cards shrink');
console.log('ok - long N/W tableaus render compressed within the board');

// --- Peek lifecycle: alive only while the fork can be taken ---
// (Regression: PEEK (3) stayed offered after the game was over, and its
// appearance went unnoticed. It must show gold while alive and
// disappear when the fork is gone or the game ends.)
const peekBtn = elements['btn-peek'];
game.startNewGame(12);
game.centralFoundation = [];
game.kingFoundations = [[], [], [], []];
game.temporaryStacks = [];
game.tableaus = [seq('hearts', ['A']), seq('spades', ['A']), [], []];
game.currentPhase = 1;
renderAll();
assert.ok(game.isPeekAllowed(), 'fork of two Ace moves allows a peek');
assert.strictEqual(peekBtn.disabled, false, 'peek button enabled while fork is alive');
assert.ok(peekBtn.classes.has('peek-available'), 'peek button highlighted while alive');
assert.ok(!peekBtn.classes.has('peek-unavailable'), 'peek button present while alive');
// Using a peek decrements the count and disarms.
game.isPeekActive = true;
const reserveTop = game.reserves[0][game.reserves[0].length - 1];
assert.strictEqual(handlePileClick('reserve-0'), true, 'peek click succeeds while fork is alive');
assert.strictEqual(game.peeksLeft, 2, 'peek count decrements on use');
assert.strictEqual(game.isPeekActive, false, 'peek disarms after use');
assert.ok(reserveTop.isPeeked, 'peeked card is revealed');
// Clicking the reserve pile itself also peeks while armed (renderAll
// must not overwrite the peek handler with the flip handler).
game.isPeekActive = true;
elements['reserve-1'].onclick();
assert.strictEqual(game.peeksLeft, 1, 'reserve pile click consumes the armed peek');
// Fork disappears: button hides and an armed peek is cancelled.
game.tableaus = [seq('hearts', ['A']), seq('spades', ['5']),
                 seq('clubs', ['9']), seq('diamonds', ['3'])];
game.isPeekActive = true;
renderAll();
assert.ok(!game.isPeekAllowed(), 'single move is not a fork');
assert.strictEqual(peekBtn.disabled, true, 'peek button disabled without a fork');
assert.ok(peekBtn.classes.has('peek-unavailable'), 'peek button disappears without a fork');
assert.ok(!peekBtn.classes.has('peek-available'), 'peek highlight gone without a fork');
assert.strictEqual(game.isPeekActive, false, 'armed peek cancelled when fork disappears');
assert.strictEqual(handlePileClick('reserve-0'), false, 'stale peek click does nothing');
assert.strictEqual(game.peeksLeft, 1, 'stale peek does not consume a count');
// Game over and won states never offer a peek.
game.tableaus = [seq('spades', ['5']), seq('clubs', ['9']),
                 seq('diamonds', ['3']), seq('hearts', ['7'])];
game.stockpile = [];
game.currentPhase = 5;
game.peeksLeft = 3;
renderAll();
assert.ok(game.checkGameOver(), 'fixture is game over');
assert.ok(!game.isPeekAllowed(), 'no peek when the game is over');
assert.ok(peekBtn.classes.has('peek-unavailable'), 'peek button gone at game over');
game.tableaus = [[], [], [], []];
game.reserves = [[], [], [], []];
game.completedPiles = Array.from({ length: 8 }, () => seq('hearts', UP));
renderAll();
assert.ok(game.isGameWon, 'fixture is won');
assert.ok(!game.isPeekAllowed(), 'no peek when the game is won');
assert.ok(peekBtn.classes.has('peek-unavailable'), 'peek button gone when won');
console.log('ok - peek appears only with a live fork and disappears at game end');

console.log('\nAll Kloudio web regression tests passed.');
