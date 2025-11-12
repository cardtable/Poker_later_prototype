const socket = io();
let state = null; // latest room state
let previousCommunityCount = 0; // track community cards for animation
let messages = []; // chat messages
let my = { code: null, name: '', buyInCents: 2000 }; // defaults

socket.on('roomUpdated', (s) => {
  state = s;
  if (s.messages) messages = s.messages;
  render();
});
socket.on('errorMsg', (m) => { alert(m); });
socket.on('newMessage', (msg) => {
  messages.push(msg);
  if (messages.length > 50) messages = messages.slice(-50);
  updateChat();
});
// Join approval flow events
socket.on('joinWaiting', ({ code }) => {
  alert(`Join request sent to host for room ${code}. Waiting for approval...`);
});
socket.on('joinApproved', ({ code, state: approvedState }) => {
  state = approvedState;
  render();
});
socket.on('joinRejected', ({ code }) => {
  alert(`Your request to join room ${code} was rejected by the host.`);
});

function cents(n) { return '$' + (n / 100).toFixed(2); }
function suitClass(sym) { return sym === '♣' ? 'club' : sym === '♠' ? 'spade' : sym === '♦' ? 'diamond' : 'heart'; }
function cardSpan(cs, newCardIndex = -1) {
  if (!cs) return '';
  return cs.map((t, i) => {
    if (t === '??') return `<span class="card hidden">??</span>`;
    const suit = t.slice(-1), rank = t.slice(0, -1);
    const dealClass = (i === newCardIndex) ? 'dealing' : '';
    const delay = (i === newCardIndex) ? `style="animation-delay: 0.1s"` : '';
    return `<span class="card ${suitClass(suit)} ${dealClass}" ${delay}>${rank}${suit}</span>`;
  }).join('');
}

function chipValue(amount) {
  if (amount >= 10000) return { class: 'chip-red', text: cents(amount) };
  if (amount >= 2500) return { class: 'chip-yellow', text: cents(amount) };
  if (amount >= 500) return { class: 'chip-blue', text: cents(amount) };
  return { class: 'chip-green', text: cents(amount) };
}

function chipSpan(amount) {
  if (amount <= 0) return '';
  const chip = chipValue(amount);
  return `<span class="chip ${chip.class}">${chip.text}</span>`;
}

function meIndex() { if (!state) return -1; return state.players.findIndex(p => p.name === my.name && p.hand.some(() => true)); }
function iAmOwner() { return state && state.ownerId && state.ownerId === (state.players.find(p => p.name === my.name)?.id); }
function myIndex() { return state ? state.players.findIndex(p => p.id === socket.id) : -1; }

function getNewCardIndex(currentCount) {
  // Only animate the newest card
  if (currentCount > previousCommunityCount) {
    const newIndex = currentCount - 1;
    previousCommunityCount = currentCount;
    return newIndex;
  }
  return -1;
}

function updateChat() {
  const chatMessages = document.getElementById('chatMessages');
  if (!chatMessages) return;

  chatMessages.innerHTML = messages.map(msg => {
    const time = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `
      <div class="flex items-start gap-2">
        <div class="w-6 h-6 bg-gradient-to-br from-blue-400 to-purple-500 rounded-full flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
          ${msg.playerName.charAt(0).toUpperCase()}
        </div>
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2">
            <span class="font-medium text-xs">${msg.playerName}</span>
            <span class="text-slate-400 text-xs">${time}</span>
          </div>
          <div class="text-white text-sm break-words">${msg.message}</div>
        </div>
      </div>
    `;
  }).join('');

  // Scroll to bottom
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function sendMessage() {
  const input = document.getElementById('chatInput');
  const message = input?.value?.trim();
  if (!message || !state) return;

  socket.emit('sendMessage', { code: state.code, message });
  input.value = '';
}

function render() {
  const el = document.getElementById('screen');
  if (!state) {
    el.innerHTML = introScreen();
    bindIntro();
    return;
  }

  // Reset community card count on new hand
  if (state.stage === 'preflop' && state.community.length === 0) {
    previousCommunityCount = 0;
  }

  if (state.stage === 'lobby') {
    el.innerHTML = lobbyScreen(state);
    bindLobby();
  } else {
    el.innerHTML = tableScreen(state);
    bindTable();
  }
}

function introScreen() {
  return `
  <div class="h-full flex items-center justify-center p-4">
    <div class="max-w-4xl w-full">
      <div class="text-center mb-6">
        <h2 class="text-2xl font-bold mb-2 bg-gradient-to-r from-yellow-400 to-orange-500 bg-clip-text text-transparent">
          Welcome to the Table
        </h2>
        <p class="text-slate-300 text-sm">Create or join a room to start playing poker with friends</p>
      </div>
    
      <div class="grid gap-4 md:grid-cols-2">
        <div class="glass-panel p-4 rounded-xl">
          <div class="flex items-center mb-3">
            <div class="w-6 h-6 bg-gradient-to-br from-green-400 to-emerald-500 rounded flex items-center justify-center mr-2">
              <span class="text-sm">+</span>
            </div>
            <h3 class="text-lg font-bold">Create Room</h3>
          </div>
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-medium text-slate-300 mb-1">Your Name</label>
              <input id="nameC" class="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white placeholder-slate-400 focus:border-green-400 focus:ring-1 focus:ring-green-400/20 transition-all text-sm" placeholder="Enter your name" />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-300 mb-1">Buy-in Amount</label>
              <input id="buyinC" class="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white placeholder-slate-400 focus:border-green-400 focus:ring-1 focus:ring-green-400/20 transition-all text-sm" placeholder="20.00" />
            </div>
            <button id="createBtn" class="w-full action-btn primary border px-3 py-2 rounded font-medium text-sm mt-3">
              Create Room
            </button>
          </div>
        </div>
        
        <div class="glass-panel p-4 rounded-xl">
          <div class="flex items-center mb-3">
            <div class="w-6 h-6 bg-gradient-to-br from-blue-400 to-blue-500 rounded flex items-center justify-center mr-2">
              <span class="text-sm">→</span>
            </div>
            <h3 class="text-lg font-bold">Join Room</h3>
          </div>
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-medium text-slate-300 mb-1">Room Code</label>
              <input id="codeJ" class="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white placeholder-slate-400 focus:border-blue-400 focus:ring-1 focus:ring-blue-400/20 transition-all uppercase tracking-widest text-center text-lg font-bold" placeholder="ABCD2" maxlength="5" />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-300 mb-1">Your Name</label>
              <input id="nameJ" class="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white placeholder-slate-400 focus:border-blue-400 focus:ring-1 focus:ring-blue-400/20 transition-all text-sm" placeholder="Enter your name" />
            </div>
            <div>
              <label class="block text-xs font-medium text-slate-300 mb-1">Buy-in Amount</label>
              <input id="buyinJ" class="w-full bg-white/10 border border-white/20 rounded-lg px-3 py-2 text-white placeholder-slate-400 focus:border-blue-400 focus:ring-1 focus:ring-blue-400/20 transition-all text-sm" placeholder="20.00" />
            </div>
            <button id="joinBtn" class="w-full action-btn primary border px-3 py-2 rounded font-medium text-sm mt-3">
              Join Room
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

function bindIntro() {
  document.getElementById('createBtn').onclick = () => {
    const name = document.getElementById('nameC').value || 'Player';
    const buyInCents = Math.round(parseFloat(document.getElementById('buyinC').value || '20') * 100);
    my.name = name; my.buyInCents = buyInCents;
    socket.emit('createRoom', { name, buyInCents });
  };
  document.getElementById('joinBtn').onclick = () => {
    const code = (document.getElementById('codeJ').value || '').toUpperCase();
    const name = document.getElementById('nameJ').value || 'Player';
    const buyInCents = Math.round(parseFloat(document.getElementById('buyinJ').value || '20') * 100);
    my.name = name; my.buyInCents = buyInCents; my.code = code;
    socket.emit('requestJoin', { code, name, buyInCents });
  };
}

function lobbyScreen(s) {
  const ownerBadge = (pid) => pid === s.ownerId ? '<span class="dealer-button text-xs px-2 py-1 rounded-full ml-2">Host</span>' : '';
  return `
  <div class="h-full flex items-center justify-center p-4">
    <div class="max-w-4xl w-full">
      <div class="glass-panel p-6 rounded-2xl">
        <div class="flex items-center justify-between mb-6">
          <div class="text-center">
            <div class="text-slate-300 text-xs uppercase tracking-wide mb-1">Room Code</div>
            <div class="text-2xl font-bold tracking-widest bg-gradient-to-r from-yellow-400 to-orange-500 bg-clip-text text-transparent">
              ${s.code}
            </div>
            <div class="text-slate-400 text-xs mt-1">Share this code with friends</div>
          </div>
          
          <div class="glass-panel p-4 rounded-xl">
            <div class="text-slate-300 font-medium text-sm mb-2">Blinds Configuration</div>
            <div class="flex items-center gap-2">
              <div class="flex items-center gap-1">
                <label class="text-xs text-slate-300">Small:</label>
                <input id="sb" type="number" min="1" class="w-16 bg-white/10 border border-white/20 rounded px-2 py-1 text-white text-center text-sm" value="${s.smallBlind}" ${s.ownerId === socket.id ? '' : 'disabled'} />
              </div>
              <span class="text-slate-400">/</span>
              <div class="flex items-center gap-1">
                <label class="text-xs text-slate-300">Big:</label>
                <input id="bb" type="number" min="2" class="w-16 bg-white/10 border border-white/20 rounded px-2 py-1 text-white text-center text-sm" value="${s.bigBlind}" ${s.ownerId === socket.id ? '' : 'disabled'} />
              </div>
              <button id="saveBlinds" class="action-btn secondary border px-3 py-1 rounded text-xs ${s.ownerId === socket.id ? '' : 'opacity-50 cursor-not-allowed'}">
                Save
              </button>
            </div>
          </div>
        </div>

        ${s.ownerId === socket.id && s.pendingRequests && s.pendingRequests.length ? `
        <div class="mb-6">
          <h3 class="text-lg font-bold mb-3 text-slate-200">Join Requests (${s.pendingRequests.length})</h3>
          <div class="space-y-2">
            ${s.pendingRequests.map(r => `
            <div class="player-seat p-3 rounded-xl flex items-center justify-between">
              <div class="flex items-center gap-2">
                <div class="w-8 h-8 bg-gradient-to-br from-emerald-400 to-teal-500 rounded-full flex items-center justify-center text-white font-bold mr-1 text-sm">
                  ${r.name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <div class="font-semibold text-slate-800 text-sm">${r.name}</div>
                  <div class="text-xs text-slate-600">Buy-in: ${cents(r.buyInCents)}</div>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <button class="action-btn primary border px-2 py-1 rounded text-xs" data-approve="${r.id}">Approve</button>
                <button class="action-btn danger border px-2 py-1 rounded text-xs" data-reject="${r.id}">Reject</button>
              </div>
            </div>
            `).join('')}
          </div>
        </div>` : ''}

        <div class="mb-6">
          <h3 class="text-lg font-bold mb-3 text-slate-200">Players (${s.players.length})</h3>
          <div class="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
            ${s.players.map((p, i) => `
              <div class="player-seat p-3 rounded-xl">
                <div class="flex items-center justify-between mb-2">
                  <div class="flex items-center">
                    <div class="w-8 h-8 bg-gradient-to-br from-blue-400 to-purple-500 rounded-full flex items-center justify-center text-white font-bold mr-2 text-sm">
                      ${p.name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div class="font-semibold text-slate-800 flex items-center text-sm">
                        ${p.name} ${ownerBadge(p.id)}
                      </div>
                      <div class="text-xs text-slate-600">Seat ${i + 1}</div>
                    </div>
                  </div>
                  <div class="text-right">
                    ${chipSpan(p.stack)}
                  </div>
                </div>
                <div class="w-full bg-slate-200 rounded-full h-1.5">
                  <div class="bg-gradient-to-r from-green-400 to-emerald-500 h-1.5 rounded-full" style="width: ${Math.min(100, (p.stack / 10000) * 100)}%"></div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="flex items-center justify-between">
          <div class="flex items-center gap-3">
            <label class="text-slate-300 font-medium text-sm">Game Variant:</label>
            <select id="variant" class="bg-white/10 border border-white/20 rounded px-3 py-1 text-white text-sm ${s.ownerId === socket.id ? '' : 'opacity-50 cursor-not-allowed'}" ${s.ownerId === socket.id ? '' : 'disabled'}>
              <option value="holdem" ${s.variant === 'holdem' ? 'selected' : ''}>Texas Hold'em</option>
              <option value="omaha" ${s.variant === 'omaha' ? 'selected' : ''}>Omaha (4 cards)</option>
              <option value="5cardomaha" ${s.variant === '5cardomaha' ? 'selected' : ''}>5 Card Omaha</option>
              <option value="dealersChoice" ${s.variant === 'dealersChoice' ? 'selected' : ''}>Dealer's Choice</option>
            </select>
          </div>
          
          <button id="startBtn" class="action-btn primary border px-4 py-2 rounded font-medium text-sm ${s.ownerId === socket.id && s.players.length >= 2 ? '' : 'opacity-50 cursor-not-allowed'}">
            ${s.players.length < 2 ? `Need ${2 - s.players.length} more player${2 - s.players.length > 1 ? 's' : ''}` : 'Start Game'}
          </button>
        </div>

        <div class="mt-4 glass-panel p-3 rounded">
          <div class="flex items-center gap-3">
            <label class="text-slate-300 font-medium text-sm">7-2 Bounty:</label>
            <input id="bntyEnable" type="checkbox" ${s.sevenTwoBounty?.enabled && s.ownerId === socket.id ? 'checked' : ''} ${s.ownerId === socket.id ? '' : 'disabled'} />
            <label class="text-slate-300 text-sm">Amount</label>
            <input id="bntyAmt" type="number" min="0" class="w-24 bg-white/10 border border-white/20 rounded px-2 py-1 text-white text-center text-sm" value="${s.sevenTwoBounty?.amountCents ?? 100}" ${s.ownerId === socket.id ? '' : 'disabled'} />
            <button id="bntySave" class="action-btn secondary border px-3 py-1 rounded text-xs ${s.ownerId === socket.id ? '' : 'opacity-50 cursor-not-allowed'}">Save</button>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

function bindLobby() {
  const s = state;
  const variantSel = document.getElementById('variant');
  if (variantSel) variantSel.onchange = () => socket.emit('setVariant', { code: s.code, variant: variantSel.value });
  const saveBlinds = document.getElementById('saveBlinds');
  if (saveBlinds) saveBlinds.onclick = () => {
    const smallBlind = parseInt(document.getElementById('sb').value || '10', 10);
    const bigBlind = parseInt(document.getElementById('bb').value || '20', 10);
    socket.emit('setBlinds', { code: s.code, smallBlind, bigBlind });
  };
  const bntySave = document.getElementById('bntySave');
  if (bntySave) bntySave.onclick = () => {
    const enabled = !!document.getElementById('bntyEnable').checked;
    const amountCents = Math.max(0, parseInt(document.getElementById('bntyAmt').value || '100', 10));
    socket.emit('setSevenTwoBounty', { code: s.code, enabled, amountCents });
  };
  const startBtn = document.getElementById('startBtn');
  if (startBtn) startBtn.onclick = () => socket.emit('startGame', { code: s.code });
  // bind approve/reject for host
  if (s.ownerId === socket.id) {
    document.querySelectorAll('[data-approve]').forEach(btn => {
      btn.addEventListener('click', () => {
        const requesterId = btn.getAttribute('data-approve');
        socket.emit('approveJoin', { code: s.code, requesterId });
      });
    });
    document.querySelectorAll('[data-reject]').forEach(btn => {
      btn.addEventListener('click', () => {
        const requesterId = btn.getAttribute('data-reject');
        socket.emit('rejectJoin', { code: s.code, requesterId });
      });
    });
  }
}

function tableScreen(s) {
  const myIdx = s.players.findIndex(p => p.id === socket.id);
  const turn = s.currentPlayerIndex;
  const streetTitle = s.stage === 'preflop' ? 'Pre-Flop' : s.stage === 'flop' ? 'Flop' : s.stage === 'turn' ? 'Turn' : s.stage === 'river' ? 'River' : s.stage === 'showdown' ? 'Showdown' : 'Hand Complete';

  return `
  <div class="flex flex-col" style="height: calc(100vh - 80px);">
    <!-- Main Content Grid -->
    <div class="flex-1 grid grid-cols-12 gap-3 p-3 min-h-0">
      
      <!-- Left Sidebar - My Hand & Actions -->
      <div class="col-span-3 flex flex-col space-y-2 overflow-hidden">
        <!-- My Hand -->
        ${myIdx >= 0 ? `
        <div class="glass-panel p-2 rounded-xl flex-shrink-0">
          <h3 class="text-xs font-medium text-center mb-1">Your Hand</h3>
          <div class="flex justify-center mb-1">
            ${cardSpan(s.players[myIdx].hand)}
          </div>
          <div class="text-center text-xs">
            <div class="flex justify-between">
              <span class="text-slate-300">Stack:</span>
              <span>${chipSpan(s.players[myIdx].stack)}</span>
            </div>
            ${s.bets[myIdx] > 0 ? `
            <div class="flex justify-between">
              <span class="text-slate-300">Bet:</span>
              <span>${chipSpan(s.bets[myIdx])}</span>
            </div>` : ''}
          </div>
        </div>
        ` : ''}
        
        <!-- Action Panel -->
        <div class="glass-panel p-2 rounded-xl flex-shrink-0">
          <h3 class="text-xs font-medium mb-1 text-center">Your Action</h3>
          ${actionPanel(s)}
          
          ${s.stage === 'handOver' && s.ownerId === socket.id ? `
          <div class="text-center mt-2">
            <button id="nextHand" class="action-btn primary border px-3 py-1 rounded font-medium text-xs w-full">
              Deal Next Hand
            </button>
          </div>` : ''}
        </div>

        <!-- Other Players -->
        <div class="glass-panel p-2 rounded-xl flex-1 overflow-y-auto min-h-0">
          <h3 class="text-xs font-medium text-slate-300 mb-1">Other Players</h3>
          <div class="space-y-1">
            ${s.players.filter((p, idx) => idx !== myIdx).map((p, originalIdx) => {
              const idx = s.players.findIndex(player => player.id === p.id);
              const isDealer = (idx === s.dealerIndex);
              const isTurn = (idx === turn && !['handOver', 'showdown'].includes(s.stage));
              const currentBet = s.bets[idx] || 0;
              
              return `
              <div class="player-seat ${isTurn ? 'active' : ''} ${p.folded ? 'folded' : ''} p-1.5 rounded relative text-xs">
                ${isDealer ? '<div class="dealer-button absolute -top-1 -right-1 w-3 h-3 rounded-full flex items-center justify-center text-xs font-bold">D</div>' : ''}
                
                <div class="flex items-center gap-1 mb-0.5">
                  <div class="w-4 h-4 bg-gradient-to-br from-blue-400 to-purple-500 rounded-full flex items-center justify-center text-white text-xs font-bold">
                    ${p.name.charAt(0).toUpperCase()}
                  </div>
                  <div class="flex-1 min-w-0">
                    <div class="font-medium text-slate-800 truncate text-xs">${p.name}</div>
                  </div>
                </div>
                
                <div class="flex items-center justify-between text-xs">
                  <span class="text-slate-600">Stack:</span>
                  <span>${chipSpan(p.stack)}</span>
                </div>
                ${currentBet > 0 ? `
                <div class="flex items-center justify-between text-xs">
                  <span class="text-slate-600">Bet:</span>
                  <span>${chipSpan(currentBet)}</span>
                </div>` : ''}
                
                ${p.allIn ? '<div class="text-center text-xs font-bold text-red-600">ALL IN</div>' : ''}
                ${p.folded ? '<div class="text-center text-xs font-bold text-slate-500">FOLDED</div>' : ''}
              </div>`;
            }).join('')}
          </div>
        </div>
      </div>

      <!-- Center - Table -->
      <div class="col-span-6 flex flex-col">
        <!-- Table Header -->
        <div class="flex items-center justify-between mb-2">
          <div class="glass-panel px-2 py-1 rounded">
            <div class="text-white/80 text-xs">Room ${s.code}</div>
          </div>
          <div class="text-center">
            <div class="text-base font-bold text-white mb-1">${streetTitle}</div>
          </div>
          <div class="flex items-center gap-2">
            <div class="glass-panel px-2 py-1 rounded">
              <div class="text-white/80 text-xs">Blinds ${chipSpan(s.smallBlind)}/${chipSpan(s.bigBlind)}</div>
            </div>
            ${s.ownerId === socket.id ? `
            <div class="glass-panel px-2 py-1 rounded flex items-center gap-1">
              <label class="text-white/80 text-xs">Next:</label>
              <select id="variantInGame" class="bg-white/10 border border-white/20 rounded px-2 py-0.5 text-white text-xs">
                <option value="holdem" ${s.variant === 'holdem' ? 'selected' : ''}>Hold'em</option>
                <option value="omaha" ${s.variant === 'omaha' ? 'selected' : ''}>Omaha</option>
                <option value="5cardomaha" ${s.variant === '5cardomaha' ? 'selected' : ''}>5-Card Omaha</option>
                <option value="dealersChoice" ${s.variant === 'dealersChoice' ? 'selected' : ''}>Dealer's Choice</option>
              </select>
            </div>` : ''}
          </div>
        </div>

        <!-- Poker Table -->
        <div class="poker-table rounded-2xl p-4 flex-1 flex flex-col justify-center">
          ${s.stage === 'chooseVariant' ? `
          <div class="mb-3 text-center">
            <div class="text-sm text-white/90 mb-2">Dealer's Choice: ${s.players[s.dealerIndex]?.name || 'Dealer'} chooses a variant for this hand.</div>
            ${socket.id === s.players[s.dealerIndex]?.id ? `
            <div class="inline-flex items-center gap-2">
              <select id="dealerChoiceTable" class="bg-white/10 border border-white/20 rounded px-3 py-1 text-white text-sm">
                <option value="holdem">Texas Hold'em</option>
                <option value="omaha">Omaha (4 cards)</option>
                <option value="5cardomaha">5 Card Omaha</option>
              </select>
              <button id="chooseVariantBtnTable" class="action-btn primary border px-3 py-1 rounded text-xs">Deal Hand</button>
            </div>` : `
            <div class="text-xs text-white/80">Waiting for dealer to choose...</div>
            `}
          </div>` : ''}
          <!-- Community Cards -->
          <div class="community-cards text-center">
            <div class="flex justify-center">
              ${cardSpan(s.community, getNewCardIndex(s.community.length))}
            </div>
            <div class="mt-2 text-sm font-bold">Pot: ${chipSpan(s.pot)}</div>
          </div>
        </div>
      </div>

      <!-- Right Sidebar - Chat -->
      <div class="col-span-3 flex flex-col">
        <div class="glass-panel p-3 rounded-xl flex-1 flex flex-col">
          <div class="flex items-center justify-between mb-2">
            <h4 class="font-medium text-sm">Table Chat</h4>
            <div class="text-xs text-slate-400">${messages.length} messages</div>
          </div>
          <div id="chatMessages" class="flex-1 overflow-y-auto mb-2 space-y-1 text-xs"></div>
          <div class="flex gap-1">
            <input id="chatInput" class="flex-1 bg-white/10 border border-white/20 rounded px-2 py-1 text-white text-xs placeholder-slate-400" placeholder="Type a message..." maxlength="200" />
            <button id="chatSend" class="action-btn primary border px-2 py-1 rounded text-xs">Send</button>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

function actionPanel(s) {
  const meIdx = s.players.findIndex(p => p.id === socket.id);
  if (meIdx < 0) return '<div class="text-center text-slate-300 text-xs">You are not seated at this table.</div>';

  const me = s.players[meIdx];
  if (s.stage === 'handOver') return '<div class="text-center text-slate-300 text-xs">Hand is complete. Waiting for next hand...</div>';
  if (me.folded) return '<div class="text-center text-slate-300 text-xs">You folded this hand.</div>';
  if (s.currentPlayerIndex !== meIdx) return '<div class="text-center text-slate-300 text-xs">Waiting for other players...</div>';

  const toCall = Math.max(0, s.currentBet - (s.bets[meIdx] || 0));
  const canCheck = toCall === 0;

  return `
  <div class="space-y-2">
    <!-- Action Buttons -->
    <div class="space-y-1">
      <button data-act="fold" class="action-btn danger border px-3 py-2 rounded font-medium text-sm w-full">
        Fold
      </button>
      
      ${canCheck ? `
      <button data-act="check" class="action-btn secondary border px-3 py-2 rounded font-medium text-sm w-full">
        Check
      </button>` : `
      <button data-act="call" class="action-btn primary border px-3 py-2 rounded font-medium text-sm w-full">
        Call ${chipSpan(toCall)}
      </button>`}
    </div>
    
    <!-- Betting Controls -->
    ${canCheck || toCall < me.stack ? `
    <div class="glass-panel p-2 rounded">
      <div class="space-y-1">
        <input id="${canCheck ? 'betAmt' : 'raiseAmt'}" type="number" min="${canCheck ? s.bigBlind : s.minRaise}" step="${s.bigBlind}" 
               class="w-full bg-white/10 border border-white/20 rounded px-2 py-1 text-white text-center text-sm" 
               placeholder="${canCheck ? 'Bet amount' : 'Raise amount'}" />
        <button data-act="${canCheck ? 'bet' : 'raise'}" class="action-btn primary border px-3 py-2 rounded font-medium text-sm w-full">
          ${canCheck ? 'Bet' : 'Raise'}
        </button>
      </div>
    </div>` : ''}
  </div>`;
}

function bindTable() {
  const s = state;
  const elNext = document.getElementById('nextHand');
  if (elNext) elNext.onclick = () => socket.emit('nextHand', { code: s.code });

  // Chat functionality (always visible now)
  const chatSend = document.getElementById('chatSend');
  const chatInput = document.getElementById('chatInput');
  
  if (chatSend) chatSend.onclick = sendMessage;
  if (chatInput) {
    chatInput.onkeypress = (e) => {
      if (e.key === 'Enter') sendMessage();
    };
  }

  // Update chat immediately
  updateChat();

  const root = document.getElementById('screen');
  const variantSel = document.getElementById('variantInGame');
  if (variantSel) {
    variantSel.onchange = () => socket.emit('setVariant', { code: s.code, variant: variantSel.value });
  }
  root.querySelectorAll('[data-act]').forEach(btn => {
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-act');
      if (act === 'fold') socket.emit('playerAction', { code: s.code, action: 'fold' });
      if (act === 'check') socket.emit('playerAction', { code: s.code, action: 'check' });
      if (act === 'call') socket.emit('playerAction', { code: s.code, action: 'call' });
      if (act === 'bet') {
        const v = parseInt(document.getElementById('betAmt').value || s.bigBlind, 10);
        socket.emit('playerAction', { code: s.code, action: 'bet', amount: v });
      }
      if (act === 'raise') {
        const v = parseInt(document.getElementById('raiseAmt').value || s.minRaise, 10);
        socket.emit('playerAction', { code: s.code, action: 'raise', amount: v });
      }
    });
  });
}

render();