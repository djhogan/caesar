'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const SYM = { S: '♠', H: '♥', D: '♦', C: '♣', NT: 'No Trump' };
  const SUIT_NAME = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs', NT: 'No Trump' };
  const RULES = `
    <div class="rules-body">
      <h3>The deck</h3>
      <p>32 cards: A K Q J 10 9 8 7 in clubs and diamonds; in hearts the 7 is replaced by the <b>5♥ (worth +5)</b>, and in spades by the <b>3♠ (worth −3)</b>. Cards rank A high down to 7 (or the 5♥/3♠ lowest in their suits).</p>
      <h3>Teams</h3>
      <p>Four players; partners sit across from each other. Everyone gets 8 cards.</p>
      <h3>Bidding</h3>
      <ul>
        <li>Starting left of the dealer, each player gets one chance to bid or pass.</li>
        <li>Bids run 7 to 12. A No Trump bid beats a trump bid of the same number.</li>
        <li>The dealer bids last and may <i>take</i> the contract by matching the high bid.</li>
        <li>If all four pass, the hand is thrown in and the deal moves left.</li>
      </ul>
      <h3>Play</h3>
      <ul>
        <li>The high bidder names trump (unless No Trump) and leads the first trick.</li>
        <li>Follow suit if you can; otherwise play anything. Highest trump wins, else highest card of the suit led. The winner leads next.</li>
      </ul>
      <h3>Scoring</h3>
      <ul>
        <li>Each trick is 1 point, plus 5 for the trick holding the 5♥ and minus 3 for the trick holding the 3♠. A hand is worth 10 points in total.</li>
        <li>Bidders who make their bid score what they took; if they fall short they lose the bid amount.</li>
        <li>No Trump doubles everything for the bidding team, win or lose.</li>
        <li>Defenders score what they took, but once a team reaches 45 it can only score while holding the bid.</li>
        <li>First team to 52 wins. If both cross on the same hand, the bidding team wins.</li>
      </ul>
    </div>`;
  $('rulesText').innerHTML = RULES;
  $('rulesText2').innerHTML = RULES;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  };

  let ws = null;
  let state = null;
  let tableId = null;
  let retry = 0;
  let wantTable = null; // { tableId } we want to be at, used for reconnects
  let lastTrickKey = '';
  let showLastUntil = 0;
  let lastTrickTimer = null;

  $('name').value = store.get('chieftain:name') || '';

  function myName() {
    const n = $('name').value.trim() || store.get('chieftain:name') || '';
    if (n) store.set('chieftain:name', n);
    return n || 'Player';
  }

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), 3200);
  }

  function connect(onOpen) {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => { retry = 0; onOpen && onOpen(); };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    ws.onclose = () => {
      if (!wantTable) return;
      const delay = Math.min(8000, 500 * 2 ** retry++);
      setTimeout(() => connect(() => send({ type: 'join', tableId: wantTable, name: myName(), token: store.get('chieftain:token:' + wantTable) })), delay);
    };
  }

  function send(msg) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
    else connect(() => ws.send(JSON.stringify(msg)));
  }

  function onMessage(m) {
    if (m.type === 'error') {
      if ($('table').classList.contains('hidden')) $('lobbyError').textContent = m.message;
      else toast(m.message);
      if (/No table/.test(m.message)) { wantTable = null; history.replaceState(null, '', '/'); }
      return;
    }
    if (m.type === 'joined') {
      tableId = m.tableId;
      wantTable = m.tableId;
      store.set('chieftain:token:' + m.tableId, m.token);
      if (location.pathname !== '/t/' + m.tableId) history.pushState(null, '', '/t/' + m.tableId);
      $('lobby').classList.add('hidden');
      $('table').classList.remove('hidden');
      if (m.seat < 0) toast('The table is full, so you are watching. You can take over a seat if a player drops out.');
      return;
    }
    if (m.type === 'left') return;
    if (m.type === 'state') {
      state = m;
      const lt = m.game && m.game.lastTrick;
      const key = lt ? JSON.stringify(lt) : '';
      if (key && key !== lastTrickKey && m.game.trick.length === 0) {
        showLastUntil = Date.now() + 1400;
        clearTimeout(lastTrickTimer);
        lastTrickTimer = setTimeout(render, 1450);
      }
      lastTrickKey = key;
      render();
    }
  }

  // ---------- Lobby ----------
  $('createBtn').onclick = () => { $('lobbyError').textContent = ''; send({ type: 'create', name: myName() }); };
  $('joinForm').onsubmit = (e) => {
    e.preventDefault();
    const id = $('joinId').value.trim().toUpperCase();
    if (!id) return ($('lobbyError').textContent = 'Enter a table ID.');
    $('lobbyError').textContent = '';
    send({ type: 'join', tableId: id, name: myName(), token: store.get('chieftain:token:' + id) });
  };
  $('joinId').oninput = (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  $('leaveBtn').onclick = () => {
    wantTable = null;
    send({ type: 'leave' });
    state = null;
    history.pushState(null, '', '/');
    $('table').classList.add('hidden');
    $('lobby').classList.remove('hidden');
  };
  $('copyId').onclick = async () => {
    const url = `${location.origin}/t/${tableId}`;
    try { await navigator.clipboard.writeText(url); toast('Invite link copied: ' + url); }
    catch { toast('Share this table ID: ' + tableId); }
  };
  $('rulesBtn').onclick = () => $('rulesDialog').showModal();
  $('chatForm').onsubmit = (e) => {
    e.preventDefault();
    const text = $('chatInput').value.trim();
    if (text) send({ type: 'chat', text });
    $('chatInput').value = '';
  };

  // Deep link: /t/ABC123
  const deep = location.pathname.match(/^\/t\/([A-Za-z0-9]{4,8})$/);
  if (deep) {
    const id = deep[1].toUpperCase();
    $('joinId').value = id;
    const token = store.get('chieftain:token:' + id);
    if (token || store.get('chieftain:name')) send({ type: 'join', tableId: id, name: myName(), token });
  }

  // ---------- Rendering ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const suitOf = (c) => c.slice(-1);
  const rankOf = (c) => c.slice(0, -1);
  const isRed = (s) => s === 'H' || s === 'D';
  const bidText = (b) => (b ? `${b.amount}${b.noTrump ? ' NT' : ''}` : 'Pass');

  function cardHTML(c, extra = '') {
    const s = suitOf(c);
    const r = rankOf(c);
    const val = c === '5H' ? '<span class="val plus">+5</span>' : c === '3S' ? '<span class="val minus">−3</span>' : '';
    return `<div class="card ${isRed(s) ? 'red' : ''} ${extra}" data-card="${c}" aria-label="${r} of ${SUIT_NAME[s]}">
      <span class="ix">${r}<small>${SYM[s]}</small></span><span class="pip">${SYM[s]}</span>
      <span class="ix br">${r}<small>${SYM[s]}</small></span>${val}</div>`;
  }

  function teamName(team) {
    if (!state) return '';
    const names = [team, team + 2].map((i) => state.seats[i] ? state.seats[i].name : '—');
    return names.join(' & ');
  }

  function render() {
    if (!state) return;
    const g = state.game;
    const you = state.you;
    const pos = (seat) => (you >= 0 ? (seat - you + 4) % 4 : seat);
    $('copyId').textContent = state.tableId;
    document.title = `Chieftain · ${state.tableId}`;

    // Scoreboard
    const scores = g ? g.scores : [0, 0];
    const myTeam = you >= 0 ? you % 2 : -1;
    $('scoreboard').innerHTML = [0, 1].map((t) => `
      <div class="score t${t}" title="${esc(teamName(t))}">
        <span>${t === myTeam ? 'Us' : myTeam >= 0 ? 'Them' : 'Team ' + 'AB'[t]}</span><b>${scores[t]}</b>
        ${g && scores[t] >= 45 && g.phase !== 'gameover' ? '<span class="cap" title="At 45+, this team only scores when bidding">bid to score</span>' : ''}
      </div>`).join('') + '<span class="label" style="align-self:center">to 52</span>';

    // Contract line
    let contract = '';
    if (g && g.highBid && g.phase !== 'bidding') {
      const bidder = state.seats[g.highBid.seat].name;
      contract = `<strong>${esc(bidder)}</strong> bid <strong>${bidText(g.highBid)}</strong>` +
        (g.trump ? ` · Trump <strong>${g.trump === 'NT' ? 'none' : SYM[g.trump] + ' ' + SUIT_NAME[g.trump]}</strong>` : '') +
        ` · This hand: ${myTeam >= 0 ? 'us' : 'A'} ${g.handPoints[myTeam >= 0 ? myTeam : 0]}, ${myTeam >= 0 ? 'them' : 'B'} ${g.handPoints[myTeam >= 0 ? 1 - myTeam : 1]}`;
    } else if (g) contract = `Hand ${g.handNumber} · ${esc(state.seats[g.dealer].name)} dealt`;
    $('contract').innerHTML = contract;

    // Seats
    for (let seat = 0; seat < 4; seat++) {
      const el = document.querySelector(`.seat[data-pos="${pos(seat)}"]`);
      const s = state.seats[seat];
      if (!s) {
        el.innerHTML = g ? '<div class="empty-seat">Empty</div>' : `
          <div class="empty-seat">
            <span class="meta">Seat ${seat + 1} · Team ${'AB'[seat % 2]}</span>
            <button data-sit="${seat}">${you >= 0 ? 'Move here' : 'Sit here'}</button>
            ${you >= 0 ? `<button data-bot="${seat}">Add computer</button>` : ''}
          </div>`;
        continue;
      }
      const turn = g && g.turn === seat && ['bidding', 'trump', 'playing'].includes(g.phase);
      const badges = [
        seat === you ? '<span class="badge">You</span>' : '',
        s.bot ? '<span class="badge">CPU</span>' : '',
        g && g.dealer === seat ? '<span class="badge">Dealer</span>' : '',
        !s.connected ? '<span class="badge">Away</span>' : '',
      ].join('');
      let meta = '';
      if (g && g.phase === 'bidding' && g.bids[seat] && g.bids[seat] !== 'pass') {
        const high = g.highBid && g.highBid.seat === seat;
        meta = `<span class="bidtag ${high ? 'high' : ''}">${bidText(g.bids[seat])}</span>`;
      } else if (g && g.phase === 'bidding' && g.bids[seat] === 'pass') {
        meta = '<span class="bidtag">Pass</span>';
      } else if (g && g.highBid && g.highBid.seat === seat && g.phase !== 'bidding') {
        meta = `<span class="bidtag high">Bid ${bidText(g.highBid)}</span>`;
      }
      const backs = g && seat !== you && g.handCounts[seat] ? `<div class="backs">${'<div class="back"></div>'.repeat(g.handCounts[seat])}</div>` : '';
      const takeover = g && you < 0 && !s.bot && !s.connected ? `<button data-sit="${seat}">Take this seat</button>` : '';
      const removeBot = !g && s.bot && you >= 0 ? `<button data-unbot="${seat}">Remove</button>` : '';
      el.innerHTML = `${pos(seat) === 2 ? backs : ''}
        <div class="nameplate t${seat % 2} ${turn ? 'turn' : ''} ${s.connected ? '' : 'offline'}">
          <span class="nm"><span class="dot"></span>${esc(s.name)}${badges}</span>
          ${meta ? `<span class="meta">${meta}</span>` : ''}
          ${takeover}${removeBot}
        </div>${pos(seat) !== 2 && pos(seat) !== 0 ? backs : ''}`;
    }
    document.querySelectorAll('[data-sit]').forEach((b) => (b.onclick = () => send({ type: 'sit', seat: +b.dataset.sit, name: myName() })));
    document.querySelectorAll('[data-bot]').forEach((b) => (b.onclick = () => send({ type: 'addBot', seat: +b.dataset.bot })));
    document.querySelectorAll('[data-unbot]').forEach((b) => (b.onclick = () => send({ type: 'removeBot', seat: +b.dataset.unbot })));

    // Trick
    let plays = g ? g.trick : [];
    let note = '';
    let collected = false;
    if (g && plays.length === 0 && g.lastTrick && Date.now() < showLastUntil) {
      plays = g.lastTrick.plays;
      collected = true;
      note = `${esc(state.seats[g.lastTrick.winner].name)} takes it`;
    }
    $('trick').className = 'trick' + (collected ? ' collected' : '');
    $('trick').innerHTML = plays.map((p) => cardHTML(p.card, 'p' + pos(p.seat))).join('') + (note ? `<div class="winner-note">${note}</div>` : '');

    renderPanel(g, you);
    renderHand(g, you);

    // Chat
    const log = $('chatLog');
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 30;
    log.innerHTML = state.chat.map((c) => c.from ? `<div><b>${esc(c.from)}:</b> ${esc(c.text)}</div>` : `<div class="sys">${esc(c.text)}</div>`).join('');
    if (atBottom) log.scrollTop = log.scrollHeight;
  }

  function renderPanel(g, you) {
    const panel = $('panel');
    const seatName = (i) => esc(state.seats[i] ? state.seats[i].name : '');
    if (!g) {
      const filled = state.seats.filter(Boolean).length;
      panel.innerHTML = `<h2>Waiting for players (${filled}/4)</h2>
        <p>Share table ID <b>${state.tableId}</b> or the invite link. Partners sit across from each other.</p>
        ${you >= 0 ? `<p><button class="primary" id="startBtn" ${filled < 4 ? 'disabled' : ''}>Start game</button></p>` : ''}
        ${filled < 4 && you >= 0 ? '<p class="meta">Short on players? Add computer players to empty seats.</p>' : ''}`;
      const sb = $('startBtn');
      if (sb) sb.onclick = () => send({ type: 'start' });
      return;
    }
    const myTurn = g.turn === you;
    if (g.phase === 'bidding') {
      if (myTurn) {
        const legal = g.legalBids;
        const can = (a, nt) => legal.some((b) => b.amount === a && b.noTrump === nt);
        let grid = '';
        for (const nt of [false, true]) {
          for (let a = 7; a <= 12; a++) grid += `<button class="${nt ? 'nt' : ''}" data-bid="${a}" data-nt="${nt}" ${can(a, nt) ? '' : 'disabled'}>${a}${nt ? ' NT' : ''}</button>`;
        }
        const thrown = g.lastHand && g.lastHand.thrownIn ? '<p class="meta">Everyone passed last deal, so it was thrown in.</p>' : '';
        panel.innerHTML = `<h2>Your bid</h2>${thrown}
          <p>${g.highBid ? `High bid: ${seatName(g.highBid.seat)} with ${bidText(g.highBid)}` : 'No bids yet.'}${you === g.dealer && g.highBid ? ' As dealer you can take it at the same bid.' : ''}</p>
          <div class="bidgrid">${grid}</div><button id="passBtn">Pass</button>`;
        panel.querySelectorAll('[data-bid]').forEach((b) => (b.onclick = () => send({ type: 'bid', bid: { amount: +b.dataset.bid, noTrump: b.dataset.nt === 'true' } })));
        $('passBtn').onclick = () => send({ type: 'bid', bid: null });
      } else {
        panel.innerHTML = `<p>Waiting for <b>${seatName(g.turn)}</b> to bid…</p>`;
      }
      return;
    }
    if (g.phase === 'trump') {
      if (myTurn) {
        panel.innerHTML = `<h2>You won the bid at ${g.highBid.amount}. Name trump.</h2>
          <div class="suitpick">${['S', 'H', 'C', 'D'].map((s) => `<button data-suit="${s}" class="${isRed(s) ? 'red' : ''}" title="${SUIT_NAME[s]}">${SYM[s]}</button>`).join('')}</div>`;
        panel.querySelectorAll('[data-suit]').forEach((b) => (b.onclick = () => send({ type: 'trump', suit: b.dataset.suit })));
      } else panel.innerHTML = `<p><b>${seatName(g.turn)}</b> is naming trump…</p>`;
      return;
    }
    if (g.phase === 'playing') {
      panel.innerHTML = '';
      return;
    }
    const h = g.lastHand;
    if (h && (g.phase === 'handover' || g.phase === 'gameover')) {
      const bt = h.bid.seat % 2;
      const label = (t) => (you >= 0 ? (t === you % 2 ? 'Us' : 'Them') : 'Team ' + 'AB'[t]);
      const fmt = (n) => `<span class="${n > 0 ? 'pos' : n < 0 ? 'neg' : ''}">${n > 0 ? '+' : ''}${n}</span>`;
      const head = g.phase === 'gameover'
        ? `<h2>${you >= 0 ? (g.winner === you % 2 ? 'You win the game!' : 'They win the game.') : 'Team ' + 'AB'[g.winner] + ' wins!'}</h2><p>${esc(teamName(g.winner))} reached ${g.scores[g.winner]}.</p>`
        : `<h2>${seatName(h.bid.seat)} ${h.made ? 'made' : 'went set on'} ${bidText(h.bid)}${h.trump !== 'NT' ? ' ' + SYM[h.trump] : ''}</h2>`;
      panel.innerHTML = `${head}
        <table class="summary-table">
          <tr><th></th><th>Took</th><th>Scored</th><th>Total</th></tr>
          ${[0, 1].map((t) => `<tr><td>${label(t)}${t === bt ? ' (bid)' : ''}</td><td>${h.points[t]}</td><td>${fmt(h.delta[t])}${t !== bt && h.defenseCapped ? ' <span class="meta">(45+ rule)</span>' : ''}</td><td>${h.scores[t]}</td></tr>`).join('')}
        </table>
        ${you >= 0 ? (g.phase === 'gameover' ? '<button class="primary" id="againBtn">Play again</button>' : '<button class="primary" id="nextBtn">Deal next hand</button>') : ''}`;
      if ($('nextBtn')) $('nextBtn').onclick = () => send({ type: 'next' });
      if ($('againBtn')) $('againBtn').onclick = () => send({ type: 'start' });
    }
  }

  function renderHand(g, you) {
    const el = $('hand');
    if (!g || you < 0) { el.innerHTML = ''; el.className = 'hand'; return; }
    const legal = new Set(g.phase === 'playing' && Date.now() >= showLastUntil ? g.legalCards : []);
    const myTurn = g.phase === 'playing' && g.turn === you;
    el.className = 'hand' + (myTurn ? ' my-turn' : '');
    el.innerHTML = g.hand.map((c) => cardHTML(c, legal.has(c) ? 'playable' : '')).join('');
    el.querySelectorAll('.card.playable').forEach((c) => {
      c.tabIndex = 0;
      c.setAttribute('role', 'button');
      const play = () => send({ type: 'play', card: c.dataset.card });
      c.onclick = play;
      c.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); play(); } };
    });
  }

  window.addEventListener('popstate', () => { if (location.pathname === '/') $('leaveBtn').click(); });
})();
