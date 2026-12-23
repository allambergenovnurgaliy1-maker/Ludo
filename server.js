const http = require('node:http'), fs = require('node:fs'), crypto = require('node:crypto');
const db = require('./db'), G = require('./game');
const { BOT_TOKEN, GAME_URL, GAME_SHORT_NAME = 'ludo', ADMIN_ID, PORT = 3000 } = process.env;
if (!BOT_TOKEN || !GAME_URL) throw new Error('.env da BOT_TOKEN va GAME_URL kerak');
const SHOP = { fire: { e: '🔥', stars: 5, qty: 10 }, laugh: { e: '😂', stars: 5, qty: 10 }, crown: { e: '👑', stars: 15, qty: 10 } };
const rooms = new Map(), RESUME = 1;
for (const r of db.rooms()) { const g = JSON.parse(r.data); g.used = r.at; G.wait(g); rooms.set(r.id, g); }
const pack = g => JSON.stringify(g, (k, v) => k === 'used' ? undefined : v);
const saved = new WeakMap();
function save(k, g) { const s = pack(g); if (saved.get(g) !== s) { db.saveRoom(k, s); saved.set(g, s); } }
const { L, fill, NAMES } = require('./i18n');
const langOf = (id, code) => db.getLang(id) || (Object.hasOwn(L, String(code).slice(0, 3).split('-')[0]) ? String(code).split('-')[0] : 'uz');
async function settleRefunds() {
  for (const p of db.due()) {
    try { await tg('refundStarPayment', { user_id: p.user, telegram_payment_charge_id: p.charge }); }
    catch (e) { if (!e.message.includes('ALREADY_REFUNDED')) { console.log(e.message); continue; } }
    db.refund(p.charge, 0);
  }
}

async function tg(method, body = {}) {
  const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(40000) });
  const j = await r.json();
  if (!j.ok) throw new Error(`${method}: ${j.description}`);
  return j.result;
}
const hmac = s => crypto.createHmac('sha256', BOT_TOKEN).update('ludo:' + s).digest('base64url');
const sign = o => { const s = Buffer.from(JSON.stringify(o)).toString('base64url'); return s + '.' + hmac(s); };
function verify(t = '') {
  const [s, m = ''] = String(t).split('.'), a = Buffer.from(m), b = Buffer.from(hmac(s));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const o = JSON.parse(Buffer.from(s, 'base64url'));
  return o.exp > Date.now() ? o : null;
}

function finish(g) {
  if (g.state !== 'over' || g.saved) return;
  g.saved = true;
  const humans = g.players.filter(p => p && p.id > 0).length;
  g.players.forEach((p, i) => {
    if (!p || p.bot) return;
    const win = i === g.winner ? 1 : 0;
    db.result(p.id, g.pts[i] + (win ? (humans > 1 ? 100 : 30) : 0), win);
    const a = p.tg;
    if (a) tg('setGameScore', { user_id: p.id, score: db.user(p.id).score,
      ...(a.i ? { inline_message_id: a.i } : { chat_id: a.c, message_id: a.m }) }).catch(e => console.log(e.message));
  });
}

async function api(action, body) {
  const u = verify(body.t);
  if (!u) return { error: [L.uz, L.ru, L.en].map(x => x.expired).join('\n') };
  const T = L[langOf(u.u, u.l)];
  if (!rooms.has(u.r)) rooms.set(u.r, G.create());
  let g = rooms.get(u.r); g.used = Date.now();
  const seat = () => g.players.findIndex(p => p?.id === u.u && !p.left);
  let notice;
  if (action === 'join') { G.join(g, u.u, u.n); if (seat() >= 0) g.players[seat()].tg = u; }
  else if (action === 'start' && seat() >= 0) G.start(g);
  else if (action === 'roll' && seat() === g.turn) G.roll(g);
  else if (action === 'move' && seat() === g.turn) G.move(g, body.i);
  else if (action === 'again' && g.state === 'over') rooms.set(u.r, g = G.create());
  else if (action === 'react' && seat() >= 0 && Object.hasOwn(SHOP, body.item)) {
    if (Date.now() - (g.players[seat()].last || 0) < 2000) notice = T.wait;
    else if (db.spend(u.u, body.item)) { g.players[seat()].last = Date.now(); G.event(g, { type: 'react', e: SHOP[body.item].e, seat: seat() }); }
    else notice = T.nostock;
  } else if (action === 'buy' && Object.hasOwn(SHOP, body.item)) {
    const s = SHOP[body.item];
    try {
      await tg('sendInvoice', { chat_id: u.u, title: `${s.e} ${T.reaction}`, description: fill(T.rdesc, { n: s.qty }),
        payload: `${body.item}:${u.u}`, currency: 'XTR', provider_token: '', prices: [{ label: `${s.qty} × ${s.e}`, amount: s.stars }] });
      notice = T.sent;
    } catch { notice = T.startfirst; }
  }
  else if (action === 'exit') G.leave(g, u.u);
  else if (action === 'rejoin' && G.canReturn(g, u.u)) {
    try {
      await tg('sendInvoice', { chat_id: u.u, title: T.rtitle, description: T.rret,
        payload: `resume:${u.u}:${u.r}`, currency: 'XTR', provider_token: '', prices: [{ label: T.rtitle, amount: RESUME }] });
      notice = T.sent;
    } catch { notice = T.startfirst; }
  }
  g = rooms.get(u.r);
  db.tx(() => { finish(g); save(u.r, g); });
  return { L: T, away: G.canReturn(g, u.u), fee: RESUME, notice, me: seat(), state: g.state, players: g.players.map(p => p && { name: p.name }), turn: g.turn, die: g.die,
    tokens: g.tokens, moves: g.skip ? [] : G.moves(g), winner: g.winner, events: g.events, shop: SHOP,
    inv: db.inventory(u.u), top: db.top() };
}

http.createServer(async (req, res) => {
  try {
    const path = req.url.split('?')[0];
    if (req.method === 'GET' && path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(__dirname + '/public/index.html'));
    }
    if (req.method !== 'POST' || !path.startsWith('/api/')) { res.writeHead(404); return res.end(); }
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 4000) throw new Error('katta so‘rov'); }
    const out = await api(path.slice(5), JSON.parse(raw));
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out));
  } catch (e) { console.log(e.message); res.writeHead(400); res.end(); }
}).listen(PORT);

setInterval(() => rooms.forEach((g, k) => {
  if (Date.now() - g.used > 7 * 86400e3) { db.dropRoom(k); return rooms.delete(k); }
  G.auto(g); db.tx(() => { finish(g); save(k, g); });
}), 500);

async function handle(up) {
  if (up.callback_query) {
    const c = up.callback_query;
    if (c.data?.startsWith('lang:')) {
      const l = c.data.slice(5);
      if (Object.hasOwn(L, l)) db.setLang(c.from.id, l);
      return tg('answerCallbackQuery', { callback_query_id: c.id, text: NAMES[l] });
    }
    if (c.game_short_name !== GAME_SHORT_NAME) return tg('answerCallbackQuery', { callback_query_id: c.id });
    const name = c.from.first_name.slice(0, 24);
    db.touch(c.from.id, name);
    const t = sign({ l: c.from.language_code, u: c.from.id, n: name, r: c.inline_message_id || `${c.message.chat.id}_${c.message.message_id}`,
      c: c.message?.chat.id, m: c.message?.message_id, i: c.inline_message_id, exp: Date.now() + 86400e3 });
    return tg('answerCallbackQuery', { callback_query_id: c.id, url: `${GAME_URL}/?t=${t}` });
  }
  if (up.inline_query) return tg('answerInlineQuery', { inline_query_id: up.inline_query.id,
    results: [{ type: 'game', id: '1', game_short_name: GAME_SHORT_NAME }] });
  if (up.pre_checkout_query) {
    const p = up.pre_checkout_query, [item, uid] = p.invoice_payload.split(':');
    const room = p.invoice_payload.split(':')[2];
    const valid = item === 'resume' ? p.total_amount === RESUME && G.canReturn(rooms.get(room), p.from.id)
      : Object.hasOwn(SHOP, item) && p.total_amount === SHOP[item].stars;
    const ok = valid && +uid === p.from.id && p.currency === 'XTR';
    return tg('answerPreCheckoutQuery', { pre_checkout_query_id: p.id, ok, ...(!ok && { error_message: L[langOf(p.from.id, p.from.language_code)].invalid }) });
  }
  const m = up.message;
  if (!m) return;
  const T = L[langOf(m.from.id, m.from.language_code)];
  const say = (text, extra) => tg('sendMessage', { chat_id: m.chat.id, text, ...extra });
  if (m.successful_payment) {
    const p = m.successful_payment, [item, , room] = p.invoice_payload.split(':');
    if (item === 'resume') {
      const g = rooms.get(room);
      const status = db.resumePay(p.telegram_payment_charge_id, m.from.id, p.total_amount, () => {
        if (!G.rejoin(g, m.from.id)) return false;
        g.used = Date.now(); save(room, g); return true;
      });
      if (status === 'paid') return say(T.restored).catch(e => console.log(e.message));
      if (status === 'refund_due') await settleRefunds();
      return;
    }
    if (db.credit(p.telegram_payment_charge_id, m.from.id, item, p.total_amount, SHOP[item].qty))
      return say(fill(T.paid, { n: SHOP[item].qty, e: SHOP[item].e }));
    return;
  }
  if (m.refunded_payment) {
    const id = m.refunded_payment.telegram_payment_charge_id;
    return db.refund(id, SHOP[db.payment(id)?.item]?.qty || 0);
  }
  const [cmd, arg] = (m.text || '').split(' '), c = cmd.split('@')[0];
  if (c === '/start' || c === '/play') return tg('sendGame', { chat_id: m.chat.id, game_short_name: GAME_SHORT_NAME });
  if (c === '/help') return say(fill(T.help, { fee: RESUME }));
  if (c === '/lang') return say(T.choose, { reply_markup: { inline_keyboard: Object.entries(NAMES).map(([k, v]) => [{ text: v, callback_data: 'lang:' + k }]) } });
  if (c === '/exit') {
    let n = 0;
    for (const [k, g] of rooms) {
      if (m.chat.type !== 'private' && !k.startsWith(`${m.chat.id}_`)) continue;
      if (G.leave(g, m.from.id)) { g.used = Date.now(); save(k, g); n++; }
    }
    return say(n ? fill(T.left, { n, fee: RESUME }) : T.nogame);
  }
  if (c === '/top') return say(db.top().map((r, i) => `${i + 1}. ${r.name}: ${r.score}`).join('\n') || T.notop);
  if (c === '/terms') return say(T.terms);
  if (c === '/paysupport') return say(T.support);
  if (c === '/support' && ADMIN_ID) { await tg('forwardMessage', { chat_id: +ADMIN_ID, from_chat_id: m.chat.id, message_id: m.message_id }); return say(T.forwarded); }
  if (c === '/refund' && String(m.from.id) === ADMIN_ID) {
    const p = db.payment(arg);
    if (!p || p.status !== 'paid') return say('Faol to‘lov topilmadi');
    await tg('refundStarPayment', { user_id: p.user, telegram_payment_charge_id: arg });
    db.refund(arg, SHOP[p.item]?.qty || 0);
    return say('Qaytarildi');
  }
}

(async () => {
  for (const l of ['', 'uz', 'en', 'ru', 'kk']) await tg('setMyCommands', { ...(l && { language_code: l }),
    commands: ['play', 'top', 'help', 'exit', 'lang', 'terms', 'paysupport'].map(c => ({ command: c, description: L[l || 'uz'][c === 'paysupport' ? 'c_support' : 'c_' + c] })) });
  await settleRefunds(); setInterval(() => settleRefunds().catch(e => console.log(e.message)), 60000);
  let offset = 0;
  for (;;) {
    try {
      for (const up of await tg('getUpdates', { offset, timeout: 30 })) {
        // to‘lov yozuvi xato bersa offset siljimaydi va update qayta keladi
        if (up.message?.successful_payment) await handle(up);
        else handle(up).catch(e => console.log(e.message));
        offset = up.update_id + 1;
      }
    } catch (e) { console.log(e.message); await new Promise(r => setTimeout(r, 3000)); }
  }
})();
