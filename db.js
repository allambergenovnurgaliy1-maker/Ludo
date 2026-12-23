const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('ludo.db');
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT,score INTEGER DEFAULT 0,wins INTEGER DEFAULT 0,games INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS inventory(user INTEGER,item TEXT,qty INTEGER DEFAULT 0,PRIMARY KEY(user,item));
CREATE TABLE IF NOT EXISTS payments(charge TEXT PRIMARY KEY,user INTEGER,item TEXT,stars INTEGER,status TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP);`);
const q = s => db.prepare(s);
const tx = fn => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

db.exec('CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY,data TEXT,at INTEGER)');
exports.saveRoom = (id, data) => q('INSERT INTO rooms VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,at=excluded.at').run(id, data, Date.now());
exports.rooms = () => q('SELECT * FROM rooms').all();
exports.dropRoom = id => q('DELETE FROM rooms WHERE id=?').run(id);
exports.tx = fn => tx(fn);
// qaytish to‘lovi: o‘rin tiklansa 'paid', aks holda 'refund_due'
exports.resumePay = (charge, user, stars, apply) => tx(() => {
  if (!q("INSERT OR IGNORE INTO payments(charge,user,item,stars,status) VALUES(?,?,'resume',?,'paid')").run(charge, user, stars).changes) return 'duplicate';
  if (apply()) return 'paid';
  q("UPDATE payments SET status='refund_due' WHERE charge=?").run(charge);
  return 'refund_due';
});
exports.due = () => q("SELECT * FROM payments WHERE status='refund_due'").all();
db.exec('CREATE TABLE IF NOT EXISTS prefs(id INTEGER PRIMARY KEY,lang TEXT)');
exports.getLang = id => q('SELECT lang FROM prefs WHERE id=?').get(id)?.lang;
exports.setLang = (id, l) => q('INSERT INTO prefs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET lang=excluded.lang').run(id, l);
exports.touch = (id, name) => q('INSERT INTO users(id,name) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name').run(id, name);
exports.user = id => q('SELECT * FROM users WHERE id=?').get(id);
exports.result = (id, score, win) => q('UPDATE users SET score=score+?,wins=wins+?,games=games+1 WHERE id=?').run(score, win, id);
exports.top = () => q('SELECT name,score,wins,games FROM users WHERE games>0 ORDER BY score DESC LIMIT 10').all();
exports.inventory = id => Object.fromEntries(q('SELECT item,qty FROM inventory WHERE user=?').all(id).map(r => [r.item, r.qty]));
exports.spend = (id, item) => q('UPDATE inventory SET qty=qty-1 WHERE user=? AND item=? AND qty>0').run(id, item).changes === 1;
// charge birlamchi kalit: takroriy update ikki marta mahsulot bermaydi
exports.credit = (charge, user, item, stars, qty) => tx(() => {
  if (!q("INSERT OR IGNORE INTO payments(charge,user,item,stars,status) VALUES(?,?,?,?,'paid')").run(charge, user, item, stars).changes) return false;
  q('INSERT INTO inventory VALUES(?,?,?) ON CONFLICT(user,item) DO UPDATE SET qty=qty+excluded.qty').run(user, item, qty);
  return true;
});
exports.payment = charge => q('SELECT * FROM payments WHERE charge=?').get(charge);
exports.refund = (charge, qty) => tx(() => {
  const p = exports.payment(charge);
  if (!p || !q("UPDATE payments SET status='refunded' WHERE charge=? AND status IN ('paid','refund_due')").run(charge).changes) return;
  q('UPDATE inventory SET qty=MAX(0,qty-?) WHERE user=? AND item=?').run(qty, p.user, p.item);
});
