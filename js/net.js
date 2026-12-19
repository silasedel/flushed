// Flushed — realtime link between players. No server of our own: messages go through free public MQTT relays over
// WebSocket. Every message is sent through all relays at once and de-duplicated, so any one of them can be down.
// The lobby code picks the channel and encrypts the messages (the relays only see scrambled bytes).
(function (root) {
  'use strict';
  const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
  const enc = new TextEncoder(), dec = new TextDecoder();
  const rid = n => { const a = crypto.getRandomValues(new Uint8Array(n)); return [...a].map(b => (b % 36).toString(36)).join(''); };

  // ---------- just enough MQTT 3.1.1 (connect, subscribe, publish at QoS 0, ping) ----------
  function packet(head, ...parts) {
    const len = parts.reduce((n, p) => n + p.length, 0), out = [head]; let l = len;
    do { let b = l % 128; l = Math.floor(l / 128); if (l) b |= 128; out.push(b); } while (l);
    const u = new Uint8Array(out.length + len); u.set(out); let o = out.length; for (const p of parts) { u.set(p, o); o += p.length; }
    return u;
  }
  const str = s => { const b = enc.encode(s), u = new Uint8Array(b.length + 2); u[0] = b.length >> 8; u[1] = b.length & 255; u.set(b, 2); return u; };

  function relay(url, topic, onData, onState) {
    let ws = null, up = false, closed = false, buf = new Uint8Array(0), ping = null, retry = null, guard = null, wait = 1000;
    function set(v) { if (up !== v) { up = v; onState(); } }
    function open() {
      if (closed) return;
      try { ws = new WebSocket(url, 'mqtt'); } catch (e) { return again(); }
      const me = ws; ws.binaryType = 'arraybuffer'; buf = new Uint8Array(0);
      guard = setTimeout(() => { if (!up) drop(me); }, 8000);
      ws.onopen = () => me.send(packet(0x10, str('MQTT'), new Uint8Array([4, 2, 0, 30]), str('fl' + rid(16))));
      ws.onmessage = e => { if (ws === me) feed(new Uint8Array(e.data)); };
      ws.onclose = ws.onerror = () => drop(me);
    }
    function drop(me) {
      if (ws !== me) return; ws = null; clearTimeout(guard); clearInterval(ping); set(false);
      try { me.close(); } catch (e) { /* already closed */ } again();
    }
    function again() { if (closed) return; clearTimeout(retry); retry = setTimeout(open, wait); wait = Math.min(wait * 1.7, 15000); }
    function feed(chunk) { // packets can be split or glued together across frames
      const all = new Uint8Array(buf.length + chunk.length); all.set(buf); all.set(chunk, buf.length); buf = all;
      for (;;) {
        let len = 0, mul = 1, i = 1, b; if (buf.length < 2) return;
        do { if (i >= buf.length) return; b = buf[i++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
        if (buf.length < i + len) return;
        const type = buf[0] >> 4, body = buf.slice(i, i + len); buf = buf.slice(i + len);
        if (type === 2) { if (body[1] !== 0) return drop(ws); ws.send(packet(0x82, new Uint8Array([0, 1]), str(topic), new Uint8Array([0]))); ping = setInterval(() => { if (ws && ws.readyState === 1) ws.send(new Uint8Array([0xC0, 0])); }, 20000); }
        else if (type === 9) { clearTimeout(guard); if (body[2] === 128) return drop(ws); wait = 1000; set(true); }
        else if (type === 3) { const tl = body[0] << 8 | body[1]; onData(body.slice(2 + tl)); }
      }
    }
    open();
    return {
      get up() { return up; },
      send(bytes) { if (up && ws && ws.readyState === 1) ws.send(packet(0x30, str(topic), bytes)); },
      kick() { if (!up && !closed) { clearTimeout(retry); wait = 1000; if (ws) { const w = ws; ws = null; clearTimeout(guard); try { w.close(); } catch (e) { /* gone */ } } open(); } },
      close() { closed = true; clearTimeout(retry); clearTimeout(guard); clearInterval(ping); const w = ws; ws = null; up = false; if (w) try { if (w.readyState === 1) w.send(new Uint8Array([0xE0, 0])); w.close(); } catch (e) { /* gone */ } },
    };
  }

  // ---------- channel ----------
  async function connect(code, onMessage, onState, relays) {
    const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('flushed-lobby-v1'), iterations: 120000 }, base, 384));
    const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
    const topic = 'flushed/v1/' + [...bits.slice(32)].map(b => b.toString(16).padStart(2, '0')).join('');
    const seen = new Set(); let order = Promise.resolve(), closed = false;
    async function receive(bytes) {
      if (closed || bytes.length < 29 || bytes.length > 65536) return;
      const id = bytes.slice(0, 12).join(); if (seen.has(id)) return; // same message through another relay
      seen.add(id); if (seen.size > 600) seen.delete(seen.values().next().value);
      let m; try { m = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12)))); } catch (e) { return; }
      if (!closed && m && typeof m === 'object') onMessage(m);
    }
    const links = (relays || RELAYS).map(u => relay(u, topic, receive, () => { if (!closed && onState) onState(links.filter(l => l.up).length); }));
    return {
      get up() { return links.filter(l => l.up).length; },
      send(m) { order = order.then(async () => {
        const iv = crypto.getRandomValues(new Uint8Array(12)), body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(m))));
        const u = new Uint8Array(12 + body.length); u.set(iv); u.set(body, 12); seen.add(iv.join()); links.forEach(l => l.send(u)); }).catch(() => {}); return order; },
      kick() { links.forEach(l => l.kick()); },
      close() { order.then(() => setTimeout(() => { closed = true; links.forEach(l => l.close()); }, 150)); },
    };
  }
  const Net = { connect, RELAYS, rid };
  if (typeof module !== 'undefined' && module.exports) module.exports = Net; else root.Net = Net;
})(typeof window !== 'undefined' ? window : globalThis);
