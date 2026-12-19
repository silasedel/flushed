// Flushed — lobby rules: who is in, which prompt everyone is on, and when the group moves on.
// No DOM in here (tools/party-test.js runs it in Node with a lossy fake network and a fake clock).
//
// One player is the host and owns the room state; the host re-sends the whole state every couple of seconds and after
// every change. Everyone else keeps re-sending one "here's where I am" message. Nothing depends on a single message
// arriving, so lost or repeated messages fix themselves. If the host disappears, the next player in line takes over.
//
//   to everyone   {t:'st', e: epoch, h: host id, n: counter, s: state}
//   from a player {t:'me', id, name, g: game, r: prompt, res, ok: ready for the next prompt}
//   leaving       {t:'bye', id}
(function (root) {
  'use strict';
  const PROMPTS = 7, MAX_PLAYERS = 12;
  const T = { beat: 1500, off: 10000, prune: 25000, host: 9000, perTry: 3000, answer: 25000, intro: 3200, grace: 6000, next: 9000, find: 8000, gap: 4000 };
  const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L or O: they look like 1 and 0
  const CODE_LEN = 4;
  const newCode = (rand = Math.random) => Array.from({ length: CODE_LEN }, () => LETTERS[Math.floor(rand() * LETTERS.length)]).join('');
  const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, CODE_LEN);
  const cleanName = s => String(s || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 14);
  const SCORES = [0, 10, 15, 30, 60, 85, 100];
  const cleanRes = r => (r && SCORES.includes(r.s) ? { s: r.s, a: String(r.a || '').slice(0, 60), m: String(r.m || '').slice(0, 90), w: String(r.w || '').slice(0, 12) } : null);
  const progress = s => s.g * 100 + (s.phase === 'done' ? 99 : s.phase === 'play' ? 1 + s.r : 0);
  const total = p => p.res.reduce((n, r) => n + (r ? r.s : 0), 0);

  // opts: {code, id, name, host, resume, send(msg), onChange(state), onFail(why), now()}
  function Room(opts) {
    const now = opts.now || Date.now, id = opts.id;
    let S = null, epoch = 0, host = null, count = 0;   // room state as last known
    let hostAt = now(), lastBeat = -1e9, lastTick = now(), startAt = now(), sinceUp = null, closed = false;
    let roundAt = 0, allAt = 0;                          // host only: when this prompt opened, when the last answer came in
    const heard = {}, gone = {};                         // last time each player was heard from / when they left
    const me = { name: cleanName(opts.name) || 'Duck', g: 0, r: -1, res: null, ok: false };
    const isHost = () => !!S && host === id;
    const player = pid => S && S.players.find(p => p.id === pid);
    const changed = () => { if (opts.onChange) opts.onChange(S); };

    // ---------- host ----------
    function publish() { count++; lastBeat = now(); refreshWait(); opts.send({ t: 'st', e: epoch, h: id, n: count, s: S }); }
    function refreshWait() { S.next = S.phase === 'play' && allAt ? Math.max(0, T.next - (now() - allAt)) : null; }
    const active = () => S.players.filter(p => p.in && p.on);
    function join(m) {
      const t = now(); if (gone[m.id] && t - gone[m.id] < 4000) return false; // a late message from someone who just left
      let p = player(m.id), diff = false;
      if (!p) {
        if (S.players.length >= MAX_PLAYERS) { if (!S.full) S.full = []; if (!S.full.includes(m.id)) { S.full = S.full.slice(-20).concat(m.id); return true; } return false; }
        p = { id: m.id, name: '', o: 1 + Math.max(0, ...S.players.map(x => x.o)), on: true, in: false, ok: false, res: [] }; S.players.push(p); diff = true;
        if (S.full) S.full = S.full.filter(x => x !== m.id);
      }
      const nm = cleanName(m.name) || 'Duck'; if (p.name !== nm) { p.name = nm; diff = true; }
      heard[m.id] = t; if (!p.on) { p.on = true; diff = true; }
      if (S.phase === 'play' && p.in && m.g === S.g && m.r === S.r) {
        const res = cleanRes(m.res); if (res && !p.res[S.r]) { p.res[S.r] = res; diff = true; }
        if (m.ok && p.res[S.r] && !p.ok) { p.ok = true; diff = true; }
      }
      return diff;
    }
    function advance() {
      S.players.forEach(p => { if (p.in && !p.res[S.r]) p.res[S.r] = { s: 0, a: '', m: '', w: 'away' }; p.ok = false; });
      allAt = 0; roundAt = now();
      if (S.r >= PROMPTS - 1) { S.phase = 'done'; } else S.r++;
    }
    function hostTick(t) {
      let diff = join(Object.assign({ id }, me)); heard[id] = t;
      for (const p of S.players) if (p.id !== id && p.on && t - (heard[p.id] || 0) > T.off) { p.on = false; diff = true; }
      if (S.phase !== 'play') { const k = S.players.length; S.players = S.players.filter(p => p.on || p.in || t - (heard[p.id] || 0) < T.prune); if (k !== S.players.length) diff = true; }
      else {
        const A = active(), all = A.length > 0 && A.every(p => p.res[S.r]);
        if (all && !allAt) { allAt = t; diff = true; } else if (!all && allAt) { allAt = 0; diff = true; }
        const late = t - roundAt > T.answer + T.grace + (S.r === 0 ? T.intro : 0);
        if ((all && (A.every(p => p.ok) || t - allAt >= T.next)) || (!all && late)) { advance(); diff = true; }
      }
      if (diff) { publish(); changed(); } else if (t - lastBeat >= T.beat) publish();
    }
    function become() { // take over (or open) the room
      host = id; hostAt = now(); roundAt = now(); allAt = 0; S.players.forEach(p => { if (p.on && heard[p.id] === undefined) heard[p.id] = now(); });
      hostTick(now()); publish(); changed();
    }

    // ---------- everyone ----------
    function beat() { lastBeat = now(); opts.send(Object.assign({ t: 'me', id }, me)); }
    function receive(m) {
      if (closed || !m || typeof m !== 'object') return; const t = now();
      if (m.t === 'st') {
        if (m.h === id || !m.s || !Array.isArray(m.s.players)) return;
        // two hosts at once (a false alarm, or the old host waking up): whoever is further into the game wins, so nobody is
        // ever sent back a prompt; then the newer takeover, then the lower id
        const ahead = S ? progress(m.s) - progress(S) : 1, newer = ahead > 0 || (ahead === 0 && (m.e > epoch || (m.e === epoch && (m.h === host ? m.n > count : m.h < host)))); if (!newer) return;
        const first = !S; if (m.s.full && m.s.full.includes(id) && !m.s.players.some(p => p.id === id)) return fail('full');
        S = m.s; epoch = m.e; host = m.h; count = m.n; hostAt = t; heard[m.h] = t;
        S.nextAt = S.next === null || S.next === undefined ? 0 : t + S.next;
        const p = player(id);
        const missing = !p || !p.on || p.name !== me.name || (S.phase === 'play' && p.in && me.g === S.g && me.r === S.r && ((me.res && !p.res[S.r]) || (me.ok && !p.ok)));
        if (first || missing) { if (first || t - lastBeat > 400) beat(); }
        changed();
      } else if (m.t === 'me' && m.id && m.id !== id) {
        heard[m.id] = t; if (isHost() && join(m)) hostTickSoon();
      } else if (m.t === 'bye' && m.id && m.id !== id) {
        gone[m.id] = t; heard[m.id] = -1e9;
        if (isHost()) { const p = player(m.id); if (p) { if (S.phase === 'play' && p.in) p.on = false; else if (S.phase === 'done' && p.in) p.on = false; else S.players = S.players.filter(x => x !== p); hostTickSoon(); } }
        else if (S && m.id === host) { const p = player(m.id); if (p) p.on = false; hostAt = Math.min(hostAt, t - T.host); }
      }
    }
    function hostTickSoon() { publish(); changed(); hostTick(now()); }
    function fail(why) { if (closed) return; closed = true; if (opts.onFail) opts.onFail(why); }
    function tick(linkUp = true) {
      if (closed) return; const t = now();
      if (t - lastTick > T.gap || !linkUp) { // this device was asleep or offline: don't blame the others for the silence
        const lost = t - lastTick; hostAt = Math.max(hostAt, t - 1500); Object.keys(heard).forEach(k => { if (heard[k] > 0) heard[k] = Math.max(heard[k], t - 1500); });
        if (isHost() && lost > T.gap) roundAt += lost;
      }
      lastTick = t; if (!linkUp) { if (!S && t - startAt > 20000) fail('offline'); return; }
      if (sinceUp === null) { sinceUp = t; hostAt = t; }
      if (!S) {
        if (opts.host && t - sinceUp > 1300) { // nobody else is using this code: open the room
          if (opts.resume && opts.resume.s) { S = opts.resume.s; epoch = opts.resume.e || 1; count = (opts.resume.n || 0) + 50; }
          else { S = { phase: 'lobby', g: 0, r: 0, ids: [], players: [] }; epoch = 1; }
          become();
        } else { if (!opts.host && t - sinceUp > T.find) return fail('missing'); if (!opts.host && t - lastBeat > 1500) beat(); }
        return;
      }
      if (isHost()) return hostTick(t);
      // host gone quiet? the first player still around takes over, the next one steps in if they don't
      const line = S.players.filter(p => p.id !== host && (p.id === id || (p.on && t - (heard[p.id] || 0) < T.off))).sort((a, b) => a.o - b.o);
      const pos = line.findIndex(p => p.id === id);
      if (pos >= 0 && t - hostAt > T.host + pos * T.perTry) { const old = player(host); if (old) { old.on = false; if (S.phase === 'lobby') S.players = S.players.filter(p => p !== old); } epoch++; count = 0; return become(); }
      if (t - lastBeat >= T.beat) beat();
    }

    return {
      code: opts.code, id, receive, tick, isHost, total,
      get state() { return S; }, get me() { return player(id); }, get closed() { return closed; },
      hostName() { const p = player(host); return p ? p.name : ''; }, get hostId() { return host; },
      get nextLeft() { if (!S || S.phase !== 'play') return null; if (isHost()) return allAt ? Math.max(0, T.next - (now() - allAt)) : null; return S.nextAt ? Math.max(0, S.nextAt - now()) : null; },
      // host: deal the same prompts to everyone who is here
      start(ids) {
        if (!isHost() || S.phase === 'play' || ids.length !== PROMPTS) return false;
        S.players = S.players.filter(p => p.on); S.players.forEach(p => { p.in = true; p.ok = false; p.res = []; });
        S.g++; S.r = 0; S.ids = ids.slice(); S.phase = 'play'; roundAt = now(); allAt = 0; publish(); changed(); return true;
      },
      at(g, r) { if (me.g !== g || me.r !== r) { me.g = g; me.r = r; me.res = null; me.ok = false; } },
      answer(res) { if (me.res) return; me.res = cleanRes(res) || { s: 0, a: '', m: '', w: 'time' }; push(); },
      ready() { if (!me.ok) { me.ok = true; push(); } },
      rename(n) { me.name = cleanName(n) || 'Duck'; push(); },
      leave() { if (closed) return; closed = true; opts.send({ t: 'bye', id }); },
      snapshot() { return S && { host: isHost(), e: epoch, n: count, s: S }; },
      standings() { return S ? S.players.filter(p => p.in).map(p => ({ p, score: total(p) })).sort((a, b) => b.score - a.score || a.p.o - b.p.o) : []; },
    };
    function push() { if (closed || !S) return; if (isHost()) hostTick(now()); else beat(); }
  }
  // 1, 2, 2, 4: equal scores share a place
  function places(list) { let last = null, place = 0; return list.map((x, i) => { if (x.score !== last) { place = i + 1; last = x.score; } return Object.assign({ place }, x); }); }

  const Party = { Room, newCode, cleanCode, cleanName, places, total, PROMPTS, MAX_PLAYERS, CODE_LEN, T };
  if (typeof module !== 'undefined' && module.exports) module.exports = Party; else root.Party = Party;
})(typeof window !== 'undefined' ? window : globalThis);
