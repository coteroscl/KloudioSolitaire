// ---- Constants ----
const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'];
const RANKS = ['A','2','3','4','5','6','7','8','9','10','J','Q','K'];
const SUIT_SYMBOLS = { hearts:'ÔÖÑ', diamonds:'ÔÖª', clubs:'ÔÖú', spades:'ÔÖá' };
const RED_SUITS = new Set(['hearts','diamonds']);

// ---- Card ----
function makeCard(suit, rank, faceUp = false, deckIndex = 0) {
    return {
        id: `${rank}_${suit}_${Math.random().toString(36).slice(2,7)}`,
        suit, rank, faceUp,
        color: RED_SUITS.has(suit) ? 'red' : 'black',
        rankValue: RANKS.indexOf(rank) + 1,
        deckIndex: deckIndex  // 0 or 1 for two-deck game
    };
}

// ---- Deck ----
function createDeck(numDecks = 2) {
    const cards = [];
    for (let d = 0; d < numDecks; d++) {
        for (const suit of SUITS) {
            for (const rank of RANKS) {
                cards.push(makeCard(suit, rank, false, d));
            }
        }
    }
    return cards;
}

// ---- Seeded PRNG (Mulberry32) ----
function mulberry32(a) {
    return function() {
      var t = a += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    }
}

function shuffle(arr, rng) {
    rng = rng || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

// ---- Tableau fan compression ----
// The playable cards are the longest valid sequence at the top of the
// pile: those are the cards that can move together, so they keep their
// readable spacing. Buried cards below that sequence compress first,
// even until their ranks are hidden, so a long tableau still fits the
// playing area. Cards are never hidden or reordered: if the first cards
// have been played, the fan simply starts from the cards that remain.
function playableTableauCount(cards) {
    if (!cards.length) return 0;
    let count = 1;
    for (let i = cards.length - 1; i > 0; i--) {
        if (cards[i - 1].color === cards[i].color) break;
        if (cards[i].rankValue !== cards[i - 1].rankValue - 1) break;
        count++;
    }
    return count;
}

function tableauFanLayout(count, playableCount, available, cardExtent, readableStep) {
    const firstPlayableIndex = Math.max(0, count - Math.max(0, playableCount));
    if (count <= 1) {
        return { buriedStep: readableStep, playableStep: readableStep,
                 total: count ? cardExtent : 0, firstPlayableIndex };
    }
    const gaps = count - 1;
    // Gaps into/within the buried part compress; gaps between playable
    // cards are the readable ones.
    const buriedGaps = Math.min(gaps, firstPlayableIndex);
    const playableGaps = gaps - buriedGaps;
    let buriedStep = readableStep;
    let playableStep = readableStep;
    let excess = cardExtent + gaps * readableStep - available;
    // Shrink in stages: buried cards first, all the way to nothing
    // (their ranks may disappear entirely), then playable spacing
    // only as far as needed to fit the playing area.
    const stages = [
        { get: () => buriedStep, set: v => { buriedStep = v; }, gaps: buriedGaps, floor: 0 },
        { get: () => playableStep, set: v => { playableStep = v; }, gaps: playableGaps, floor: 0 },
    ];
    for (const stage of stages) {
        if (excess <= 0) break;
        if (!stage.gaps) continue;
        const reducible = Math.max(0, stage.get() - stage.floor) * stage.gaps;
        const reduction = Math.min(excess, reducible);
        stage.set(stage.get() - reduction / stage.gaps);
        excess -= reduction;
    }
    const total = cardExtent + buriedGaps * buriedStep + playableGaps * playableStep;
    return { buriedStep, playableStep, total, firstPlayableIndex };
}

function cssPixels(value, fallback) {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// Space each tableau may occupy, from the actual board size so the fan
// compresses before it runs off the playing area (north off the top,
// south over the stock row, east/west off the sides).
function tableauFanSpace() {
    let cardWidth = 65, cardHeight = 91, boardWidth = 1280, boardHeight = 660;
    let gap = 14, padX = 12, padY = 24;
    const board = document.getElementById('board');
    if (board && board.clientWidth) boardWidth = board.clientWidth;
    if (board && board.clientHeight) boardHeight = board.clientHeight;
    if (typeof getComputedStyle === 'function') {
        const rootStyle = getComputedStyle(document.documentElement);
        cardWidth = cssPixels(rootStyle.getPropertyValue('--card-width'), cardWidth);
        cardHeight = cssPixels(rootStyle.getPropertyValue('--card-height'), cardHeight);
        if (board) {
            const boardStyle = getComputedStyle(board);
            gap = cssPixels(boardStyle.rowGap, gap);
            padX = cssPixels(boardStyle.paddingLeft, 6) + cssPixels(boardStyle.paddingRight, 6);
            padY = cssPixels(boardStyle.paddingTop, 18) + cssPixels(boardStyle.paddingBottom, 6);
        }
    }
    // The board grid has a fixed center track (one card-height wide
    // and tall) and equal side tracks, so the central foundation
    // never moves: each tableau gets exactly its own half of the
    // remaining space and compresses inside it, instead of borrowing
    // from the opposite pile and shifting the whole board.
    // Rows: north cell (reserve + tableau), center, south cell.
    // Columns: west cell (tableau + reserve), center, east cell.
    // The 1px is the reserve/tableau cell gap.
    const verticalEach = Math.max(cardHeight,
        (boardHeight - padY - cardHeight - 2 * gap - 2 * (cardWidth + 1)) / 2);
    const horizontalEach = Math.max(cardWidth,
        (boardWidth - padX - cardHeight - 2 * gap - 2 * (cardWidth + 1)) / 2);
    return { cardWidth, cardHeight,
             available: [verticalEach, verticalEach, horizontalEach, horizontalEach] };
}


// ---- Game Engine ----
const game = {
    centralFoundation: [],
    kingFoundations: [[], [], [], []],
    completedPiles: [], // finished A->K / K->A sequences, set aside
    reserves: [[], [], [], []],
    tableaus: [[], [], [], []],
    stockpile: [],
    temporaryStacks: [],
    currentPhase: 1,
    undoStack: [],
    redoStack: [],
    lastMove: null,
    moveCount: 0,
    lastDrawStackIndex: -1,
    startTime: Date.now(),
    currentHint: null,
    hasStarted: false,
    lastMoveTime: 0,
    hintCooldown: 2000, // 2 seconds Strategic Pause
    currentSeed: null, // Track the current game seed

    startNewGame(seed = null) {
        this.centralFoundation = [];
        this.kingFoundations = [[], [], [], []];
        this.completedPiles = [];
        this.reserves = [[], [], [], []];
        this.tableaus = [[], [], [], []];
        this.temporaryStacks = [];
        this.currentPhase = 1;
        this.undoStack = [];
        this.redoStack = [];
        this.moveCount = 0;
        this.lastDrawStackIndex = -1;
        this.startTime = Date.now();
        this.currentHint = null;
        
        if (!seed) {
            this.currentSeed = Math.floor(Math.random() * 1000000);
        } else {
            this.currentSeed = seed;
        }
        
        const rng = mulberry32(this.currentSeed);

        // Plain random shuffle of the full two-deck shoe: no card is
        // placed anywhere on purpose, hidden cards included.
        const deck = shuffle(createDeck(2), rng);
        let idx = 0;

        // Deal tableaus first (3 face-up each)
        for (let i = 0; i < 4; i++) {
            this.tableaus[i] = deck.slice(idx, idx + 3).map(c => ({ ...c, faceUp: true }));
            idx += 3;
        }

        // Deal reserves (10 face-down each)
        for (let i = 0; i < 4; i++) {
            this.reserves[i] = deck.slice(idx, idx + 10);
            idx += 10;
        }

        // Remaining to stockpile
        this.stockpile = deck.slice(idx);
        this.hasStarted = true;

        hideOverlays();
    },

    // ---- Snapshot ----
    takeSnapshot() {
        return JSON.parse(JSON.stringify({
            centralFoundation: this.centralFoundation,
            kingFoundations: this.kingFoundations,
            completedPiles: this.completedPiles,
            reserves: this.reserves,
            tableaus: this.tableaus,
            stockpile: this.stockpile,
            temporaryStacks: JSON.parse(JSON.stringify(this.temporaryStacks)),
            currentPhase: this.currentPhase,
            moveCount: this.moveCount,
            lastDrawStackIndex: this.lastDrawStackIndex
        }));
    },

    restore(snap) {
        this.centralFoundation = snap.centralFoundation;
        this.kingFoundations = snap.kingFoundations;
        this.completedPiles = snap.completedPiles || [];
        this.reserves = snap.reserves;
        this.tableaus = snap.tableaus;
        this.stockpile = snap.stockpile;
        this.temporaryStacks = snap.temporaryStacks;
        this.currentPhase = snap.currentPhase;
        this.moveCount = snap.moveCount;
        this.lastDrawStackIndex = snap.lastDrawStackIndex;
        this.currentHints = [];
    },

    saveForUndo() {
        this.undoStack.push(this.takeSnapshot());
        this.redoStack = [];
    },

    undo() {
        if (!this.undoStack.length) return;
        this.redoStack.push(this.takeSnapshot());
        this.restore(this.undoStack.pop());
    },

    redo() {
        if (!this.redoStack.length) return;
        this.undoStack.push(this.takeSnapshot());
        this.restore(this.redoStack.pop());
    },

    // ---- Drawing ----
    drawCard() {
        if (!this.stockpile.length && this.currentPhase === 4) {
            // After the 4th phase no more passes are allowed: do not
            // consolidate the temporary stacks into a stockpile that
            // can never be drawn. They stay face-up and playable, and
            // the game ends when no legal move remains.
            this.saveForUndo();
            this.currentPhase = 5;
            this.lastDrawStackIndex = -1;
            this.currentHints = [];
            return;
        }

        if (!this.stockpile.length && this.currentPhase < 4) {
            this.saveForUndo();
            // Consolidate: right to left, flip face-down
            const newStock = [];
            for (let i = this.temporaryStacks.length - 1; i >= 0; i--) {
                for (const c of this.temporaryStacks[i]) {
                    newStock.push({ ...c, faceUp: false });
                }
            }
            this.stockpile = newStock.reverse();
            this.temporaryStacks = [];
            this.currentPhase++;
            this.lastDrawStackIndex = -1;
            return;
        }

        if (this.currentPhase > 4) return;

        this.saveForUndo();
        const numToDraw = 5 - this.currentPhase;
        const maxStacks = 5 - this.currentPhase;

        if (!this.temporaryStacks.length) {
            this.temporaryStacks = Array.from({ length: maxStacks }, () => []);
            this.lastDrawStackIndex = -1;
        }

        // Draw 'numToDraw' cards and distribute across 'maxStacks'
        // Since numToDraw == maxStacks, we just give 1 to each stack
        for (let i = 0; i < numToDraw; i++) {
            if (this.stockpile.length) {
                const card = this.stockpile.pop();
                card.faceUp = true;
                this.temporaryStacks[i].push(card);
                this.moveCount++;
            }
        }
        // Drawing the last card of phase 4 exhausts the final pass.
        if (this.currentPhase === 4 && !this.stockpile.length) {
            this.currentPhase = 5;
        }
        this.currentHints = [];
    },

    // ---- Validation ----
    canMoveToCenterFoundation(card) {
        if (!this.centralFoundation.length) return card.rank === 'A';
        const top = this.centralFoundation[this.centralFoundation.length - 1];
        return card.suit === top.suit && card.rankValue === top.rankValue + 1;
    },

    canMoveToKingFoundation(card, idx) {
        const pile = this.kingFoundations[idx];
        if (!pile.length) return card.rank === 'K';
        const top = pile[pile.length - 1];
        return card.suit === top.suit && card.rankValue === top.rankValue - 1;
    },

    canMoveToTableau(cards, idx) {
        if (!cards.length) return false;
        const pile = this.tableaus[idx];
        if (!pile.length) return true;
        const top = pile[pile.length - 1];
        const bottom = cards[0];
        return bottom.color !== top.color && bottom.rankValue === top.rankValue - 1;
    },

    isValidSequence(cards) {
        if (cards.length <= 1) return true;
        for (let i = 0; i < cards.length - 1; i++) {
            if (cards[i].color === cards[i+1].color) return false;
            if (cards[i+1].rankValue !== cards[i].rankValue - 1) return false;
        }
        return true;
    },

    // ---- Move Execution ----
    moveCards(cards, fromPile, fromType, toPile, toType) {
        this.saveForUndo();
        const sourceArray = this.getArray(fromPile, fromType);
        const targetArray = this.getArray(toPile, toType);

        // Verify source: ensure these specific cards (by ID) are at the end of the source array
        const cardsToRemoveIds = new Set(cards.map(c => c.id));
        const actualSourceCards = sourceArray.slice(-cards.length);
        const match = actualSourceCards.every(c => cardsToRemoveIds.has(c.id));

        if (match) {
            sourceArray.splice(-cards.length, cards.length);
        } else {
            // Fallback: search and remove by ID if they aren't at the very end (safety check)
            for (const cardToRemove of cards) {
                const idx = sourceArray.findIndex(c => c.id === cardToRemove.id);
                if (idx !== -1) sourceArray.splice(idx, 1);
            }
        }

        // Add to target
        targetArray.push(...cards);
        
        this.checkCompletedFoundations();

        const pileId = (pile, type) => type === 'ace' ? 'ace-foundation' : `${type}-${pile}`;
        this.lastMove = { from: pileId(fromPile, fromType), to: pileId(toPile, toType), count: cards.length };
        this.lastMoveTime = Date.now();
        this.currentHints = []; // Clear hints after a move is made
        
        if (this.isGameWon) {
            document.getElementById('overlay-win').classList.remove('hidden');
        } else if (this.checkGameOver()) {
            document.getElementById('overlay-gameover').classList.remove('hidden');
        }
    },

    flipReserve(idx) {
        if (this.tableaus[idx].length === 0 && this.reserves[idx].length > 0) {
            this.saveForUndo();
            const card = this.reserves[idx].pop();
            card.faceUp = true;
            this.tableaus[idx].push(card);
            this.moveCount++;
            this.lastMoveTime = Date.now();
            renderAll();
        }
    },

    autoMove(card, fromPile, fromType) {
        this.currentHints = [];
        const sourceArray = this.getArray(fromPile, fromType);
        if (!sourceArray.length) return false;
        
        // Ensure we are only moving the top card of the pile
        const topCard = sourceArray[sourceArray.length - 1];
        if (topCard.id !== card.id) return false;

        if (this.canMoveToCenterFoundation(topCard)) {
            this.moveCards([topCard], fromPile, fromType, 0, 'ace');
            return true;
        }
        for (let i = 0; i < 4; i++) {
            if (this.canMoveToKingFoundation(topCard, i)) {
                this.moveCards([topCard], fromPile, fromType, i, 'king');
                return true;
            }
        }
        return false;
    },

    getArray(pile, type) {
        if (type === 'tableau') return this.tableaus[pile];
        if (type === 'reserve') return this.reserves[pile];
        if (type === 'temp') return this.temporaryStacks[pile];
        if (type === 'ace') return this.centralFoundation;
        if (type === 'king') return this.kingFoundations[pile];
        return [];
    },

    checkCompletedFoundations() {
        // A completed sequence (A->K in the center, K->A in a corner) is
        // set aside and its pile is reused for the next sequence. There are
        // 5 foundation piles for 8 sequences, so reuse is required to win.
        if (this.centralFoundation.length === 13) {
            this.completedPiles.push(this.centralFoundation);
            this.centralFoundation = [];
        }
        for (let i = 0; i < 4; i++) {
            if (this.kingFoundations[i].length === 13) {
                this.completedPiles.push(this.kingFoundations[i]);
                this.kingFoundations[i] = [];
            }
        }
    },

    // ---- Win / Game Over ----
    get isGameWon() {
        // Cards still in play; completed sequences are set aside in
        // completedPiles, so this reaches 0 when all 104 are done.
        const total = this.centralFoundation.length +
            this.kingFoundations.reduce((s,p) => s + p.length, 0) +
            this.reserves.reduce((s,p) => s + p.length, 0) +
            this.tableaus.reduce((s,p) => s + p.length, 0) +
            this.stockpile.length +
            this.temporaryStacks.reduce((s,p) => s + p.length, 0);
        return total === 0;
    },

    checkGameOver() {
        if (this.currentPhase <= 4) return false;
        // Check all possible moves
        for (let i = 0; i < 4; i++) {
            const t = this.tableaus[i];
            // A reserve flip into an empty tableau is a legal move.
            if (!t.length && this.reserves[i].length) return false;
            if (!t.length) continue;
            const top = t[t.length - 1];
            if (this.canMoveToCenterFoundation(top)) return false;
            for (let j = 0; j < 4; j++) {
                if (this.canMoveToKingFoundation(top, j)) return false;
            }
            // Any valid sub-sequence may move, not just the top card.
            for (let k = 0; k < t.length; k++) {
                const subSeq = t.slice(k);
                if (!this.isValidSequence(subSeq)) continue;
                for (let j = 0; j < 4; j++) {
                    if (j !== i && this.canMoveToTableau(subSeq, j)) return false;
                }
            }
        }
        for (let i = 0; i < this.temporaryStacks.length; i++) {
            const st = this.temporaryStacks[i];
            if (!st.length) continue;
            const top = st[st.length - 1];
            if (this.canMoveToCenterFoundation(top)) return false;
            for (let j = 0; j < 4; j++) {
                if (this.canMoveToKingFoundation(top, j)) return false;
                if (this.canMoveToTableau([top], j)) return false;
            }
        }
        // Also check if foundation cards can move to tableaus (Rule 4)
        const foundations = [this.centralFoundation, ...this.kingFoundations];
        for (const f of foundations) {
            if (!f.length) continue;
            const top = f[f.length - 1];
            for (let j = 0; j < 4; j++) {
                if (this.canMoveToTableau([top], j)) return false;
            }
        }
        return true;
    },

    // ---- Hint ----
    findHint() {
        this.currentHints = this.calculateHints();
        return this.currentHints;
    },

    calculateHints() {
        // Hints are ranked by what a move accomplishes, not merely by
        // legality. A legal move that frees nothing, reveals nothing
        // and only covers a useful card is not a hint at all: e.g.
        // taking the 3 of hearts back off the central foundation to
        // cover a 4 of clubs in a tableau blocks that 4 from going
        // onto a King pile topped by the 5 of clubs, and gains
        // nothing. Such moves are filtered out, so "no hint" is an
        // honest answer instead of blinking a bad move.
        //
        // Priority tiers (lower is better; all hints sharing the top
        // tier blink):
        //   0  flip a reserve (reveals a covered card)
        //   1  frees a tableau for a reserve flip, exposes a card
        //      that can move to a foundation, or completes a sequence
        //   2  foundation progress from a temporary stack (reveals the
        //      card beneath / empties the stack, loses no landing
        //      spot), or emptying a tableau with no reserve left
        //   3  useful tableau building that reveals a temporary card
        //      or joins sequences without a lateral shuffle
        //   4  draw from the stockpile / consolidate for the next phase
        //   5  plain foundation progress from a tableau top that frees
        //      nothing and removes a landing spot: shown only when
        //      there is nothing better, not even a draw, because the
        //      card may be wanted elsewhere (a 4 of clubs may belong
        //      under a 5 of clubs on a King pile, not on the center)
        //   6  foundation card back to a tableau, only when it has an
        //      immediate payoff (see foundationToTableauPayoff)
        const hints = [];
        const seen = new Set();
        const add = (from, to, count, priority) => {
            // Never suggest undoing the move just made.
            if (this.lastMove && this.lastMove.from === to &&
                this.lastMove.to === from && this.lastMove.count === count) return;
            const key = `${from}|${to}|${count}`;
            if (seen.has(key)) return;
            seen.add(key);
            hints.push({ from, to, count, priority });
        };
        const foundationReady = (card) => !!card &&
            (this.canMoveToCenterFoundation(card) ||
             [0, 1, 2, 3].some(j => this.canMoveToKingFoundation(card, j)));

        // Reserve flips reveal a covered card: always first.
        for (let i = 0; i < 4; i++) {
            if (!this.tableaus[i].length && this.reserves[i].length) {
                add(`reserve-${i}`, `tableau-${i}`, 1, 0);
            }
        }

        // Tableau / temporary top card to a foundation.
        const foundationHint = (card, from, source) => {
            const targets = [];
            if (this.canMoveToCenterFoundation(card)) {
                targets.push({ to: 'ace-foundation', completes: card.rank === 'K' });
            }
            for (let j = 0; j < 4; j++) {
                if (this.canMoveToKingFoundation(card, j)) {
                    targets.push({ to: `king-${j}`, completes: card.rank === 'A' });
                }
            }
            for (const { to, completes } of targets) {
                let priority;
                if (completes || source.freesReserve || source.exposesFoundationCard) {
                    priority = 1;
                } else if (source.fromTemp || source.emptiesTableau) {
                    priority = 2;
                } else {
                    priority = 5; // plain progress, landing spot lost
                }
                add(from, to, 1, priority);
            }
        };
        for (let i = 0; i < 4; i++) {
            const t = this.tableaus[i];
            if (!t.length) continue;
            foundationHint(t[t.length - 1], `tableau-${i}`, {
                freesReserve: t.length === 1 && this.reserves[i].length > 0,
                emptiesTableau: t.length === 1,
                exposesFoundationCard: t.length > 1 && foundationReady(t[t.length - 2]),
            });
        }
        for (let i = 0; i < this.temporaryStacks.length; i++) {
            const st = this.temporaryStacks[i];
            if (!st.length) continue;
            foundationHint(st[st.length - 1], `temp-${i}`, { fromTemp: true });
        }

        // Temporary top card onto a tableau: useful when it reveals
        // the card beneath or empties the stack. Never park it in an
        // empty tableau that is waiting for its reserve flip.
        for (let i = 0; i < this.temporaryStacks.length; i++) {
            const st = this.temporaryStacks[i];
            if (!st.length) continue;
            const top = st[st.length - 1];
            for (let j = 0; j < 4; j++) {
                if (!this.canMoveToTableau([top], j)) continue;
                if (!this.tableaus[j].length && this.reserves[j].length) continue;
                add(`temp-${i}`, `tableau-${j}`, 1, this.tableaus[j].length ? 3 : 5);
            }
        }

        // Tableau to tableau, including multi-card sequences.
        for (let i = 0; i < 4; i++) {
            const t = this.tableaus[i];
            if (!t.length) continue;
            for (let k = 0; k < t.length; k++) {
                const subSeq = t.slice(k);
                if (!this.isValidSequence(subSeq)) continue;
                for (let j = 0; j < 4; j++) {
                    if (j === i || !this.canMoveToTableau(subSeq, j)) continue;
                    const target = this.tableaus[j];
                    if (!target.length) {
                        // Moving a whole pile into an empty space, or
                        // blocking a reserve flip, accomplishes nothing.
                        if (k === 0 || this.reserves[j].length) continue;
                        if (!foundationReady(t[k - 1])) continue;
                        add(`tableau-${i}`, `tableau-${j}`, subSeq.length, 1);
                        continue;
                    }
                    if (k === 0) {
                        // Whole pile moves: frees this tableau for its
                        // reserve flip, or at least consolidates.
                        add(`tableau-${i}`, `tableau-${j}`, subSeq.length,
                            this.reserves[i].length ? 1 : 3);
                        continue;
                    }
                    const oldParent = t[k - 1];
                    const newParent = target[target.length - 1];
                    // Lateral shuffle: same rank and color underneath,
                    // nothing exposed that was not already available.
                    if (oldParent.rank === newParent.rank &&
                        oldParent.color === newParent.color) continue;
                    add(`tableau-${i}`, `tableau-${j}`, subSeq.length,
                        foundationReady(oldParent) ? 1 : 3);
                }
            }
        }

        // Foundation top card back onto a tableau: only with an
        // immediate payoff, never just because it is legal. Covering
        // a tableau top blocks that card (it may be next onto a King
        // pile or the center), so the payoff must be real.
        const foundations = [
            { id: 'ace-foundation', pile: this.centralFoundation },
            ...this.kingFoundations.map((pile, i) => ({ id: `king-${i}`, pile })),
        ];
        for (const { id, pile } of foundations) {
            if (!pile.length) continue;
            const top = pile[pile.length - 1];
            for (let j = 0; j < 4; j++) {
                if (!this.canMoveToTableau([top], j)) continue;
                if (this.foundationToTableauPayoff(top, pile, j)) {
                    add(id, `tableau-${j}`, 1, 6);
                }
            }
        }

        // Drawing reveals new cards, so it outranks plain foundation
        // progress that frees nothing; consolidation likewise, but
        // neither pre-empts a genuinely useful move above.
        if (this.stockpile.length && this.currentPhase <= 4) {
            add('stockpile', null, 1, 4);
        } else if (this.currentPhase <= 4 &&
                   this.temporaryStacks.some(s => s.length)) {
            add('stockpile', null, 1, 4);
        }

        hints.sort((a, b) => a.priority - b.priority);
        return hints;
    },

    // Would moving a foundation top card onto tableau j immediately
    // enable something that is not possible now?
    foundationToTableauPayoff(card, foundationPile, j) {
        // It can then move on to another foundation (e.g. center to a
        // King pile via the tableau).
        const otherFoundation = card.suit && (
            (foundationPile !== this.centralFoundation &&
             this.canMoveToCenterFoundation(card)) ||
            this.kingFoundations.some((kf, idx) =>
                kf !== foundationPile && this.canMoveToKingFoundation(card, idx)));
        if (otherFoundation) return true;

        // Exposing the card beneath it on the foundation lets a
        // visible card move onto that foundation.
        if (foundationPile.length > 1) {
            const beneath = foundationPile[foundationPile.length - 2];
            const visible = [
                ...this.tableaus.filter(t => t.length).map(t => t[t.length - 1]),
                ...this.temporaryStacks.filter(s => s.length).map(s => s[s.length - 1]),
            ];
            const fits = foundationPile === this.centralFoundation
                ? (c) => c.suit === beneath.suit && c.rankValue === beneath.rankValue + 1
                : (c) => c.suit === beneath.suit && c.rankValue === beneath.rankValue - 1;
            if (visible.some(c => c !== card && fits(c))) return true;
        }

        return false;
    }
};

// ============================================
// UI RENDERING
// ============================================

function createCardEl(card, cardIndex = 0) {
    const el = document.createElement('div');
    const deckClass = `deck-${card.deckIndex || 0}`;
    el.className = `card ${card.color} ${card.faceUp ? 'face-up' : 'face-down'} ${deckClass}`;
    el.id = card.id;
    el.style.setProperty('--card-index', cardIndex);

    if (card.faceUp) {
        const rankMap = { 'A': 'ace', 'J': 'jack', 'Q': 'queen', 'K': 'king' };
        const fileNameRank = rankMap[card.rank] || card.rank;
        const svgPath = `assets/Cards/SVG-cards-1.3/SVG-cards-1.3/${fileNameRank.toLowerCase()}_of_${card.suit.toLowerCase()}.svg`;
        
        el.innerHTML = `
            <div class="card-face">
                <img src="${svgPath}" alt="${card.rank} of ${card.suit}" style="width: 100%; height: 100%; object-fit: contain;">
            </div>
        `;
    } else {
        el.innerHTML = `<div class="card-back"></div>`;
    }
    return el;
}

function renderPile(el, cards, cascade = false, fanLayout = null) {
    el.innerHTML = '';

    if (cascade && fanLayout) {
        // CSS turns these steps into the per-card margins for each fan
        // direction; buried gaps shrink before playable ones do.
        el.style.setProperty('--fan-buried-step', `${fanLayout.buriedStep}px`);
        el.style.setProperty('--fan-playable-step', `${fanLayout.playableStep}px`);
        el.dataset.fanBuriedStep = fanLayout.buriedStep.toFixed(2);
        el.dataset.fanPlayableStep = fanLayout.playableStep.toFixed(2);
        el.dataset.fanTotal = fanLayout.total.toFixed(2);
        // East/West piles need their real width so the board grid
        // accounts for the fan instead of letting it overflow sideways.
        if (el.id === 'tableau-2' || el.id === 'tableau-3') {
            el.style.width = `${fanLayout.total}px`;
        }
    }

    cards.forEach((card, i) => {
        const cardEl = createCardEl(card, cascade ? i : 0);

        if (cascade && fanLayout) {
            const playable = i >= fanLayout.firstPlayableIndex;
            cardEl.classList.add(playable ? 'tableau-playable' : 'tableau-buried');
            cardEl.className += playable ? ' tableau-playable' : ' tableau-buried';
        }

        if (!cascade && i < cards.length - 1) {
            cardEl.style.display = 'none';
        }
        el.appendChild(cardEl);
        
        // Add Sequence Hover Listeners
        if (card.faceUp) {
            cardEl.onmouseenter = () => highlightSequence(el.id, i, true);
            cardEl.onmouseleave = () => highlightSequence(el.id, i, false);
        }
    });
}

function highlightSequence(pileId, cardIndex, active) {
    const pileEl = document.getElementById(pileId);
    if (!pileEl) return;
    const cardEls = pileEl.querySelectorAll('.card');
    
    // Highlight target card and everything above it
    for (let i = cardIndex; i < cardEls.length; i++) {
        cardEls[i].classList.toggle('sequence-hover', active);
    }
}

function renderAll() {
    // Reserves
    for (let i = 0; i < 4; i++) {
        const el = document.getElementById(`reserve-${i}`);
        el.onclick = () => { game.flipReserve(i); };
        el.style.cursor = game.tableaus[i].length === 0 && game.reserves[i].length > 0 ? 'pointer' : 'default';
        renderPile(el, game.reserves[i]);
        // Count badge: reserves are face-down, so show how many cards
        // are left (10 down to 0). Prepended so the top card stays the
        // pile's :last-child for hint highlighting. renderAll runs on
        // flip/undo/redo/new game, so the count always matches state.
        const count = game.reserves[i].length;
        const badge = document.createElement('span');
        badge.className = 'reserve-count' + (count === 0 ? ' reserve-count-empty' : '');
        badge.textContent = String(count);
        el.prepend(badge);
        el.classList.toggle('reserve-empty', count === 0);
        el.dataset.count = String(count);
        el.title = count === 0 ? 'Reserve empty' : `Reserve: ${count} card${count === 1 ? '' : 's'} left`;
    }

    // Tableaus: fan spacing adapts to the playing area, compressing
    // buried cards first so long piles fit in every direction.
    const fanSpace = tableauFanSpace();
    for (let i = 0; i < 4; i++) {
        const el = document.getElementById(`tableau-${i}`);
        const vertical = i < 2;
        const layout = tableauFanLayout(
            game.tableaus[i].length,
            playableTableauCount(game.tableaus[i]),
            fanSpace.available[i],
            vertical ? fanSpace.cardHeight : fanSpace.cardWidth,
            vertical ? fanSpace.cardHeight * 0.3 : fanSpace.cardWidth * 0.4);
        el.dataset.fanAvailable = fanSpace.available[i].toFixed(2);
        renderPile(el, game.tableaus[i], true, layout);
    }

    // Ace foundation
    const aceEl = document.getElementById('ace-foundation');
    renderPile(aceEl, game.centralFoundation);

    // King foundations
    for (let i = 0; i < 4; i++) {
        const kEl = document.getElementById(`king-${i}`);
        renderPile(kEl, game.kingFoundations[i]);
    }

    // Stockpile
    const stockEl = document.getElementById('stockpile');
    renderPile(stockEl, game.stockpile);

    // Temporary stacks
    const tempContainer = document.getElementById('temp-stacks-container');
    tempContainer.innerHTML = '';
    game.temporaryStacks.forEach((stack, i) => {
        const el = document.createElement('div');
        el.className = 'pile';
        el.id = `temp-${i}`;
        el.dataset.pile = `temp-${i}`;
        el.dataset.label = `Stack ${i + 1}`;
        renderPile(el, stack);
        tempContainer.appendChild(el);
    });

    document.getElementById('phase-display').textContent =
        game.currentPhase <= 4 ? `Phase: ${game.currentPhase}/4` : 'All Phases Done';

    // Seed Display
    const seedDisplay = document.getElementById('seed-display');
    if (seedDisplay) {
        seedDisplay.textContent = `Game #${game.currentSeed}`;
    }

    // Toolbar buttons
    document.getElementById('btn-undo').disabled = !game.undoStack.length;
    document.getElementById('btn-redo').disabled = !game.redoStack.length;

    // Check win/game over
    if (game.hasStarted && game.isGameWon) {
        const elapsed = Math.floor((Date.now() - game.startTime) / 1000);
        const mins = Math.floor(elapsed / 60);
        const secs = elapsed % 60;
        document.getElementById('win-stats').textContent =
            `Moves: ${game.moveCount} | Time: ${mins}m ${secs}s`;
        document.getElementById('overlay-win').classList.remove('hidden');
    } else if (game.hasStarted && game.checkGameOver()) {
        if (game.currentPhase >= 4 && game.stockpile.length === 0) {
            document.getElementById('overlay-vintage-gameover').classList.remove('hidden');
        } else {
            document.getElementById('overlay-gameover').classList.remove('hidden');
        }
    }

    // Apply Hints if active
    document.querySelectorAll('.hint-source, .hint-target').forEach(el => {
        el.classList.remove('hint-source', 'hint-target');
    });
    
    if (game.currentHints && game.currentHints.length > 0) {
        // Show ALL hints that share the highest priority level (Issue 6 Refinement)
        const topPriority = game.currentHints[0].priority;
        const bestHints = game.currentHints.filter(h => h.priority === topPriority);

        bestHints.forEach(hint => {
            if (hint.from) {
                const pileEl = document.getElementById(hint.from);
                if (pileEl) {
                    const cardEls = pileEl.querySelectorAll('.card');
                    const count = hint.count || 1;
                    
                    if (cardEls.length > 0) {
                        for (let i = Math.max(0, cardEls.length - count); i < cardEls.length; i++) {
                            cardEls[i].classList.add('hint-source');
                        }
                    } else {
                        pileEl.classList.add('hint-source');
                    }
                }
            }
            if (hint.to) {
                const pileEl = document.getElementById(hint.to);
                if (pileEl) {
                    const topCard = pileEl.querySelector('.card:last-child');
                    if (topCard) topCard.classList.add('hint-target');
                    else pileEl.classList.add('hint-target');
                }
            }
        });
    }

    // Rebind drag events
    bindDragEvents();
}

// ============================================
// DRAG AND DROP
// ============================================

let dragData = null; // { cards, fromPile, fromType, fromEl }

function parsePileId(id) {
    if (id.startsWith('tableau-')) return { type: 'tableau', index: parseInt(id.split('-')[1]) };
    if (id.startsWith('reserve-')) return { type: 'reserve', index: parseInt(id.split('-')[1]) };
    if (id.startsWith('temp-')) return { type: 'temp', index: parseInt(id.split('-')[1]) };
    if (id === 'ace-foundation') return { type: 'ace', index: 0 };
    if (id.startsWith('king-')) return { type: 'king', index: parseInt(id.split('-')[1]) };
    return null;
}

function bindDragEvents() {
    // Tableau cards: draggable from any card downward (if valid sequence)
    for (let i = 0; i < 4; i++) {
        const pile = game.tableaus[i];
        const pileEl = document.getElementById(`tableau-${i}`);
        const cardEls = pileEl.querySelectorAll('.card');

        cardEls.forEach((cardEl, cardIndex) => {
            const card = pile[cardIndex];
            if (!card || !card.faceUp) return;

            cardEl.ondblclick = (e) => {
                e.preventDefault();
                if (cardIndex === pile.length - 1) {
                    if (game.autoMove(card, i, 'tableau')) renderAll();
                }
            };

            cardEl.onpointerdown = (e) => {
                // e.button is 0 for touch or left-click
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                cardEl.setPointerCapture(e.pointerId);

                const cardsToGrab = pile.slice(cardIndex);
                // Sequence Drag Fix - Issue 1
                if (!game.isValidSequence(cardsToGrab)) {
                    // Fallback: If clicking a card that isn't head of a sequence, 
                    // check if user intended to just grab the top-most card
                    if (cardIndex === pile.length - 1) {
                        // Grab single card
                    } else {
                        return; 
                    }
                }

                let isDragging = false;
                const startX = e.clientX;
                const startY = e.clientY;

                const onMove = (moveEv) => {
                    if (!isDragging) {
                        const dx = moveEv.clientX - startX;
                        const dy = moveEv.clientY - startY;
                        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                            isDragging = true;
                            startDrag(e, cardsToGrab, i, 'tableau', pileEl, cardIndex);
                            onDragMove(moveEv);
                        }
                    } else {
                        onDragMove(moveEv);
                    }
                };

                const onUp = (upEv) => {
                    cardEl.releasePointerCapture(e.pointerId);
                    document.removeEventListener('pointermove', onMove);
                    document.removeEventListener('pointerup', onUp);
                    if (isDragging) {
                        onDragEnd(upEv);
                    }
                };

                document.addEventListener('pointermove', onMove);
                document.addEventListener('pointerup', onUp);
            };
        });
    }

    // Temporary stack top cards
    game.temporaryStacks.forEach((stack, i) => {
        if (!stack.length) return;
        const pileEl = document.getElementById(`temp-${i}`);
        if (!pileEl) return;
        const cardEl = pileEl.querySelector('.card:last-child');
        if (!cardEl) return;
        const card = stack[stack.length - 1];

        cardEl.ondblclick = (e) => {
            e.preventDefault();
            if (game.autoMove(card, i, 'temp')) renderAll();
        };

        cardEl.onpointerdown = (e) => {
            // e.button is 0 for touch or left-click
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            cardEl.setPointerCapture(e.pointerId);
            
            let isDragging = false;
            const startX = e.clientX;
            const startY = e.clientY;

            const onMove = (moveEv) => {
                if (!isDragging) {
                    const dx = moveEv.clientX - startX;
                    const dy = moveEv.clientY - startY;
                    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                        isDragging = true;
                        startDrag(e, [card], i, 'temp', pileEl, stack.length - 1);
                        onDragMove(moveEv);
                    }
                } else {
                    onDragMove(moveEv);
                }
            };

            const onUp = (upEv) => {
                cardEl.releasePointerCapture(e.pointerId);
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onUp);
                if (isDragging) {
                    onDragEnd(upEv);
                }
            };

            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
        };
    });

    // Foundation and King Piles: draggable if not empty (Rule 4)
    const foundationPiles = [
        { el: document.getElementById('ace-foundation'), type: 'ace', index: 0 },
        { el: document.getElementById('king-0'), type: 'king', index: 0 },
        { el: document.getElementById('king-1'), type: 'king', index: 1 },
        { el: document.getElementById('king-2'), type: 'king', index: 2 },
        { el: document.getElementById('king-3'), type: 'king', index: 3 }
    ];

    foundationPiles.forEach(pileObj => {
        const pileEl = pileObj.el;
        if (!pileEl) return;
        const pileArray = game.getArray(pileObj.index, pileObj.type);
        if (!pileArray.length) return;

        const cardEl = pileEl.querySelector('.card:last-child');
        if (!cardEl) return;
        const card = pileArray[pileArray.length - 1];

        cardEl.onpointerdown = (e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            cardEl.setPointerCapture(e.pointerId);

            let isDragging = false;
            const startX = e.clientX;
            const startY = e.clientY;

            const onMove = (moveEv) => {
                if (!isDragging) {
                    const dx = moveEv.clientX - startX;
                    const dy = moveEv.clientY - startY;
                    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                        isDragging = true;
                        startDrag(e, [card], pileObj.index, pileObj.type, pileEl, pileArray.length - 1);
                        onDragMove(moveEv);
                    }
                } else {
                    onDragMove(moveEv);
                }
            };

            const onUp = (upEv) => {
                cardEl.releasePointerCapture(e.pointerId);
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onUp);
                if (isDragging) {
                    onDragEnd(upEv);
                }
            };

            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
        };
    });

    // Stockpile click to draw
    const stockEl = document.getElementById('stockpile');
    stockEl.onclick = () => { game.drawCard(); renderAll(); };
    stockEl.style.cursor = 'pointer';
}

function startDrag(e, cards, fromIndex, fromType, pileEl, startCardIndex) {
    dragData = { cards, fromPile: fromIndex, fromType, fromEl: pileEl, startCardIndex };

    // Mark dragging cards
    const cardEls = pileEl.querySelectorAll('.card');
    for (let i = startCardIndex; i < cardEls.length; i++) {
        cardEls[i].classList.add('dragging');
    }

    // Build ghost
    const ghost = document.getElementById('drag-ghost');
    ghost.innerHTML = '';
    ghost.classList.remove('hidden');
    
    let isRotated = false;
    let offsetProp = 'top';
    let offsetStep = 22;

    if (fromType === 'tableau') {
        if (fromIndex === 0) { offsetProp = 'top'; offsetStep = -22; isRotated = true; } // North
        if (fromIndex === 1) { offsetProp = 'top'; offsetStep = 22; isRotated = true; }  // South
        if (fromIndex === 2) { offsetProp = 'left'; offsetStep = -22; isRotated = false; } // West
        if (fromIndex === 3) { offsetProp = 'left'; offsetStep = 22; isRotated = false; }  // East
    }

    cards.forEach((c, i) => {
        const el = createCardEl(c, 0);
        el.style.position = 'absolute';
        
        if (isRotated) {
            el.style.transform = 'rotate(90deg)';
        }
        
        el.style[offsetProp] = `${i * offsetStep}px`;
        if (offsetProp === 'top') el.style.left = '0';
        if (offsetProp === 'left') el.style.top = '0';
        
        ghost.appendChild(el);
    });

    // Center ghost on cursor based on rotation
    if (isRotated) {
        ghost.style.left = `${e.clientX - 45}px`;
        ghost.style.top = `${e.clientY - 32}px`;
    } else {
        ghost.style.left = `${e.clientX - 32}px`;
        ghost.style.top = `${e.clientY - 45}px`;
    }

    // Highlight valid drop targets
    highlightDropTargets(cards);
}

function onDragMove(e) {
    const ghost = document.getElementById('drag-ghost');
    let isRotated = false;
    
    if (dragData && dragData.fromType === 'tableau') {
        if (dragData.fromPile === 0 || dragData.fromPile === 1) isRotated = true;
    }

    if (isRotated) {
        ghost.style.left = `${e.clientX - 45}px`;
        ghost.style.top = `${e.clientY - 32}px`;
    } else {
        ghost.style.left = `${e.clientX - 32}px`;
        ghost.style.top = `${e.clientY - 45}px`;
    }
}

function onDragEnd(e) {
    const ghost = document.getElementById('drag-ghost');
    ghost.classList.add('hidden');

    // Find drop target reliably by checking the DOM element under the cursor
    let pileEl = null;
    
    // Hide ghost temporarily to ensure we don't hit it (even though it has pointer-events: none, it's safer)
    ghost.style.display = 'none';
    
    const targetElement = document.elementFromPoint(e.clientX, e.clientY);
    if (targetElement) {
        pileEl = targetElement.closest('.pile');
    }
    
    ghost.style.display = '';

    // Fallback: Check bounding rects of piles if elementFromPoint didn't hit a pile directly (e.g. empty space in flex container)
    if (!pileEl) {
        const piles = document.querySelectorAll('.pile');
        for (const p of piles) {
            const rect = p.getBoundingClientRect();
            if (e.clientX >= rect.left && e.clientX <= rect.right &&
                e.clientY >= rect.top && e.clientY <= rect.bottom) {
                pileEl = p;
                break;
            }
        }
    }

    let dropped = false;
    if (pileEl && pileEl.dataset.pile) {
        const parsed = parsePileId(pileEl.dataset.pile);
        if (parsed) {
            dropped = tryDrop(parsed, pileEl);
        }
    }

    clearHighlights();
    
    // Always clear drag data and re-render to ensure UI consistency
    dragData = null;
    renderAll();
}

function tryDrop(target, targetEl) {
    if (!dragData) return false;
    const { cards, fromPile, fromType } = dragData;

    // If dropping on source pile, return true (we just won't call moveCards)
    if (target.type === fromType && target.index === fromPile) {
        return true;
    }

    if (target.type === 'ace' && cards.length === 1 && game.canMoveToCenterFoundation(cards[0])) {
        game.moveCards(cards, fromPile, fromType, 0, 'ace');
        return true;
    }
    if (target.type === 'king' && cards.length === 1 && game.canMoveToKingFoundation(cards[0], target.index)) {
        game.moveCards(cards, fromPile, fromType, target.index, 'king');
        return true;
    }
    if (target.type === 'tableau' && game.canMoveToTableau(cards, target.index)) {
        game.moveCards(cards, fromPile, fromType, target.index, 'tableau');
        return true;
    }
    return false;
}

function highlightDropTargets(cards) {
    // Center foundation
    if (cards.length === 1 && game.canMoveToCenterFoundation(cards[0])) {
        document.getElementById('ace-foundation').classList.add('drop-valid');
    }
    // King foundations
    for (let i = 0; i < 4; i++) {
        if (cards.length === 1 && game.canMoveToKingFoundation(cards[0], i)) {
            document.getElementById(`king-${i}`).classList.add('drop-valid');
        }
    }
    // Tableaus
    for (let i = 0; i < 4; i++) {
        if (game.canMoveToTableau(cards, i)) {
            document.getElementById(`tableau-${i}`).classList.add('drop-valid');
        }
    }
}

function clearHighlights() {
    document.querySelectorAll('.drop-valid').forEach(el => el.classList.remove('drop-valid'));
}

// ============================================
// HINT
// ============================================

function showHint() {
    const timeSinceMove = Date.now() - game.lastMoveTime;
    if (timeSinceMove < game.hintCooldown) {
        // Provide feedback that the player should "think"
        const btn = document.getElementById('btn-hint');
        btn.classList.add('cooldown');
        setTimeout(() => btn.classList.remove('cooldown'), 300);
        return;
    }
    const hints = game.findHint();
    renderAll();
    if (!hints.length) {
        // No useful move to suggest: say so instead of blinking a
        // legal-but-pointless one.
        const btn = document.getElementById('btn-hint');
        const label = btn.querySelector('.btn-label');
        btn.title = 'No useful move found';
        if (label) {
            label.textContent = 'No hint';
            setTimeout(() => { label.textContent = 'Hint'; }, 1500);
        }
    }
}

// ============================================
// OVERLAYS
// ============================================

function hideOverlays() {
    document.getElementById('overlay-win').classList.add('hidden');
    document.getElementById('overlay-gameover').classList.add('hidden');
}

// ============================================
// EVENT BINDINGS
// ============================================

document.getElementById('btn-undo').onclick = () => { game.undo(); renderAll(); };
document.getElementById('btn-redo').onclick = () => { game.redo(); renderAll(); };
document.getElementById('btn-hint').onclick = () => { showHint(); };

// Tableau fans re-compress when the playing area changes size.
if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('resize', () => { if (game.hasStarted) renderAll(); });
}

document.getElementById('btn-new').onclick = () => { game.startNewGame(); renderAll(); };

document.getElementById('btn-replay-seed').onclick = () => {
    const seedInput = document.getElementById('seed-input');
    seedInput.value = game.currentSeed;
    document.getElementById('overlay-seed').classList.remove('hidden');
    seedInput.focus();
};

document.getElementById('btn-seed-cancel').onclick = () => {
    document.getElementById('overlay-seed').classList.add('hidden');
};

document.getElementById('btn-seed-confirm').onclick = () => {
    const seedInput = document.getElementById('seed-input').value;
    if (seedInput && !isNaN(seedInput)) {
        document.getElementById('overlay-seed').classList.add('hidden');
        game.startNewGame(parseInt(seedInput));
        renderAll();
    }
};

// ============================================
// CARD BACKS + USER MANUAL
// ============================================

// The shoe holds two decks. Every choice below is a pair of ordinary,
// clearly contrasting colors -- one back for deck 0, one for deck 1 --
// so a player can always tell the decks apart while cards are covered.
// Backs are drawn with CSS patterns, not images, to keep the page light.
const CARD_BACK_PAIRS = [
    { id: 'classic-red-blue', name: 'Classic Red & Blue', pattern: 'diamonds',
      colors: ['#b91c1c', '#1d4ed8'], inks: ['rgba(255,255,255,0.55)', 'rgba(255,255,255,0.55)'] },
    { id: 'black-white', name: 'Black & White', pattern: 'dots',
      colors: ['#171717', '#f8fafc'], inks: ['rgba(255,255,255,0.65)', 'rgba(23,23,23,0.55)'] },
    { id: 'green-gold', name: 'Green & Gold', pattern: 'stripes',
      colors: ['#15803d', '#eab308'], inks: ['rgba(255,255,255,0.5)', 'rgba(92,64,0,0.5)'] },
    { id: 'purple-orange', name: 'Purple & Orange', pattern: 'rings',
      colors: ['#7e22ce', '#f97316'], inks: ['rgba(255,255,255,0.55)', 'rgba(255,255,255,0.6)'] },
    { id: 'teal-coral', name: 'Teal & Coral', pattern: 'checker',
      colors: ['#0f766e', '#fb7185'], inks: ['rgba(255,255,255,0.5)', 'rgba(255,255,255,0.65)'] },
    { id: 'burgundy-cream', name: 'Burgundy & Cream', pattern: 'diagonal',
      colors: ['#7f1d1d', '#fef3c7'], inks: ['rgba(254,243,199,0.6)', 'rgba(127,29,29,0.5)'] },
];
const CARD_BACK_STORAGE_KEY = 'kloudio-card-backs';
let currentCardBackPair = CARD_BACK_PAIRS[0];

function storedCardBackPairId() {
    try {
        if (typeof localStorage !== 'undefined') {
            return localStorage.getItem(CARD_BACK_STORAGE_KEY);
        }
    } catch (e) { /* storage unavailable: fall back to the default */ }
    return null;
}

function applyCardBackPair(pairId, remember = true) {
    const pair = CARD_BACK_PAIRS.find(p => p.id === pairId) || CARD_BACK_PAIRS[0];
    currentCardBackPair = pair;
    document.body.dataset.cardBackPair = pair.id;
    document.body.dataset.backPattern = pair.pattern;
    document.body.style.setProperty('--back-0', pair.colors[0]);
    document.body.style.setProperty('--back-1', pair.colors[1]);
    document.body.style.setProperty('--back-0-ink', pair.inks[0]);
    document.body.style.setProperty('--back-1-ink', pair.inks[1]);
    if (remember) {
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem(CARD_BACK_STORAGE_KEY, pair.id);
            }
        } catch (e) { /* choice still applies for this visit */ }
    }
    // Keep the icon button preview and menu selection in sync.
    document.querySelectorAll('#btn-card-backs .mini-back').forEach((mini, i) => {
        mini.style.backgroundColor = pair.colors[i];
        mini.style.color = pair.inks[i];
        mini.dataset.pattern = pair.pattern;
    });
    document.querySelectorAll('#card-back-menu .card-back-option').forEach(option => {
        const selected = option.dataset.pairId === pair.id;
        option.classList.toggle('selected', selected);
        option.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
    return pair;
}

function buildCardBackMenu() {
    const menu = document.getElementById('card-back-menu');
    if (!menu) return;
    menu.innerHTML = '';
    for (const pair of CARD_BACK_PAIRS) {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'card-back-option';
        option.dataset.pairId = pair.id;
        option.title = pair.name;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-label', pair.name);
        option.setAttribute('aria-selected', 'false');
        for (let deck = 0; deck < 2; deck++) {
            const mini = document.createElement('span');
            mini.className = `mini-back deck-${deck}`;
            mini.style.backgroundColor = pair.colors[deck];
            mini.style.color = pair.inks[deck];
            mini.dataset.pattern = pair.pattern;
            option.appendChild(mini);
        }
        const label = document.createElement('span');
        label.className = 'card-back-name';
        label.textContent = pair.name;
        option.appendChild(label);
        option.onclick = () => {
            applyCardBackPair(pair.id);
            setCardBackMenuOpen(false);
        };
        menu.appendChild(option);
    }
}

function setCardBackMenuOpen(open) {
    const menu = document.getElementById('card-back-menu');
    const button = document.getElementById('btn-card-backs');
    if (!menu || !button) return;
    menu.classList.toggle('hidden', !open);
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function isCardBackMenuOpen() {
    const menu = document.getElementById('card-back-menu');
    return !!menu && !menu.classList.contains('hidden');
}

buildCardBackMenu();
applyCardBackPair(storedCardBackPairId() || CARD_BACK_PAIRS[0].id, false);

const cardBackButton = document.getElementById('btn-card-backs');
if (cardBackButton) {
    cardBackButton.onclick = (event) => {
        if (event && event.stopPropagation) event.stopPropagation();
        setCardBackMenuOpen(!isCardBackMenuOpen());
    };
}
if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('click', (event) => {
        const picker = document.getElementById('card-back-picker');
        if (isCardBackMenuOpen() && picker && event.target &&
            picker.contains && !picker.contains(event.target)) {
            setCardBackMenuOpen(false);
        }
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            setCardBackMenuOpen(false);
            closeManual();
        }
    });
}

// The manual hides behind a small "?" in the corner: help for those
// who follow the clue and find where to ask for it.
function openManual() {
    const overlay = document.getElementById('overlay-manual');
    if (overlay) overlay.classList.remove('hidden');
}
function closeManual() {
    const overlay = document.getElementById('overlay-manual');
    if (overlay) overlay.classList.add('hidden');
}
const manualButton = document.getElementById('btn-manual');
if (manualButton) manualButton.onclick = () => openManual();
const manualClose = document.getElementById('btn-manual-close');
if (manualClose) manualClose.onclick = () => closeManual();
const manualDone = document.getElementById('btn-manual-done');
if (manualDone) manualDone.onclick = () => closeManual();
const manualOverlay = document.getElementById('overlay-manual');
if (manualOverlay) {
    manualOverlay.onclick = (event) => {
        if (event.target === manualOverlay) closeManual();
    };
}

// Initial call with a slight delay for the 'Strategic Breath'
setTimeout(() => {
    game.startNewGame();
    renderAll();
}, 1000);
