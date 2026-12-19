#!/usr/bin/env node
// Plays whole lobby games in Node: fake clock, fake network that delays, drops and repeats messages. node tools/party-test.js
const assert = require('assert'), P = require('../js/party.js');
let seed = 1; const rand = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const IDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

function World(loss) {
  const w = { t: 1e6, q: [], all: [], steps: [] };
  w.add = (id, o = {}) => {
    const c = { id, up: true, awake: true, log: [], fail: null, wantAt: 0, g: 0, r: -1, speed: o.speed || 5000, plays: o.plays !== false };
    c.room = P.Room({ code: 'ABCD', id, name: o.name || id, host: o.host, resume: o.resume, now: () => w.t, onFail: f => { c.fail = f; }, onChange: () => {},
      send: m => { if (!c.up) return; const raw = JSON.stringify(m); for (const d of w.all) if (d !== c && rand() >= loss) for (let k = 0; k < (rand() < 0.1 ? 2 : 1); k++) w.q.push({ at: w.t + 80 + rand() * 400, to: d, raw }); } });
    w.all.push(c); return c;
  };
  w.run = (ms, until) => { const end = w.t + ms; while (w.t < end) {
    w.t += 100;
    const due = w.q.filter(x => x.at <= w.t); w.q = w.q.filter(x => x.at > w.t); due.forEach(x => { if (x.to.up && x.to.awake && !x.to.dead) x.to.room.receive(JSON.parse(x.raw)); });
    for (const c of w.all) { if (c.dead || !c.awake) continue; c.room.tick(c.up); bot(c); }
    if (until && until()) return true; } return !until; };
  function bot(c) { // answers like the page does: one answer per prompt, then "ready"
    const S = c.room.state, me = c.room.me; if (!S || !me || S.phase !== 'play' || !me.in) return;
    if (c.g !== S.g || c.r !== S.r) {
      if (c.g === S.g) assert(S.r > c.r, 'prompts never go backwards');
      if (c.r >= 0 && c.g === S.g && S.r === c.r + 1) { // the rule that matters: nobody moves on until everyone here has answered
        for (const p of S.players) if (p.in && p.on) assert(p.res[c.r], `${c.id} moved past prompt ${c.r} before ${p.id} answered`);
      }
      c.g = S.g; c.r = S.r; c.room.at(S.g, S.r); c.done = false; c.wantAt = w.t + c.speed * (0.5 + rand()); c.log.push(S.ids[S.r]);
    }
    if (!c.plays) return;
    if (!c.done && w.t >= c.wantAt) { c.done = true; const s = [0, 10, 30, 60, 85, 100][Math.floor(rand() * 6)]; c.room.answer({ s, a: 'x', m: 'x' }); c.sum = (c.r === 0 ? 0 : c.sum) + s; c.readyAt = w.t + 3000; }
    if (c.done && w.t > c.readyAt && c.room.nextLeft !== null) c.room.ready();
  }
  return w;
}
const hosts = w => w.all.filter(c => !c.dead && c.up && c.awake && c.room.isHost());
const done = c => () => c.room.state && c.room.state.phase === 'done';
function agree(w, list) { const boards = list.map(c => JSON.stringify(c.room.standings().map(x => [x.p.id, x.score]))); assert(boards.every(b => b === boards[0]), 'everyone sees the same scoreboard: ' + boards.join(' / ')); }
function lobby(loss, n) { const w = World(loss); w.add('p0', { host: true }); w.run(2500); for (let i = 1; i < n; i++) { w.add('p' + i); w.run(300); } assert(w.run(20000, () => w.all.every(c => c.room.state && c.room.state.players.length === n)), 'everyone joined'); return w; }

const tests = {
  'full game, everyone in step, same scores': loss => { const w = lobby(loss, 5); assert(w.all[0].room.start(IDS)); assert(w.run(600000, () => w.all.every(c => done(c)()))); for (const c of w.all) { assert.deepStrictEqual(c.log, IDS); assert.strictEqual(P.total(c.room.me), c.sum, 'score matches what was answered'); } agree(w, w.all); },
  'twelve players': loss => { const w = lobby(loss, 12); w.all[0].room.start(IDS); assert(w.run(600000, () => w.all.every(c => done(c)()))); agree(w, w.all); const x = w.add('extra'); w.run(15000); assert.strictEqual(x.fail, 'full'); },
  'waits for the slow one': loss => { const w = lobby(loss, 3); w.all[2].speed = 22000; w.all[0].room.start(IDS); w.run(8000); assert.strictEqual(w.all[0].room.state.r, 0); assert.strictEqual(w.all[0].room.nextLeft, null); assert(w.run(900000, () => w.all.every(c => done(c)()))); agree(w, w.all); },
  'someone closes the tab mid-game': loss => { const w = lobby(loss, 4); w.all[0].room.start(IDS); w.run(12000); w.all[2].dead = true; assert(w.run(600000, () => w.all.filter(c => !c.dead).every(c => done(c)()))); agree(w, w.all.filter(c => !c.dead)); },
  'someone leaves with the button': loss => { const w = lobby(loss, 3); w.all[0].room.start(IDS); w.run(9000); w.all[1].room.leave(); w.all[1].dead = true; assert(w.run(600000, () => w.all.filter(c => !c.dead).every(c => done(c)()))); },
  'host closes the tab mid-game': loss => { const w = lobby(loss, 4); w.all[0].room.start(IDS); w.run(15000); w.all[0].dead = true; assert(w.run(600000, () => w.all.slice(1).every(c => done(c)()))); assert.strictEqual(hosts(w).length, 1); agree(w, w.all.slice(1)); for (const c of w.all.slice(1)) assert.deepStrictEqual(c.log, IDS); },
  'host leaves the lobby before the start': loss => { const w = lobby(loss, 3); w.all[0].room.leave(); w.all[0].dead = true; w.run(16000); assert.strictEqual(hosts(w).length, 1); assert(w.run(15000, () => hosts(w)[0].room.state.players.length === 2)); assert(hosts(w)[0].room.start(IDS)); assert(w.run(600000, () => w.all.slice(1).every(c => done(c)()))); },
  'host phone sleeps, then wakes up': loss => { const w = lobby(loss, 3); w.all[0].room.start(IDS); w.run(10000); w.all[0].awake = false; w.run(40000); w.all[0].awake = true; assert(w.run(600000, () => w.all.every(c => done(c)()))); w.run(8000); assert.strictEqual(hosts(w).length, 1); agree(w, w.all); },
  'player drops offline and comes back': loss => { const w = lobby(loss, 3); w.all[0].room.start(IDS); w.run(10000); w.all[1].up = false; w.run(25000); w.all[1].up = true; assert(w.run(600000, () => w.all.every(c => done(c)()))); w.run(5000); agree(w, w.all); assert.strictEqual(hosts(w).length, 1); },
  'host drops offline and comes back': loss => { const w = lobby(loss, 4); w.all[0].room.start(IDS); w.run(10000); w.all[0].up = false; w.run(30000); w.all[0].up = true; assert(w.run(600000, () => w.all.every(c => done(c)()))); w.run(8000); assert.strictEqual(hosts(w).length, 1); agree(w, w.all); },
  'host reloads the page': loss => { const w = lobby(loss, 3); w.all[0].room.start(IDS); w.run(12000); const old = w.all[0], snap = JSON.parse(JSON.stringify(old.room.snapshot())); old.dead = true; w.run(2500); const c = w.add('p0', { host: true, resume: snap }); assert(w.run(600000, () => [c, w.all[1], w.all[2]].every(x => done(x)()))); w.run(8000); assert.strictEqual(hosts(w).length, 1); agree(w, [c, w.all[1], w.all[2]]); },
  'idle player cannot freeze the room': loss => { const w = lobby(loss, 3); w.all[2].plays = false; w.all[0].room.start(IDS); assert(w.run(900000, () => w.all.every(c => done(c)()))); assert.strictEqual(P.total(w.all[2].room.me), 0); },
  'late joiner sits out, then plays the next game': loss => { const w = lobby(loss, 2); w.all[0].room.start(IDS); w.run(8000); const c = w.add('late'); w.run(12000); assert(c.room.me && !c.room.me.in); assert(w.run(600000, () => w.all.every(x => done(x)()))); assert(w.run(15000, () => w.all[0].room.start(IDS.slice().reverse()))); assert(w.run(600000, () => w.all.every(x => done(x)() && x.room.state.g === 2))); assert.strictEqual(c.log.length, 7); agree(w, w.all); },
  'wrong code': loss => { const w = World(loss); const c = w.add('x'); w.run(9000); assert.strictEqual(c.fail, 'missing'); },
  'two lobbies opened on one code': loss => { const w = World(loss); w.add('p0', { host: true }); w.add('p1', { host: true }); w.run(25000); assert.strictEqual(hosts(w).length, 1); assert.strictEqual(hosts(w)[0].room.state.players.length, 2); },
  'bad data from a player is ignored': () => { const w = lobby(0, 2); w.all[0].room.start(IDS); for (const m of [null, 5, {}, { t: 'me' }, { t: 'st' }, { t: 'me', id: 'p1', name: 'p1', g: 1, r: 0, res: { s: 9999 } }, { t: 'me', id: 'p1', name: 'p1', g: 1, r: 5, res: { s: 100 } }]) w.all[0].room.receive(m); assert.strictEqual(P.total(w.all[0].room.state.players[1]), 0); },
};
let runs = 0, bad = 0;
for (const [name, fn] of Object.entries(tests)) for (const loss of [0, 0.1, 0.3]) for (let k = 1; k <= 12; k++) { seed = k * 7919 + loss * 1000; runs++; try { fn(loss); } catch (e) { bad++; if (bad < 12) console.log(`FAIL ${name} (loss ${loss}, seed ${k}): ${e.message.split('\n')[0]}`); } }
assert.deepStrictEqual(P.places([{ score: 9 }, { score: 5 }, { score: 5 }, { score: 1 }]).map(x => x.place), [1, 2, 2, 4]);
console.log(`${runs} simulated lobbies, ${bad} failed`); process.exit(bad ? 1 : 0);
