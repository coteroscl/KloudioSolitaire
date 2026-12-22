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
        style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
        dataset: {}, textContent: '', attributes: {},
        disabled: false, value: '', title: '', className: '', id: '',
        appendChild(c) { e.children.push(c); },
        prepend(c) { e.children.unshift(c); },
        addEventListener() {},
        setAttribute(k, v) { e.attributes[k] = v; },
        getAttribute(k) { return e.attributes[k]; },
        contains(node) { return node === e || e.children.includes(node); },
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
const storage = {};
const sandbox = {
    console, setTimeout: () => {},
    localStorage: {
        getItem: (k) => (k in storage ? storage[k] : null),
        setItem: (k, v) => { storage[k] = String(v); },
    },
    document: {
        getElementById: (id) => {
            if (!elements[id]) { elements[id] = el(); elements[id].id = id; }
            return elements[id];
        },
        querySelectorAll: (sel) => {
            if (sel.includes('#card-back-menu')) {
                return elements['card-back-menu'] ? elements['card-back-menu'].children : [];
            }
            return [];
        },
        addEventListener() {},
        createElement: el,
        body: el(),
    },
};
vm.createContext(sandbox);
const src = fs.readFileSync(path.join(__dirname, 'game.js'), 'utf8');
vm.runInContext(src + '\n;globalThis.__game = game; globalThis.__makeCard = makeCard; globalThis.__renderAll = renderAll;' +
    'globalThis.__playableTableauCount = playableTableauCount;' +
    'globalThis.__tableauFanLayout = tableauFanLayout;' +
    'globalThis.__CARD_BACK_PAIRS = CARD_BACK_PAIRS;' +
    'globalThis.__applyCardBackPair = applyCardBackPair;' +
    'globalThis.__openManual = openManual; globalThis.__closeManual = closeManual;' +
    'globalThis.__setCardBackMenuOpen = setCardBackMenuOpen;', sandbox);
const game = sandbox.__game;
const makeCard = sandbox.__makeCard;
const renderAll = sandbox.__renderAll;
const playableTableauCount = sandbox.__playableTableauCount;
const tableauFanLayout = sandbox.__tableauFanLayout;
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

// --- Central foundation stays still ---
// The board grid has a fixed center track and equal side tracks, and
// each tableau compresses inside its own half: changing tableau
// lengths must not change the space allocated to any pile (that is
// what used to shift the whole board and move the center).
const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
assert.ok(css.includes('grid-template-columns: minmax(0, 1fr) var(--card-height) minmax(0, 1fr)'),
    'center column fixed, side columns equal and cannot be forced wider');
assert.ok(css.includes('grid-template-rows: minmax(0, 1fr) var(--card-height) minmax(0, 1fr)'),
    'center row fixed, side rows equal and cannot be forced taller');
for (const anchor of ['#cell-n {', '#cell-s {', '#cell-w {', '#cell-e {',
                      '#cell-nw {', '#cell-ne {', '#cell-sw {', '#cell-se {']) {
    assert.ok(css.includes(anchor), `${anchor} anchored toward the center`);
}
game.startNewGame(21);
elements.board.clientWidth = 1280;
elements.board.clientHeight = 660;
const fanAvailable = () => [0, 1, 2, 3].map(i => elements[`tableau-${i}`].dataset.fanAvailable);
game.tableaus = [longCards(), seq('hearts', ['4', '3', '2']), longCards(), seq('clubs', ['4', '3', '2'])];
renderAll();
const allocatedLongNorthWest = fanAvailable();
game.tableaus = [seq('hearts', ['4', '3', '2']), longCards(), seq('clubs', ['4', '3', '2']), longCards()];
renderAll();
assert.deepStrictEqual(fanAvailable(), allocatedLongNorthWest,
    'allocated fan space invariant as tableau lengths swap sides');
assert.strictEqual(allocatedLongNorthWest[0], allocatedLongNorthWest[1],
    'north and south get equal halves');
assert.strictEqual(allocatedLongNorthWest[2], allocatedLongNorthWest[3],
    'west and east get equal halves');
for (let i = 0; i < 4; i++) {
    assert.ok(parseFloat(elements[`tableau-${i}`].dataset.fanTotal) <=
              parseFloat(elements[`tableau-${i}`].dataset.fanAvailable) + 0.01,
        `tableau-${i} compresses inside its own half`);
}
console.log('ok - central foundation anchored: fan space invariant to tableau lengths');

// --- South tableau shrinks like the others ---
// (Regression: the south pile did not shrink. Its height:auto rule
// used a plain #tableau-1 selector, which loses on specificity to
// "#board #cell-s .pile" and its fixed one-card height, so the fan
// overflowed a 65px box toward the stockpile instead of compressing
// inside its half of the board. North had the same latent bug.)
assert.ok(css.includes('#board #cell-s #tableau-1 {'),
    'south tableau height rule outranks the fixed pile height');
assert.ok(css.includes('#board #cell-n #tableau-0 {'),
    'north tableau height rule outranks the fixed pile height');
game.startNewGame(31);
elements.board.clientWidth = 1280;
elements.board.clientHeight = 660;
game.tableaus = [seq('hearts', ['4', '3', '2']), longCards(),
                 seq('clubs', ['4', '3', '2']), seq('clubs', ['4', '3', '2'])];
renderAll();
const southEl = elements['tableau-1'];
assert.strictEqual(southEl.children.length, 15, 'south renders all remaining cards');
assert.deepStrictEqual(southEl.children.map(c => c.id), game.tableaus[1].map(c => c.id),
    'south keeps card order');
assert.ok(parseFloat(southEl.dataset.fanTotal) <= parseFloat(southEl.dataset.fanAvailable) + 0.01,
    `south fan fits its half (${southEl.dataset.fanTotal} <= ${southEl.dataset.fanAvailable})`);
assert.strictEqual(southEl.dataset.fanPlayableStep, '27.30',
    'south playable cards stay readable while buried cards shrink');
assert.ok(parseFloat(southEl.dataset.fanBuriedStep) < 10,
    'south buried cards compress hard');
assert.ok(southEl.children.slice(-4).every(c => c.className.includes('tableau-playable')),
    'south top sequence marked playable');
assert.ok(southEl.children.slice(0, -4).every(c => c.className.includes('tableau-buried')),
    'south buried cards marked for compression');
// Reserve (65px) + cell gap (1px) + compressed fan must fit the
// south row half, so nothing reaches the stockpile or moves center.
const southRow = (660 - 24 - 91 - 2 * 14) / 2;
assert.ok(65 + 1 + parseFloat(southEl.dataset.fanTotal) <= southRow + 0.01,
    'south reserve + fan fit their row half');
console.log('ok - south tableau shrinks: buried compress, playable readable, fits its half');

// --- No peek: covered cards cannot be looked at ---
// (Peek was removed entirely: no button, no logic, no styles. Reserve
// and stockpile clicks must do their normal job and nothing else.)
for (const f of ['game.js', 'index.html', 'style.css']) {
    const text = fs.readFileSync(path.join(__dirname, f), 'utf8');
    assert.ok(!/peek/i.test(text), `${f} contains no peek UI/logic/styles`);
}
assert.strictEqual(game.peeksLeft, undefined, 'no peek count in game state');
assert.strictEqual(game.isPeekActive, undefined, 'no armed-peek state');
assert.strictEqual(game.isPeekAllowed, undefined, 'no peek logic on game');
// Reserve click flips into the empty tableau, as before.
game.startNewGame(12);
game.tableaus[0] = [];
renderAll();
const reserveBefore = game.reserves[0].length;
elements['reserve-0'].onclick();
assert.strictEqual(game.reserves[0].length, reserveBefore - 1, 'reserve click flips one card');
assert.strictEqual(game.tableaus[0].length, 1, 'flipped card lands in the empty tableau');
assert.ok(game.tableaus[0][0].faceUp, 'flipped card is face up');
// Stockpile click draws, as before.
renderAll();
const stockBefore = game.stockpile.length;
elements['stockpile'].onclick();
assert.ok(game.stockpile.length < stockBefore, 'stockpile click draws cards');
console.log('ok - peek removed entirely; reserve/stockpile clicks work normally');

// --- Stock row shifted 5 card widths left, clamped on screen ---
// (Stockpile + temporary stacks shift together; the clamp caps the
// shift so the widest row -- 5 cards + 26px of gaps -- keeps a 12px
// left margin instead of clipping in narrow windows.)
assert.ok(css.includes('#stockpile,\n#temp-stacks-container {'),
    'stockpile and temp stacks shift together');
assert.ok(css.includes('calc(5 * var(--card-width))'),
    'stock row shift is 5 card widths');
assert.ok(css.includes('max(0px, calc(50vw - calc(2.5 * var(--card-width)) - 25px))'),
    'stock row shift clamped to keep the row on screen');
// Geometry at desktop size: 1280px window, 65px cards. Widest row
// is 5*65+26 = 351px, centered left edge (1280-351)/2 = 464.5px;
// full 325px shift leaves it at 139.5px, well inside the window.
const stockShift = Math.min(5 * 65, Math.max(0, 1280 / 2 - 2.5 * 65 - 25));
assert.strictEqual(stockShift, 325, 'full 5-card shift at desktop width');
assert.ok((1280 - 351) / 2 - stockShift >= 12,
    'shifted stock row stays inside the left edge');
console.log('ok - stock row 5 card widths left, clamped on screen');


// --- Hints suggest useful moves, not merely legal ones ---
// (Regression: 3 of hearts on the central foundation, 4 of clubs on
// the north tableau. Hint blinked both: taking the 3 back off the
// foundation to cover the 4. Legal, but it frees/reveals nothing and
// blocks the 4 from going onto a King pile topped by the 5 of clubs.
// 4 of clubs onto the 3 of hearts is not even legal -- the center
// builds in suit -- so the blink could only mean the reverse move.)
const hintState = () => {
    game.startNewGame(99);
    game.centralFoundation = [];
    game.kingFoundations = [[], [], [], []];
    game.completedPiles = [];
    game.reserves = [[], [], [], []];
    // Inert filler so no other move interferes.
    const filler = () => [...seq('spades', ['2']), ...seq('hearts', ['2'])];
    game.tableaus = [seq('clubs', ['4']), filler(), filler(), filler()];
    game.stockpile = [];
    game.temporaryStacks = [];
    game.currentPhase = 5; // no draws/consolidation left
    game.lastMove = null;
    game.currentHints = [];
};
hintState();
game.centralFoundation = seq('hearts', ['A', '2', '3']);
assert.ok(!game.canMoveToCenterFoundation(game.tableaus[0][0]),
    '4 of clubs onto 3 of hearts is illegal (center builds in suit)');
assert.ok(game.canMoveToTableau([game.centralFoundation[2]], 0),
    '3 of hearts onto 4 of clubs is legal but pointless');
assert.strictEqual(game.calculateHints().length, 0,
    'no hint rather than blinking the pointless foundation-to-tableau move');
// With cards still to draw, the draw is the hint -- not covering the 4.
game.stockpile = seq('spades', ['9']);
game.currentPhase = 1;
const drawHints = game.calculateHints();
assert.strictEqual(drawHints.length, 1, 'only the draw is suggested');
assert.strictEqual(drawHints[0].from, 'stockpile', 'draw suggested over covering the 4 of clubs');
console.log('ok - hint does not suggest covering 4 of clubs with 3 of hearts');

// Plain foundation progress that frees nothing ranks below drawing:
// the 4 of clubs may be wanted under a 5 of clubs on a King pile.
hintState();
game.centralFoundation = seq('clubs', ['A', '2', '3']);
game.tableaus[0] = [...seq('spades', ['9']), ...seq('clubs', ['4'])];
game.stockpile = seq('spades', ['8']);
game.currentPhase = 1;
const plainHints = game.calculateHints();
assert.strictEqual(plainHints[0].from, 'stockpile',
    'drawing outranks non-freeing foundation progress');
const plainFoundation = plainHints.find(h => h.from === 'tableau-0' && h.to === 'ace-foundation');
assert.ok(plainFoundation && plainFoundation.priority === 5,
    'plain foundation move kept only as a last resort');
// But the same move emptying the tableau for a reserve flip is top.
hintState();
game.centralFoundation = seq('clubs', ['A', '2', '3']);
game.reserves[0] = seq('diamonds', ['7']);
const freeingHints = game.calculateHints();
assert.strictEqual(freeingHints[0].from, 'tableau-0', 'freeing move suggested first');
assert.strictEqual(freeingHints[0].to, 'ace-foundation', 'freeing move goes to the center');
assert.strictEqual(freeingHints[0].priority, 1, 'freeing move is top priority');
// Foundation progress from a temporary stack loses no landing spot.
hintState();
game.centralFoundation = seq('clubs', ['A', '2', '3']);
game.temporaryStacks = [seq('clubs', ['4'])];
const tempHints = game.calculateHints();
assert.ok(tempHints.some(h => h.from === 'temp-0' && h.to === 'ace-foundation' && h.priority === 2),
    'temporary-stack foundation progress ranks high');
// Foundation-to-tableau is suggested only with an immediate payoff:
// here the 3 of hearts can then move onto the King pile topped by
// the 4 of hearts, which it cannot reach directly.
hintState();
game.centralFoundation = seq('hearts', ['A', '2', '3']);
game.kingFoundations[0] = seq('hearts', DOWN.slice(0, 10)); // K..4
const payoffHints = game.calculateHints();
assert.ok(payoffHints.some(h => h.from === 'ace-foundation' && h.to === 'tableau-0' && h.priority === 6),
    'foundation-to-tableau suggested when it reaches the other foundation');
console.log('ok - hints rank freeing/revealing moves above plain progress');

// After phase 4 no more passes: exhausting the stockpile must not
// consolidate the temporary stacks into a dead stockpile that can
// never be drawn (hint kept suggesting it and game over never fired).
game.startNewGame(7);
game.currentPhase = 4;
game.stockpile = seq('spades', ['9']).map(c => ({ ...c, faceUp: false }));
game.temporaryStacks = [seq('clubs', ['5'])];
game.drawCard();
assert.strictEqual(game.currentPhase, 5, 'final pass exhausted');
assert.strictEqual(game.stockpile.length, 0, 'no dead stockpile created');
assert.strictEqual(game.temporaryStacks[0].length, 2, 'temporary stack stays playable');
assert.ok(!game.calculateHints().some(h => h.from === 'stockpile'),
    'hint never suggests drawing after the final phase');
// With no legal moves left after the final phase, game over fires.
game.tableaus = [seq('spades', ['9']), seq('clubs', ['9']),
                 seq('spades', ['9']), seq('clubs', ['9'])];
game.reserves = [[], [], [], []];
game.temporaryStacks = [seq('clubs', ['5'])];
game.centralFoundation = [];
game.kingFoundations = [[], [], [], []];
assert.ok(game.checkGameOver(), 'game over detected after final phase');
// But a multi-card sequence move or a reserve flip means not over,
// even when no tableau top card can move anywhere.
game.tableaus[0] = [...seq('spades', ['9']), ...seq('hearts', ['8']),
                    ...seq('clubs', ['7'])];
game.tableaus[3] = [];
assert.ok(!game.checkGameOver(), 'sequence move to empty tableau: not game over');
game.tableaus[0] = seq('spades', ['9']);
game.reserves[3] = seq('diamonds', ['7']);
assert.ok(!game.checkGameOver(), 'reserve flip available: not game over');
console.log('ok - phase 4 exhaustion ends passes, no dead stockpile, game over fires');


// --- User manual: hidden behind the corner "?", opens and closes ---
const indexHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const styleCss = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
assert.ok(indexHtml.includes('id="btn-manual"'), 'manual clue button exists');
assert.ok(indexHtml.includes('id="overlay-manual"'), 'manual overlay exists');
for (const phrase of ['one foundation pile', 'four corners', 'You cannot look at covered cards',
                      'eight complete sequences', 'fourth phase']) {
    assert.ok(indexHtml.includes(phrase), `manual explains: ${phrase}`);
}
assert.ok(!indexHtml.includes('theme-selector'), 'text dropdown replaced by icon picker');
assert.ok(indexHtml.includes('id="btn-card-backs"'), 'card-back icon button exists');
assert.ok(indexHtml.includes('id="card-back-menu"'), 'card-back icon menu exists');
sandbox.__openManual();
assert.ok(!elements['overlay-manual'].classes.has('hidden'), 'manual opens');
sandbox.__closeManual();
assert.ok(elements['overlay-manual'].classes.has('hidden'), 'manual closes');
console.log('ok - user manual behind corner ?, opens and closes');

// --- Card backs: every pair is two contrasting ordinary colors ---
const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map(v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const hue = (hex) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (!d) return null;
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
};
assert.ok(sandbox.__CARD_BACK_PAIRS.length >= 6, 'a generous set of back pairs');
for (const pair of sandbox.__CARD_BACK_PAIRS) {
    assert.strictEqual(pair.colors.length, 2, `${pair.name}: two deck backs`);
    assert.notStrictEqual(pair.colors[0], pair.colors[1], `${pair.name}: decks differ`);
    const [l0, l1] = pair.colors.map(luminance);
    const ratio = (Math.max(l0, l1) + 0.05) / (Math.min(l0, l1) + 0.05);
    const [h0, h1] = pair.colors.map(hue);
    const hueGap = (h0 === null || h1 === null) ? 180
        : Math.min(Math.abs(h0 - h1), 360 - Math.abs(h0 - h1));
    assert.ok(ratio >= 1.8 || hueGap >= 70,
        `${pair.name}: ordinary contrast (ratio ${ratio.toFixed(2)}, hue gap ${Math.round(hueGap)})`);
    assert.ok(styleCss.includes(`data-back-pattern="${pair.pattern}"`),
        `${pair.name}: pattern drawn in CSS`);
}
assert.ok(!styleCss.includes('assets/CardBacks/'), 'backs are CSS-drawn, no heavy images');
// Selector applies a choice, marks it, and remembers it.
const menu = elements['card-back-menu'];
assert.strictEqual(menu.children.length, sandbox.__CARD_BACK_PAIRS.length,
    'icon menu offers every pair');
assert.ok(menu.children.every(o => o.children.filter(c => c.className.includes('mini-back')).length === 2),
    'each menu option shows both deck backs as icons');
sandbox.__setCardBackMenuOpen(true);
assert.ok(!menu.classes.has('hidden'), 'icon menu opens');
const chosen = sandbox.__CARD_BACK_PAIRS[3];
menu.children[3].onclick();
assert.strictEqual(sandbox.document.body.dataset.cardBackPair, chosen.id, 'choice applied');
assert.strictEqual(sandbox.document.body.style.props['--back-0'], chosen.colors[0], 'deck 0 back set');
assert.strictEqual(sandbox.document.body.style.props['--back-1'], chosen.colors[1], 'deck 1 back set');
assert.strictEqual(storage['kloudio-card-backs'], chosen.id, 'choice remembered');
assert.ok(menu.classes.has('hidden'), 'menu closes after choosing');
assert.ok(menu.children[3].classes.has('selected'), 'chosen option marked selected');
console.log('ok - card-back pairs contrast, icon picker applies and remembers choice');

console.log('\nAll Kloudio web regression tests passed.');
