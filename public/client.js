const socket = io();
let state = null; // latest room state
let my = { code: null, name: '', buyInCents: 2000 }; // defaults

socket.on('roomUpdated', (s) => { state = s; render(); });
socket.on('errorMsg', (m) => { alert(m); });

function cents(n){ return (n/100).toFixed(2); }
function suitClass(sym){ return sym==='♣'?'club':sym==='♠'?'spade':sym==='♦'?'diamond':'heart'; }
function cardSpan(cs){
  if (!cs) return '';
  return cs.map(t=>{
    if (t==='??') return `<span class="card bg-slate-200" style="opacity:0.7;">??</span>`;
    const suit = t.slice(-1), rank = t.slice(0, -1);
    return `<span class="card ${suitClass(suit)}" style="box-shadow:0 2px 8px rgba(0,0,0,0.12);">${rank}${suit}</span>`;
  }).join('');
}

function meIndex(){ if (!state) return -1; return state.players.findIndex(p=>p.name===my.name && p.hand.some(()=>true)); }
function iAmOwner(){ return state && state.ownerId && state.ownerId === (state.players.find(p=>p.name===my.name)?.id); }
function myIndex(){ return state ? state.players.findIndex(p=>p.id===socket.id) : -1; }

function render(){
  const el = document.getElementById('screen');
  if (!state){
    el.innerHTML = introScreen();
    bindIntro();
    return;
  }
  if (state.stage === 'lobby') {
    el.innerHTML = lobbyScreen(state);
    bindLobby();
  } else {
    el.innerHTML = tableScreen(state);
    bindTable();
  }
}

function introScreen(){
  return `
  <div class="grid gap-4 md:grid-cols-2">
    <div class="p-4 rounded-2xl border bg-white shadow">
      <h2 class="font-semibold mb-3">Create a Room</h2>
      <div class="space-y-3">
        <input id="nameC" class="w-full border rounded px-3 py-2" placeholder="Your name" />
        <input id="buyinC" class="w-full border rounded px-3 py-2" placeholder="Buy-in (e.g. 20.00)" />
        <button id="createBtn" class="px-4 py-2 rounded-xl bg-black text-white">Create Room</button>
      </div>
    </div>
    <div class="p-4 rounded-2xl border bg-white shadow">
      <h2 class="font-semibold mb-3">Join a Room</h2>
      <div class="space-y-3">
        <input id="codeJ" class="w-full border rounded px-3 py-2" placeholder="Room code (e.g. ABCD2)" />
        <input id="nameJ" class="w-full border rounded px-3 py-2" placeholder="Your name" />
        <input id="buyinJ" class="w-full border rounded px-3 py-2" placeholder="Buy-in (e.g. 20.00)" />
        <button id="joinBtn" class="px-4 py-2 rounded-xl bg-black text-white">Join Room</button>
      </div>
    </div>
  </div>`;
}

function bindIntro(){
  document.getElementById('createBtn').onclick = () => {
    const name = document.getElementById('nameC').value || 'Player';
    const buyInCents = Math.round(parseFloat(document.getElementById('buyinC').value || '20') * 100);
    my.name = name; my.buyInCents = buyInCents;
    socket.emit('createRoom', { name, buyInCents });
  };
  document.getElementById('joinBtn').onclick = () => {
    const code = (document.getElementById('codeJ').value||'').toUpperCase();
    const name = document.getElementById('nameJ').value || 'Player';
    const buyInCents = Math.round(parseFloat(document.getElementById('buyinJ').value || '20') * 100);
    my.name = name; my.buyInCents = buyInCents; my.code = code;
    socket.emit('joinRoom', { code, name, buyInCents });
  };
}

function lobbyScreen(s){
  const ownerBadge = (pid) => pid===s.ownerId ? '<span class="text-xs text-white bg-amber-500 px-2 py-0.5 rounded ml-2">Owner</span>' : '';
  return `
  <div class="p-4 rounded-2xl border bg-white shadow">
    <div class="flex items-center justify-between">
      <div>
        <div class="text-slate-500 text-sm">Room Code</div>
        <div class="text-2xl font-bold tracking-widest">${s.code}</div>
      </div>
      <div class="flex items-center gap-2">
        <div class="text-sm">Blinds:</div>
        <input id="sb" type="number" min="1" class="w-20 border rounded px-2 py-1" value="${s.smallBlind}" ${s.ownerId===socket.id?'':'disabled'} />
        <span class="text-sm">/</span>
        <input id="bb" type="number" min="2" class="w-20 border rounded px-2 py-1" value="${s.bigBlind}" ${s.ownerId===socket.id?'':'disabled'} />
        <button id="saveBlinds" class="px-3 py-1 rounded bg-slate-900 text-white ${s.ownerId===socket.id?'':'opacity-50 cursor-not-allowed'}">Save</button>
      </div>
    </div>

    <div class="mt-4 grid md:grid-cols-3 gap-3">
      ${s.players.map(p=>`
        <div class="border rounded-xl p-3 bg-slate-50 flex items-center justify-between">
          <div>
            <div class="font-semibold">${p.name} ${ownerBadge(p.id)}</div>
            <div class="text-sm text-slate-500">Stack: $${cents(p.stack)}</div>
          </div>
        </div>`).join('')}
    </div>

    <div class="mt-4 flex items-center gap-3">
      <label class="text-sm">Variant</label>
      <select id="variant" class="border rounded px-2 py-1" ${s.ownerId===socket.id?'':'disabled'}>
        <option value="holdem" ${s.variant==='holdem'?'selected':''}>Texas Hold'em (No-Limit)</option>
        <option value=\"omaha\" ${s.variant==='omaha'?'selected':''}>Omaha (4 cards)</option>
        <option value=\"5cardomaha\" ${s.variant==='5cardomaha'?'selected':''}>5 Card Omaha (Big O)</option>
      </select>
      <button id="startBtn" class="ml-auto px-4 py-2 rounded-xl bg-black text-white ${s.ownerId===socket.id && s.players.length>=2 ? '' : 'opacity-50 cursor-not-allowed'}">Start Game</button>
    </div>
  </div>`;
}

function bindLobby(){
  const s = state;
  const variantSel = document.getElementById('variant');
  if (variantSel) variantSel.onchange = () => socket.emit('setVariant', { code: s.code, variant: variantSel.value });
  const saveBlinds = document.getElementById('saveBlinds');
  if (saveBlinds) saveBlinds.onclick = () => {
    const smallBlind = parseInt(document.getElementById('sb').value||'10',10);
    const bigBlind = parseInt(document.getElementById('bb').value||'20',10);
    socket.emit('setBlinds', { code: s.code, smallBlind, bigBlind });
  };
  const startBtn = document.getElementById('startBtn');
  if (startBtn) startBtn.onclick = () => socket.emit('startGame', { code: s.code });
}

function tableScreen(s){
  const me = s.players.find(p=>p.id===socket.id);
  const myIdx = s.players.findIndex(p=>p.id===socket.id);
  const turn = s.currentPlayerIndex;
  const streetTitle = s.stage==='preflop'?'Preflop': s.stage==='flop'?'Flop': s.stage==='turn'?'Turn': s.stage==='river'?'River': s.stage==='showdown'?'Showdown':'Hand Over';
  return `
  <div class="grid gap-6 md:grid-cols-3">
    <div class="md:col-span-2 p-6 rounded-2xl border bg-white shadow-lg">
      <div class="flex items-center justify-between mb-2">
        <div class="text-sm text-slate-600">Room <span class="font-semibold">${s.code}</span></div>
        <div class="text-sm text-slate-600">Blinds <span class="chip">$${cents(s.smallBlind)}</span>/<span class="chip">$${cents(s.bigBlind)}</span></div>
      </div>
      <div class="mt-2 text-xl font-bold tracking-wide">${streetTitle}</div>
      <div class="mt-2 text-lg font-bold text-amber-700">Pot: <span class="chip" style="font-size:1.25rem;">$${cents(s.pot)}</span></div>

      <div class="mt-6 flex items-center">
        <div class="mr-3 text-slate-500 text-lg font-semibold">Board:</div>
        <div>${cardSpan(s.community)}</div>
      </div>

      <div class="mt-6 grid md:grid-cols-2 gap-4">
        ${s.players.map((p,idx)=>{
          const isDealer = (idx===s.dealerIndex);
          const isTurn = (idx===turn && s.stage!=='handOver');
          return `
          <div class="border rounded-xl p-4 bg-slate-50 shadow-sm ${isTurn? 'ring-2 ring-emerald-500':''} ${p.folded? 'opacity-50':''}">
            <div class="flex items-center justify-between mb-2">
              <div class="font-semibold text-lg">${p.name} ${isDealer?'<span class=\'ml-2 text-xs px-2 py-0.5 rounded bg-amber-500 text-white\'>D</span>':''}</div>
              <div class="text-sm text-slate-500">Bet: <span class="chip">$${cents(s.bets[idx]||0)}</span></div>
            </div>
            <div class="mt-2 flex items-center justify-between">
              <div>${cardSpan(p.hand)}</div>
              <div class="text-sm font-semibold">Stack: <span class="chip">$${cents(p.stack)}</span></div>
            </div>
          </div>`;
        }).join('')}
      </div>

      <div class="mt-6 flex items-center gap-3">
        ${(s.stage==='handOver' && s.ownerId===socket.id) ? `<button id="nextHand" class="px-6 py-3 rounded-xl bg-black text-white text-lg shadow">Next Hand</button>`:''}
      </div>
    </div>

    <div class="p-6 rounded-2xl border bg-white shadow-lg">
      <div class="font-semibold mb-4 text-lg">Your Action</div>
      ${actionPanel(s)}
      <div class="mt-6 text-sm text-slate-500">
        <p>Current bet: <span class="chip">$${cents(s.currentBet)}</span> | Min raise: <span class="chip">$${cents(s.minRaise)}</span></p>
        <p>To call: <span class="chip">$${cents(Math.max(0, s.currentBet - (s.bets[myIdx]||0)))}</span></p>
      </div>
    </div>
  </div>`;
}

function actionPanel(s){
  const meIdx = s.players.findIndex(p=>p.id===socket.id);
  if (meIdx < 0) return '<div class="text-slate-500">Not seated.</div>';
  const me = s.players[meIdx];
  if (s.stage==='handOver') return '<div class="text-slate-500">Hand is over.</div>';
  if (me.folded) return '<div class="text-slate-500">You folded.</div>';
  if (s.currentPlayerIndex !== meIdx) return '<div class="text-slate-500">Waiting for others…</div>';
  const toCall = Math.max(0, s.currentBet - (s.bets[meIdx]||0));
  let html = '<div class="space-y-3">';
  html += `<button data-act="fold" class="w-full px-6 py-3 rounded-lg border text-lg font-semibold bg-slate-100 hover:bg-slate-200">Fold</button>`;
  if (toCall === 0) {
    html += `<button data-act="check" class="w-full px-6 py-3 rounded-lg border text-lg font-semibold bg-slate-100 hover:bg-slate-200">Check</button>`;
    html += `<div class="flex gap-2 mt-2"><input id="betAmt" type="number" min="${s.bigBlind}" step="${s.bigBlind}" class="flex-1 border rounded px-3 py-2 text-lg" placeholder="Bet (cents)" /><button data-act="bet" class="px-6 py-3 rounded-lg bg-black text-white text-lg font-semibold shadow">Bet</button></div>`;
  } else {
    html += `<button data-act="call" class="w-full px-6 py-3 rounded-lg border text-lg font-semibold bg-slate-100 hover:bg-slate-200">Call $${cents(toCall)}</button>`;
    html += `<div class="flex gap-2 mt-2"><input id="raiseAmt" type="number" min="${s.minRaise}" step="${s.bigBlind}" class="flex-1 border rounded px-3 py-2 text-lg" placeholder="Raise by (cents)" /><button data-act="raise" class="px-6 py-3 rounded-lg bg-black text-white text-lg font-semibold shadow">Raise</button></div>`;
  }
  html += '</div>';
  return html;
}

function bindTable(){
  const s = state;
  const elNext = document.getElementById('nextHand');
  if (elNext) elNext.onclick = () => socket.emit('nextHand', { code: s.code });
  const root = document.getElementById('screen');
  root.querySelectorAll('[data-act]').forEach(btn => {
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-act');
      if (act==='fold') socket.emit('playerAction', { code: s.code, action:'fold' });
      if (act==='check') socket.emit('playerAction', { code: s.code, action:'check' });
      if (act==='call') socket.emit('playerAction', { code: s.code, action:'call' });
      if (act==='bet') {
        const v = parseInt(document.getElementById('betAmt').value||s.bigBlind,10);
        socket.emit('playerAction', { code: s.code, action:'bet', amount: v });
      }
      if (act==='raise') {
        const v = parseInt(document.getElementById('raiseAmt').value||s.minRaise,10);
        socket.emit('playerAction', { code: s.code, action:'raise', amount: v });
      }
    });
  });
}

render();