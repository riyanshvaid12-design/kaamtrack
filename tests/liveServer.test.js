// Server side of Gemini Live: a single-use token is minted with the key (never sent to phones), and
// the model is checked with a real setup → setupComplete round trip before phones use it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const Live = await import('../server/live.js');

test('live server: token minted at auth_tokens with the key; a session probe needs setupComplete', async () => {
  let seen = null;
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      seen = { url: req.url, key: req.headers['x-goog-api-key'], body: JSON.parse(b) };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ name: 'auth_tokens/abc123' }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  process.env.GEMINI_API_BASE = `http://127.0.0.1:${srv.address().port}`;
  process.env.GEMINI_API_KEY = '"test-key"';
  try {
    Live._resetLive();
    assert.equal(Live.liveEnabled(), true);
    const t = await Live.mintToken();
    assert.equal(t.ok, true);
    assert.equal(t.token, 'auth_tokens/abc123');
    assert.equal(seen.url, '/v1beta/auth_tokens');
    assert.equal(seen.key, 'test-key'); // quotes stripped
    assert.equal(seen.body.uses, 1);
    class WS {
      constructor(url) {
        this.url = url;
        setTimeout(() => this.onopen?.(), 1);
      }
      send(s) {
        const m = JSON.parse(s);
        setTimeout(() => (m.setup.model === 'models/good' ? this.onmessage?.({ data: '{"setupComplete":{}}' }) : this.onclose?.({ code: 1008, reason: 'model not found' })), 1);
      }
      close() {}
    }
    assert.deepEqual(await Live.probeSession('tok', 'good', { WS }), { ok: true });
    const bad = await Live.probeSession('tok', 'nope', { WS });
    assert.equal(bad.ok, false);
    assert.match(bad.why, /model not found/);
  } finally {
    delete process.env.GEMINI_API_BASE;
    delete process.env.GEMINI_API_KEY;
    srv.close();
  }
});
