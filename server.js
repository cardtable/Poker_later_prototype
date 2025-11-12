const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const PORT = process.env.PORT || 3000;

// ------------------ In-memory store ------------------
const rooms = new Map(); // code -> { code, ownerId, players:[], stage, ... }
const ALLOWED_VARIANTS = ['holdem', 'omaha', '5cardomaha', 'dealersChoice'];

// ------------------ Validation helpers ------------------
function normalizeBuyInCents(value) {
  // Accept numbers or numeric strings; return integer cents > 0, else null
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const cents = Math.round(n);
  if (!Number.isFinite(cents) || cents <= 0) return null;
  return cents;
}

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

// ------------------ Poker helpers ------------------
const SUITS = ['♣', '♦', '♥', '♠'];
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]; // 11=J, 12=Q, 13=K, 14=A

function createDeck() {
  const deck = [];
  for (let s = 0; s < 4; s++) {
    for (let r of RANKS) deck.push({ r, s });
  }
  // shuffle (Fisher-Yates)
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function cardToString(c) {
  const rankStr = c.r <= 10 ? String(c.r) : ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' })[c.r];
  return rankStr + SUITS[c.s];
}

function rankCounts(cards) {
  const m = new Map();
  for (const c of cards) m.set(c.r, (m.get(c.r) || 0) + 1);
  return m; // rank -> count
}

function suitGroups(cards) {
  const g = [[], [], [], []];
  for (const c of cards) g[c.s].push(c);
  return g; // array of arrays by suit
}

function uniqueSortedRanksDesc(cards) {
  const set = new Set(cards.map(c => c.r));
  const arr = Array.from(set).sort((a, b) => b - a);
  // Ace-low helper: use 1 to catch A-2-3-4-5 straights
  if (arr[0] === 14) arr.push(1);
  return arr;
}

function findStraightHigh(ranksDescUnique) {
  // return highest rank that completes a 5-card straight (A low straight returns 5)
  let run = 1;
  for (let i = 0; i < ranksDescUnique.length - 1; i++) {
    const a = ranksDescUnique[i];
    const b = ranksDescUnique[i + 1];
    if (a === b) continue; // already unique
    if (a === b + 1) {
      run++;
      if (run >= 5) return a + 4; // high card of the 5-long run
    } else {
      run = 1;
    }
  }
  return null;
}

function topNByRank(cards, n) {
  return [...cards].sort((a, b) => b.r - a.r).slice(0, n);
}

function evaluateBest7(cards7) {
  // Returns { cat, tiebreak } where cat: 8=StraightFlush,7=Quads,6=FullHouse,5=Flush,4=Straight,3=Trips,2=TwoPair,1=Pair,0=High
  // tiebreak: array of ranks high-to-low specific to category
  const bySuit = suitGroups(cards7);
  const flushSuit = bySuit.find(sg => sg.length >= 5);
  const ranksDesc = uniqueSortedRanksDesc(cards7);
  const straightHigh = findStraightHigh(ranksDesc);

  // Straight Flush
  if (flushSuit) {
    const flushRanksDesc = uniqueSortedRanksDesc(flushSuit);
    const sfHigh = findStraightHigh(flushRanksDesc);
    if (sfHigh) {
      return { cat: 8, tiebreak: [sfHigh] };
    }
  }

  // Rank counts for pairs/trips/quads
  const rc = rankCounts(cards7);
  const groups = {};
  for (const [r, cnt] of rc.entries()) {
    if (!groups[cnt]) groups[cnt] = [];
    groups[cnt].push(r);
  }
  for (const k in groups) groups[k].sort((a, b) => b - a);

  // Quads
  if (groups[4] && groups[4].length) {
    const quad = groups[4][0];
    const kicker = Math.max(...ranksDesc.filter(r => r !== quad));
    return { cat: 7, tiebreak: [quad, kicker] };
  }

  // Full House
  const hasTrips = groups[3] && groups[3].length;
  const hasPairs = groups[2] && groups[2].length;
  if (hasTrips && (hasPairs || groups[3].length >= 2)) {
    const trip = groups[3][0];
    const pair = (groups[3].length >= 2) ? groups[3][1] : groups[2][0];
    return { cat: 6, tiebreak: [trip, pair] };
  }

  // Flush
  if (flushSuit) {
    const top5 = topNByRank(flushSuit, 5).map(c => c.r);
    return { cat: 5, tiebreak: top5 };
  }

  // Straight
  if (straightHigh) {
    return { cat: 4, tiebreak: [straightHigh] };
  }

  // Trips
  if (hasTrips) {
    const trip = groups[3][0];
    const kickers = ranksDesc.filter(r => r !== trip).slice(0, 2);
    return { cat: 3, tiebreak: [trip, ...kickers] };
  }

  // Two Pair
  if (groups[2] && groups[2].length >= 2) {
    const [p1, p2] = groups[2].slice(0, 2);
    const kicker = ranksDesc.filter(r => r !== p1 && r !== p2)[0];
    return { cat: 2, tiebreak: [p1, p2, kicker] };
  }

  // One Pair
  if (groups[2] && groups[2].length === 1) {
    const p = groups[2][0];
    const kickers = ranksDesc.filter(r => r !== p).slice(0, 3);
    return { cat: 1, tiebreak: [p, ...kickers] };
  }

  // High Card
  return { cat: 0, tiebreak: ranksDesc.slice(0, 5) };
}

function compareHands(a, b) {
  if (a.cat !== b.cat) return a.cat - b.cat;
  const L = Math.max(a.tiebreak.length, b.tiebreak.length);
  for (let i = 0; i < L; i++) {
    const av = a.tiebreak[i] || 0, bv = b.tiebreak[i] || 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

// ------------------ Room / Game Logic ------------------
function defaultRoom(code, ownerId) {
  return {
    code,
    ownerId,
    variant: 'holdem', // default/next-hand variant; can be 'dealersChoice'
    handVariant: null, // actual variant for current hand
    stage: 'lobby', // lobby | chooseVariant | preflop | flop | turn | river | showdown | handOver
    players: [], // {id, socketId, name, stack, hand:[], folded, allIn, connected:true}
    pending: [], // {id, name, buyInCents}
    sevenTwoBounty: { enabled: false, amountCents: 100 },
    deck: [],
    community: [],
    pot: 0, // cents
    dealerIndex: -1,
    smallBlind: 10, // cents
    bigBlind: 20,  // cents
    currentBet: 0,
    minRaise: 20,
    bets: [],
    acted: [],
    currentPlayerIndex: -1,
    messages: [] // chat messages
  };
}

function findPlayerIndex(room, socketId) {
  return room.players.findIndex(p => p.socketId === socketId);
}

function nextActiveIndex(room, startIdx) {
  const n = room.players.length;
  for (let i = 1; i <= n; i++) {
    const idx = (startIdx + i) % n;
    const p = room.players[idx];
    if (!p) continue;
    if (!p.folded && !p.allIn && p.stack > 0) return idx;
  }
  // Fallback: any non-folded
  for (let i = 1; i <= n; i++) {
    const idx = (startIdx + i) % n;
    const p = room.players[idx];
    if (p && !p.folded) return idx;
  }
  return -1;
}

function activePlayers(room) {
  return room.players.filter(p => !p.folded);
}

function resetBetsActed(room) {
  room.bets = room.players.map(_ => 0);
  room.acted = room.players.map(p => p.folded || p.allIn ? true : false);
  room.currentBet = 0;
  room.minRaise = room.bigBlind;
}

function postBlind(room, idx, amount) {
  const p = room.players[idx];
  const post = Math.min(amount, p.stack);
  p.stack -= post;
  room.pot += post;
  room.bets[idx] += post;
  room.acted[idx] = true; // posting blind counts as action
}

function dealHoleCards(room, count) {
  for (let r = 0; r < count; r++) {
    for (const p of room.players) {
      p.hand.push(room.deck.pop());
    }
  }
}

function prepareNextDealer(room) {
  room.dealerIndex = (room.dealerIndex + 1 + room.players.length) % room.players.length;
}

function beginHandWithVariant(room, chosenVariant, rotateDealer) {
  room.handVariant = chosenVariant;
  room.stage = 'preflop';
  room.deck = createDeck();
  room.community = [];
  room.pot = 0;
  for (const p of room.players) {
    p.hand = [];
    p.folded = false;
    p.allIn = (p.stack === 0);
  }
  resetBetsActed(room);

  if (rotateDealer) prepareNextDealer(room);

  // deal
  let hole = 2;
  if (room.handVariant === 'omaha') hole = 4;
  else if (room.handVariant === '5cardomaha') hole = 5;
  dealHoleCards(room, hole);

  // blinds
  const sbIdx = nextActiveIndex(room, room.dealerIndex);
  const bbIdx = nextActiveIndex(room, sbIdx);
  postBlind(room, sbIdx, room.smallBlind);
  postBlind(room, bbIdx, room.bigBlind);
  room.currentBet = room.bigBlind;
  room.minRaise = room.bigBlind;
  room.currentPlayerIndex = nextActiveIndex(room, bbIdx);
}

function burn(room) {
  room.deck.pop();
}

function nextStreet(room) {
  if (room.stage === 'preflop') {
    burn(room);
    room.community.push(room.deck.pop(), room.deck.pop(), room.deck.pop());
    room.stage = 'flop';
  } else if (room.stage === 'flop') {
    burn(room); room.community.push(room.deck.pop());
    room.stage = 'turn';
  } else if (room.stage === 'turn') {
    burn(room); room.community.push(room.deck.pop());
    room.stage = 'river';
  }
  // reset bets and action
  resetBetsActed(room);
  room.currentPlayerIndex = nextActiveIndex(room, room.dealerIndex);
}

function everyoneActedAndMatched(room) {
  for (let i = 0; i < room.players.length; i++) {
    const p = room.players[i];
    if (p.folded || p.allIn) continue;
    if (!room.acted[i]) return false;
    if (room.bets[i] !== room.currentBet) return false;
  }
  return true;
}

function countUnfolded(room) {
  return room.players.filter(p => !p.folded).length;
}

function toPublicState(room, forSocketId) {
  // Personalized view where only you see your hole cards
  return {
    code: room.code,
    ownerId: room.ownerId,
    variant: room.variant,
    handVariant: room.handVariant,
    stage: room.stage,
    sevenTwoBounty: room.sevenTwoBounty,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      stack: p.stack,
      connected: p.connected,
      folded: p.folded,
      allIn: p.allIn,
      hand: (p.socketId === forSocketId || room.stage === 'showdown' || room.stage === 'handOver') ? p.hand.map(cardToString) : ['??', '??']
    })),
    pendingRequests: (forSocketId === room.ownerId) ? room.pending.map(r => ({ id: r.id, name: r.name, buyInCents: r.buyInCents })) : undefined,
    pot: room.pot,
    community: room.community.map(cardToString),
    dealerIndex: room.dealerIndex,
    smallBlind: room.smallBlind,
    bigBlind: room.bigBlind,
    currentBet: room.currentBet,
    minRaise: room.minRaise,
    bets: room.bets,
    acted: room.acted,
    currentPlayerIndex: room.currentPlayerIndex,
    messages: room.messages.slice(-50) // last 50 messages
  };
}

function broadcastRoom(room) {
  for (const p of room.players) {
    const state = toPublicState(room, p.socketId);
    io.to(p.socketId).emit('roomUpdated', state);
  }
}

function awardPotSimple(room) {
  // Evaluate all remaining players and award entire pot to best hand.
  // ⚠️ MVP: No side pots. Multi-way all-ins or uneven stacks aren’t fairly handled.
  const live = room.players
    .map((p, idx) => ({ p, idx }))
    .filter(x => !x.p.folded);
  if (live.length === 1) {
    live[0].p.stack += room.pot;
    room.pot = 0;
    room.stage = 'handOver';
    // 7-2 bounty does not apply if no showdown
    return;
  }
  // showdown
  const results = live.map(x => {
    const seven = x.p.hand.concat(room.community);
    return { idx: x.idx, eval: evaluateBest7(seven) };
  });
  results.sort((a, b) => compareHands(a.eval, b.eval)).reverse();
  const best = results[0].eval;
  const winners = results.filter(r => compareHands(r.eval, best) === 0).map(r => r.idx);
  const share = Math.floor(room.pot / winners.length);
  let remainder = room.pot - share * winners.length;
  for (const idx of winners) {
    room.players[idx].stack += share + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder--;
  }
  room.pot = 0;
  // Apply 7-2 bounty for Hold'em if enabled: opponents pay winner who showed 7-2 offsuit
  if (room.sevenTwoBounty?.enabled && room.handVariant === 'holdem') {
    const bounty = Math.max(0, room.sevenTwoBounty.amountCents | 0);
    if (bounty > 0) {
      // Identify winners who have exactly two hole cards 7 and 2 with different suits
      const sevenTwoWinners = winners.filter(wIdx => {
        const hand = room.players[wIdx].hand || [];
        if (hand.length !== 2) return false;
        const r1 = hand[0].r, r2 = hand[1].r;
        const s1 = hand[0].s, s2 = hand[1].s;
        const ranks = [r1, r2].sort((a,b)=>a-b).join(',');
        const is72 = ranks === '2,7';
        const offsuit = s1 !== s2;
        return is72 && offsuit;
      });
      for (const wIdx of sevenTwoWinners) {
        for (let i = 0; i < room.players.length; i++) {
          if (i === wIdx) continue;
          const payer = room.players[i];
          const pay = Math.min(bounty, payer.stack);
          if (pay > 0) {
            payer.stack -= pay;
            room.players[wIdx].stack += pay;
          }
        }
      }
    }
  }
  room.stage = 'handOver';
}

function maybeAdvance(room) {
  // If only one player remains, end immediately
  if (countUnfolded(room) <= 1) {
    awardPotSimple(room);
    return true;
  }
  // If betting round complete, move street or showdown
  if (everyoneActedAndMatched(room)) {
    if (room.stage === 'river') {
      room.stage = 'showdown';
      awardPotSimple(room);
    } else {
      nextStreet(room);
    }
    return true;
  }
  return false;
}

function advanceTurn(room) {
  if (maybeAdvance(room)) return;
  const idx = nextActiveIndex(room, room.currentPlayerIndex);
  room.currentPlayerIndex = idx;
}

io.on('connection', (socket) => {
  // create room
  socket.on('createRoom', ({ name, buyInCents }) => {
    const code = genRoomCode();
    const room = defaultRoom(code, socket.id);
    rooms.set(code, room);
    const normalized = normalizeBuyInCents(buyInCents);
    if (normalized === null) return socket.emit('errorMsg', 'Invalid buy-in amount');
    const player = { id: socket.id, socketId: socket.id, name: name?.trim() || 'Player', stack: normalized, hand: [], folded: false, allIn: false, connected: true };
    room.players.push(player);
    socket.join(code);
    broadcastRoom(room);
  });

  // request to join room (requires host approval)
  socket.on('requestJoin', ({ code, name, buyInCents }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return socket.emit('errorMsg', 'Room not found');
    if (room.stage !== 'lobby') return socket.emit('errorMsg', 'Game already started');
    const normalized = normalizeBuyInCents(buyInCents);
    if (normalized === null) return socket.emit('errorMsg', 'Invalid buy-in amount');
    // prevent duplicates
    const alreadyIn = room.players.some(p => p.id === socket.id);
    const alreadyPending = room.pending.some(p => p.id === socket.id);
    if (alreadyIn) return socket.emit('errorMsg', 'You are already in the room');
    if (alreadyPending) return;
    const req = { id: socket.id, name: name?.trim() || 'Player', buyInCents: normalized };
    room.pending.push(req);
    // notify host (owner)
    io.to(room.ownerId).emit('joinRequested', { code: room.code, requester: req });
    // optionally confirm to requester
    socket.emit('joinWaiting', { code: room.code });
    // update host state to show pending list
    const hostState = toPublicState(room, room.ownerId);
    io.to(room.ownerId).emit('roomUpdated', hostState);
  });

  // host approves a pending join
  socket.on('approveJoin', ({ code, requesterId }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return;
    if (room.ownerId !== socket.id) return; // only host
    if (room.stage !== 'lobby') return;
    const idx = room.pending.findIndex(p => p.id === requesterId);
    if (idx < 0) return;
    const req = room.pending.splice(idx, 1)[0];
    // create player and add
    const normalized = normalizeBuyInCents(req.buyInCents);
    if (normalized === null) return; // should not happen; silently drop
    const player = { id: req.id, socketId: req.id, name: req.name, stack: normalized, hand: [], folded: false, allIn: false, connected: true };
    room.players.push(player);
    // join their socket to the room
    const target = io.sockets.sockets.get(requesterId);
    if (target) {
      target.join(room.code);
      // send immediate state to the approved player
      const stateForPlayer = toPublicState(room, requesterId);
      io.to(requesterId).emit('joinApproved', { code: room.code, state: stateForPlayer });
    }
    // broadcast updated room to all current players (including new one next time)
    broadcastRoom(room);
    // also update host to reflect pending change (in case no players yet)
    const hostState = toPublicState(room, room.ownerId);
    io.to(room.ownerId).emit('roomUpdated', hostState);
  });

  // host rejects a pending join
  socket.on('rejectJoin', ({ code, requesterId }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return;
    if (room.ownerId !== socket.id) return;
    if (room.stage !== 'lobby') return;
    const idx = room.pending.findIndex(p => p.id === requesterId);
    if (idx < 0) return;
    const req = room.pending.splice(idx, 1)[0];
    io.to(req.id).emit('joinRejected', { code: room.code });
    // update host pending list
    const hostState = toPublicState(room, room.ownerId);
    io.to(room.ownerId).emit('roomUpdated', hostState);
  });

  // allow host to change variant at any time; if in-hand, applies next hand
  socket.on('setVariant', ({ code, variant }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return;
    if (room.ownerId !== socket.id) return;
    if (!ALLOWED_VARIANTS.includes(variant)) return;
    room.variant = variant;
    broadcastRoom(room);
  });

  // 7-2 bounty toggle/amount (host only, anytime)
  socket.on('setSevenTwoBounty', ({ code, enabled, amountCents }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return;
    if (room.ownerId !== socket.id) return;
    const amt = Number(amountCents);
    if (!Number.isFinite(amt) || amt < 0) return;
    room.sevenTwoBounty = { enabled: !!enabled, amountCents: Math.round(amt) };
    broadcastRoom(room);
  });

  // dealer chooses variant for this hand when in dealersChoice mode
  socket.on('dealerChooseVariant', ({ code, variant }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return;
    if (room.variant !== 'dealersChoice') return;
    if (room.stage !== 'chooseVariant') return;
    if (!['holdem','omaha','5cardomaha'].includes(variant)) return;
    const dealer = room.players[room.dealerIndex];
    if (!dealer || dealer.socketId !== socket.id) return; // only dealer
    beginHandWithVariant(room, variant, false);
    broadcastRoom(room);
  });

  socket.on('setBlinds', ({ code, smallBlind, bigBlind }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room || room.ownerId !== socket.id || room.stage !== 'lobby') return;
    room.smallBlind = Math.max(1, smallBlind | 0);
    room.bigBlind = Math.max(room.smallBlind * 2, bigBlind | 0);
    broadcastRoom(room);
  });

  socket.on('startGame', ({ code }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return;
    if (room.ownerId !== socket.id) return;
    if (room.players.length < 2) return socket.emit('errorMsg', 'Need at least 2 players');
    if (room.variant === 'dealersChoice') {
      prepareNextDealer(room);
      room.stage = 'chooseVariant';
      broadcastRoom(room);
    } else {
      beginHandWithVariant(room, room.variant, true);
      broadcastRoom(room);
    }
  });

  socket.on('playerAction', ({ code, action, amount }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return;
    const i = findPlayerIndex(room, socket.id);
    if (i < 0) return;
    if (room.players[i].folded || room.players[i].allIn) return;
    if (room.currentPlayerIndex !== i) return; // not your turn

    const p = room.players[i];
    const toCall = Math.max(0, room.currentBet - room.bets[i]);

    if (action === 'fold') {
      p.folded = true;
      room.acted[i] = true;
    } else if (action === 'check') {
      if (toCall !== 0) return; // illegal
      room.acted[i] = true;
    } else if (action === 'call') {
      const pay = Math.min(toCall, p.stack);
      p.stack -= pay; room.pot += pay; room.bets[i] += pay;
      if (p.stack === 0) p.allIn = true;
      room.acted[i] = true;
    } else if (action === 'bet' || action === 'raise') {
      const minNeeded = (room.currentBet === 0 ? room.bigBlind : room.minRaise);
      let add = Math.max(minNeeded, amount | 0);
      add = Math.min(add, p.stack);
      // pay toCall first, then raise add
      const totalPay = toCall + add;
      if (totalPay <= 0) return;
      if (totalPay > p.stack + room.bets[i]) {
        // clamp to stack: simple all-in (⚠️ side pots not handled)
      }
      // move chips
      const callPay = Math.min(toCall, p.stack);
      p.stack -= callPay; room.pot += callPay; room.bets[i] += callPay;
      const raisePay = Math.min(add, p.stack);
      p.stack -= raisePay; room.pot += raisePay; room.bets[i] += raisePay;
      const newBet = room.bets[i];
      room.minRaise = (room.currentBet === 0) ? raisePay : (newBet - room.currentBet);
      room.currentBet = newBet;
      if (p.stack === 0) p.allIn = true;
      // reset acted for others who are still eligible
      room.acted = room.players.map((pl, idx) => (idx === i || pl.folded || pl.allIn) ? true : false);
    } else {
      return; // unknown action
    }

    // next turn / street / showdown
    if (!maybeAdvance(room)) {
      advanceTurn(room);
    }
    broadcastRoom(room);
  });

  socket.on('nextHand', ({ code }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return;
    if (room.ownerId !== socket.id) return;
    if (room.stage !== 'handOver') return;
    if (room.variant === 'dealersChoice') {
      prepareNextDealer(room);
      room.stage = 'chooseVariant';
      broadcastRoom(room);
    } else {
      beginHandWithVariant(room, room.variant, true);
      broadcastRoom(room);
    }
  });

  // chat message
  socket.on('sendMessage', ({ code, message }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return;
    const player = room.players.find(p => p.socketId === socket.id);
    if (!player) return;

    const msg = message?.trim();
    if (!msg || msg.length > 200) return; // basic validation

    const chatMessage = {
      id: Date.now() + Math.random(),
      playerName: player.name,
      playerId: player.id,
      message: msg,
      timestamp: Date.now()
    };

    room.messages.push(chatMessage);
    // Keep only last 100 messages
    if (room.messages.length > 100) {
      room.messages = room.messages.slice(-100);
    }

    // Broadcast to all players in room
    io.to(room.code).emit('newMessage', chatMessage);
  });

  socket.on('disconnect', () => {
    for (const room of rooms.values()) {
      const i = findPlayerIndex(room, socket.id);
      if (i >= 0) {
        room.players[i].connected = false;
        broadcastRoom(room);
      }
    }
  });
});

server.listen(PORT, () => console.log(`Poker Room listening on http://localhost:${PORT}`));