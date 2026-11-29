'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const E = require('./engine');
const Bot = require('./bot');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, '..', 'public');
const BOT_DELAY = Number(process.env.BOT_DELAY ?? 700);
const TRICK_PAUSE = Number(process.env.TRICK_PAUSE ?? 1400);
const IDLE_MS = 6 * 60 * 60 * 1000;
const ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const BOT_NAMES = ['Wheat King', 'Prairie Dog', 'Old Coyote', 'Big Sky', 'Grain Elevator', 'Rough Rider'];

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (url === '/' || url.startsWith('/t/')) url = '/index.html';
  const file = path.join(PUBLIC, path.normalize(url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

/** @type {Map<string, any>} */
const tables = new Map();

function newTableId() {
  let id;
  do {
    id = Array.from(crypto.randomBytes(6), (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join('');
  } while (tables.has(id));
  return id;
}

function createTable() {
  const t = {
    id: newTableId(),
    seats: [null, null, null, null], // { name, token, bot, conn }
    spectators: new Set(),
    game: null,
    chat: [],
    pausedUntil: 0,
    timer: null,
    touched: Date.now(),
  };
  tables.set(t.id, t);
  return t;
}

const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 20) || 'Player';

function seatOfToken(t, token) {
  return token ? t.seats.findIndex((s) => s && !s.bot && s.token === token) : -1;
}

function publicSeats(t) {
  return t.seats.map((s) => s && { name: s.name, bot: !!s.bot, connected: s.bot || !!s.conn });
}

function broadcast(t) {
  t.touched = Date.now();
  const send = (ws, seat) => {
    if (ws.readyState !== 1) return;
    ws.send(JSON.stringify({
      type: 'state',
      tableId: t.id,
      you: seat,
      seats: publicSeats(t),
      chat: t.chat.slice(-50),
      game: t.game ? E.viewFor(t.game, seat) : null,
    }));
  };
  t.seats.forEach((s, i) => s && s.conn && send(s.conn, i));
  t.spectators.forEach((ws) => send(ws, -1));
}

function scheduleBots(t) {
  clearTimeout(t.timer);
  const g = t.game;
  if (!g || g.turn === null || g.turn === undefined) return;
  const seat = t.seats[g.turn];
  if (!seat || !seat.bot) return;
  if (!['bidding', 'trump', 'playing'].includes(g.phase)) return;
  const wait = Math.max(BOT_DELAY, t.pausedUntil - Date.now());
  t.timer = setTimeout(() => {
    try {
      const s = g.turn;
      if (g.phase === 'bidding') E.placeBid(g, s, Bot.chooseBid(g, s));
      else if (g.phase === 'trump') E.chooseTrump(g, s, Bot.chooseTrump(g, s));
      else if (g.phase === 'playing') afterPlay(t, E.playCard(g, s, Bot.chooseCard(g, s)));
    } catch (e) {
      console.error('bot error', e);
    }
    broadcast(t);
    scheduleBots(t);
  }, wait);
}

function afterPlay(t, result) {
  if (result && result.trickWinner !== undefined) t.pausedUntil = Date.now() + TRICK_PAUSE;
}

function addChat(t, from, text) {
  t.chat.push({ from, text: String(text).slice(0, 300), at: Date.now() });
  if (t.chat.length > 100) t.chat.shift();
}

function handle(ws, msg) {
  const reply = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  const err = (m) => reply({ type: 'error', message: m });

  if (msg.type === 'create' || msg.type === 'join') {
    let t;
    if (msg.type === 'create') t = createTable();
    else {
      t = tables.get(String(msg.tableId || '').toUpperCase().trim());
      if (!t) return err('No table with that ID. Check the code and try again.');
    }
    detach(ws);
    const name = cleanName(msg.name);
    let seat = seatOfToken(t, msg.token);
    let token = msg.token;
    if (seat >= 0) {
      t.seats[seat].conn = ws; // reconnecting
    } else {
      seat = t.game ? -1 : t.seats.findIndex((s) => !s);
      token = crypto.randomUUID();
      if (seat >= 0) {
        t.seats[seat] = { name, token, conn: ws };
        addChat(t, null, `${name} sat down.`);
      }
    }
    if (seat < 0) t.spectators.add(ws);
    ws.ctx = { tableId: t.id, token };
    reply({ type: 'joined', tableId: t.id, token, seat });
    return broadcast(t);
  }

  const t = ws.ctx && tables.get(ws.ctx.tableId);
  if (!t) return err('Join a table first.');
  const me = seatOfToken(t, ws.ctx.token);
  const g = t.game;

  try {
    switch (msg.type) {
      case 'sit': { // move to / claim an empty seat before the game starts
        const s = Number(msg.seat);
        if (!(s >= 0 && s < 4)) throw new Error('Bad seat.');
        const cur = t.seats[s];
        if (g && cur && !cur.bot && !cur.conn && me < 0) {
          // A spectator takes over a seat whose player has dropped out.
          t.spectators.delete(ws);
          cur.token = ws.ctx.token;
          cur.conn = ws;
          addChat(t, null, `${cleanName(msg.name)} took over for ${cur.name}.`);
          cur.name = cleanName(msg.name);
          break;
        }
        if (g) throw new Error('The game has already started.');
        if (cur) throw new Error('That seat is taken.');
        if (me >= 0) { t.seats[s] = t.seats[me]; t.seats[me] = null; }
        else {
          t.spectators.delete(ws);
          t.seats[s] = { name: cleanName(msg.name), token: ws.ctx.token, conn: ws };
        }
        break;
      }
      case 'addBot': {
        const s = Number(msg.seat);
        if (me < 0) throw new Error('Only seated players can add computer players.');
        if (g) throw new Error('The game has already started.');
        if (!(s >= 0 && s < 4) || t.seats[s]) throw new Error('That seat is taken.');
        const used = t.seats.filter(Boolean).map((x) => x.name);
        const name = BOT_NAMES.find((n) => !used.includes(n)) || 'Bot';
        t.seats[s] = { name, bot: true };
        break;
      }
      case 'removeBot': {
        const s = Number(msg.seat);
        if (me < 0 || g) throw new Error('Not allowed now.');
        if (!t.seats[s] || !t.seats[s].bot) throw new Error('No computer player there.');
        t.seats[s] = null;
        break;
      }
      case 'start': {
        if (me < 0) throw new Error('Only seated players can start.');
        if (g && g.phase !== 'gameover') throw new Error('A game is in progress.');
        if (t.seats.some((s) => !s)) throw new Error('Need four players. Fill empty seats with computer players if you like.');
        t.game = E.newGame();
        addChat(t, null, g ? 'A new game has started.' : 'The game has started. Good luck!');
        break;
      }
      case 'bid':
        if (!g) throw new Error('No game.');
        E.placeBid(g, me, msg.bid ? { amount: Number(msg.bid.amount), noTrump: !!msg.bid.noTrump } : null);
        break;
      case 'trump':
        if (!g) throw new Error('No game.');
        E.chooseTrump(g, me, msg.suit);
        break;
      case 'play':
        if (!g) throw new Error('No game.');
        if (Date.now() < t.pausedUntil - 300) throw new Error('Hold on, the trick is being collected.');
        afterPlay(t, E.playCard(g, me, String(msg.card)));
        break;
      case 'next':
        if (!g || me < 0) throw new Error('Not allowed.');
        if (g.phase === 'handover') E.nextHand(g);
        break;
      case 'chat': {
        const name = me >= 0 ? t.seats[me].name : 'Spectator';
        if (String(msg.text || '').trim()) addChat(t, name, String(msg.text).trim());
        break;
      }
      case 'leave':
        detach(ws);
        return reply({ type: 'left' });
      default:
        throw new Error('Unknown action.');
    }
  } catch (e) {
    return err(e.message);
  }
  broadcast(t);
  scheduleBots(t);
}

function detach(ws) {
  const t = ws.ctx && tables.get(ws.ctx.tableId);
  if (!t) return;
  t.spectators.delete(ws);
  const seat = seatOfToken(t, ws.ctx.token);
  if (seat >= 0 && t.seats[seat].conn === ws) {
    if (!t.game) {
      addChat(t, null, `${t.seats[seat].name} left.`);
      t.seats[seat] = null;
    } else {
      t.seats[seat].conn = null; // keep the seat so they can rejoin
    }
  }
  ws.ctx = null;
  broadcast(t);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg && typeof msg.type === 'string') handle(ws, msg);
  });
  ws.on('close', () => {
    const t = ws.ctx && tables.get(ws.ctx.tableId);
    if (!t) return;
    const seat = seatOfToken(t, ws.ctx.token);
    t.spectators.delete(ws);
    if (seat >= 0 && t.seats[seat].conn === ws) {
      if (t.game) t.seats[seat].conn = null;
      else {
        // Before the game starts, give them a moment to come back (e.g. a page reload).
        t.seats[seat].conn = null;
        const token = ws.ctx.token;
        setTimeout(() => {
          const s = seatOfToken(t, token);
          if (s >= 0 && !t.seats[s].conn && !t.game) { t.seats[s] = null; broadcast(t); }
        }, 15000);
      }
    }
    broadcast(t);
  });
});

setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
  const now = Date.now();
  for (const [id, t] of tables) {
    const anyone = t.seats.some((s) => s && s.conn) || t.spectators.size;
    if (!anyone && now - t.touched > IDLE_MS) { clearTimeout(t.timer); tables.delete(id); }
  }
}, 30000).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`Chieftain listening on http://localhost:${PORT}`));
}

module.exports = { server, tables };
