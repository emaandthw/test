import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createApp } from './server.mjs';

const TOKEN = 'test_account_token_12345678901234567890';
const USER = { id: '100000000000000001', username: 'reader', global_name: 'Reader', avatar: 'avatar_hash', email: 'private@example.invalid', token: TOKEN };
const GUILD = '110000000000000001';
const CHANNEL = '120000000000000001';
const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

async function fixture(t, handler = () => reply(USER), options = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: new URL(url), init });
    assert.equal(new URL(url).origin, 'https://discord.com');
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.Authorization, TOKEN);
    assert.equal(init.redirect, 'error');
    return handler(new URL(url), init);
  };
  const server = http.createServer(createApp({ fetchImpl, ...options }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeIdleConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin = options.publicOrigin ? new URL(options.publicOrigin).origin : base;
  let cookie = '';
  const request = (path, init = {}) => {
    const headers = { ...(cookie ? { Cookie: cookie } : {}), ...(options.publicOrigin ? { Host: new URL(origin).host } : {}), ...init.headers };
    if (!options.publicOrigin) return fetch(`${base}${path}`, { ...init, headers });
    return new Promise((resolve, reject) => {
      const outgoing = http.request(`${base}${path}`, { method: init.method || 'GET', headers }, response => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => {
          const responseHeaders = new Headers();
          for (const [key, value] of Object.entries(response.headers)) {
            for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) responseHeaders.append(key, item);
          }
          resolve(new Response(Buffer.concat(chunks), { status: response.statusCode, headers: responseHeaders }));
        });
        response.on('error', reject);
      });
      outgoing.on('error', reject);
      outgoing.end(init.body);
    });
  };
  const login = async () => {
    const response = await request('/api/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ token: TOKEN }),
    });
    cookie = response.headers.get('set-cookie')?.split(';')[0] || '';
    return response;
  };
  return { request, login, calls, base, origin };
}

test('public assets work without authentication; private routes require a session', async t => {
  const f = await fixture(t);
  for (const [path, type] of [['/', 'text/html'], ['/app.js', 'text/javascript'], ['/styles.css', 'text/css'], ['/demo-data.js', 'text/javascript'], ['/favicon.svg', 'image/svg+xml']]) {
    const response = await f.request(path);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith(type));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
    await response.text();
  }
  const head = await f.request('/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.deepEqual(await (await f.request('/api/session')).json(), { connected: false, user: null });
  assert.equal((await f.request('/api/guilds')).status, 401);
  assert.equal((await f.request('/.env')).status, 404);
  assert.equal(f.calls.length, 0);
});

test('login uses an opaque HttpOnly cookie, returns only public user data, and can be disconnected', async t => {
  const f = await fixture(t);
  const login = await f.login();
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /^reader_session=[a-f0-9]{64}; HttpOnly; SameSite=Strict;/);
  assert.ok(!cookie.includes(TOKEN));
  const user = await login.json();
  assert.equal(user.user.displayName, 'Reader');
  assert.equal(user.connected, true);
  assert.ok(!JSON.stringify(user).includes(TOKEN));
  assert.ok(!JSON.stringify(user).includes(USER.email));
  assert.equal((await (await f.request('/api/session')).json()).connected, true);
  const logout = await f.request('/api/session', { method: 'DELETE' });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await f.request('/api/guilds')).status, 401);
});

test('guild and channel lists are cached; messages are sanitized and paginated', async t => {
  const f = await fixture(t, url => {
    if (url.pathname.endsWith('/users/@me')) return reply(USER);
    if (url.pathname.endsWith('/users/@me/guilds')) return reply([{ id: GUILD, name: 'Server', icon: 'icon_hash', permissions: 'private' }]);
    if (url.pathname.endsWith(`/guilds/${GUILD}/channels`)) return reply([
      { id: '190000000000000001', type: 4, name: 'Chat', position: 0 },
      { id: CHANNEL, type: 0, name: 'general', position: 1, parent_id: '190000000000000001' },
      { id: '120000000000000002', type: 5, name: 'news', position: 0 },
      { id: '120000000000000003', type: 2, name: 'voice' },
    ]);
    if (url.pathname.endsWith(`/channels/${CHANNEL}/messages`)) return reply([{
      id: '130000000000000001', channel_id: CHANNEL, content: '<script>alert(1)</script>', timestamp: new Date().toISOString(), author: USER,
      attachments: [
        { id: '1', filename: 'image.png', url: 'https://cdn.discordapp.com/attachments/a/image.png?signature=valid', content_type: 'image/png' },
        { id: '2', filename: 'bad.png', url: 'https://evil.invalid/tracker.png' },
      ],
      embeds: [{ title: 'embed', image: { url: 'https://evil.invalid/tracker.png' } }],
    }]);
    throw new Error('Unexpected mock endpoint');
  });
  assert.equal((await f.login()).status, 200);
  const guilds = await (await f.request('/api/guilds')).json();
  assert.equal(guilds.guilds[0].name, 'Server');
  assert.equal(guilds.guilds[0].permissions, undefined);
  await (await f.request('/api/guilds')).json();
  assert.equal(f.calls.filter(call => call.url.pathname.endsWith('/users/@me/guilds')).length, 1);
  const channels = await (await f.request(`/api/guilds/${GUILD}/channels`)).json();
  assert.equal(channels.channels.length, 2);
  assert.equal(channels.channels.find(channel => channel.id === CHANNEL).category, 'Chat');
  const messages = await (await f.request(`/api/channels/${CHANNEL}/messages?before=140000000000000001&limit=1`)).json();
  assert.equal(messages.hasMore, true);
  assert.equal(messages.messages[0].content, '<script>alert(1)</script>');
  assert.equal(messages.messages[0].attachments.length, 1);
  assert.equal(messages.messages[0].embeds[0].image, null);
  assert.ok(!JSON.stringify(messages).includes(TOKEN));
  assert.equal(f.calls.at(-1).url.searchParams.get('before'), '140000000000000001');
  assert.equal(f.calls.at(-1).url.searchParams.get('limit'), '1');
});

test('cross-origin and forged Host requests are rejected before reaching Discord', async t => {
  const f = await fixture(t);
  const body = JSON.stringify({ token: TOKEN });
  assert.equal((await f.request('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.invalid' }, body })).status, 403);
  assert.equal((await f.request('/api/session', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  const forgedHostStatus = await new Promise((resolve, reject) => {
    http.get(`${f.base}/api/session`, { headers: { Host: 'evil.invalid' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(forgedHostStatus, 403);
  assert.equal(f.calls.length, 0);
});

test('invalid credentials and upstream failures do not expose secrets or create sessions', async t => {
  const f = await fixture(t, () => reply({ message: TOKEN }, 401));
  const invalid = await f.request('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'bad' }) });
  assert.equal(invalid.status, 400);
  assert.equal(f.calls.length, 0);
  const unauthorized = await f.login();
  assert.equal(unauthorized.status, 401);
  assert.ok(!(await unauthorized.text()).includes(TOKEN));
  assert.equal((await (await f.request('/api/session')).json()).connected, false);
  const broken = await fixture(t, () => { throw new Error(TOKEN); });
  const response = await broken.login();
  assert.equal(response.status, 502);
  assert.ok(!(await response.text()).includes(TOKEN));
});

test('write requests and malformed cursors never reach Discord', async t => {
  const f = await fixture(t);
  await f.login();
  const count = f.calls.length;
  assert.equal((await f.request(`/api/channels/${CHANNEL}/messages`, { method: 'POST', body: 'no writes' })).status, 405);
  assert.equal((await f.request(`/api/channels/${CHANNEL}/messages?before=not-an-id`)).status, 400);
  assert.equal((await f.request(`/api/channels/${CHANNEL}/messages?before=130000000000000001&after=130000000000000002`)).status, 400);
  assert.equal((await f.request('/api/channels/not-an-id/messages')).status, 404);
  assert.equal(f.calls.length, count);
});

test('rate limits pause outgoing requests until retry_after has passed', async t => {
  let clock = 100000000;
  let attempts = 0;
  const f = await fixture(t, url => {
    if (url.pathname.endsWith('/users/@me')) return reply(USER);
    attempts++;
    return attempts === 1 ? reply({ retry_after: 3.2 }, 429) : reply([]);
  }, { now: () => clock });
  await f.login();
  const rateLimited = await f.request('/api/guilds');
  assert.equal(rateLimited.status, 429);
  assert.equal(rateLimited.headers.get('retry-after'), '4');
  assert.equal((await f.request('/api/guilds')).status, 429);
  assert.equal(attempts, 1);
  clock += 4001;
  assert.equal((await f.request('/api/guilds')).status, 200);
  assert.equal(attempts, 2);
});

test('idle sessions expire and active sessions also have an absolute expiry', async t => {
  let clock = 100000000;
  const f = await fixture(t, undefined, { now: () => clock });
  await f.login();
  clock += 2 * 60 * 60 * 1000 + 1;
  assert.equal((await f.request('/api/guilds')).status, 401);
  await f.login();
  for (let hour = 0; hour < 7; hour++) {
    clock += 60 * 60 * 1000;
    assert.equal((await (await f.request('/api/session')).json()).connected, true);
  }
  clock += 60 * 60 * 1000;
  assert.equal((await (await f.request('/api/session')).json()).connected, false);
});

test('Discord authentication errors revoke a previously valid session', async t => {
  const f = await fixture(t, url => url.pathname.endsWith('/users/@me') ? reply(USER) : reply({}, 401));
  await f.login();
  assert.equal((await f.request('/api/guilds')).status, 401);
  assert.equal((await (await f.request('/api/session')).json()).connected, false);
});

test('hosted deployment uses its exact HTTPS origin and Secure cookies', async t => {
  const f = await fixture(t, undefined, { publicOrigin: 'https://reader.example.com/' });
  const page = await f.request('/', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(page.status, 200, 'Opening the website from an external link must work');
  assert.equal(page.headers.get('strict-transport-security'), 'max-age=31536000');
  const login = await f.login();
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /; Secure$/);
  assert.equal((await (await f.request('/api/session')).json()).connected, true);
  assert.equal((await f.request('/api/session', { headers: { Origin: 'https://other.example.com' } })).status, 403);
  assert.equal((await f.request('/api/session', { headers: { 'Sec-Fetch-Site': 'same-site' } })).status, 403);
  assert.equal((await f.request('/api/session', { headers: { 'X-Forwarded-Host': 'evil.invalid', 'X-Forwarded-Proto': 'http' } })).status, 200, 'Proxy headers must not change the configured origin');
  const logout = await f.request('/api/session', { method: 'DELETE', headers: { Origin: f.origin } });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0; Secure$/);
});

test('internal host health checks work without exposing hosted sessions on internal URLs', async t => {
  const f = await fixture(t, undefined, { publicOrigin: 'https://reader.example.com' });
  assert.equal((await fetch(`${f.base}/health`)).status, 200);
  assert.equal((await fetch(`${f.base}/api/session`)).status, 403);
  assert.equal((await f.request('/', { headers: { Host: 'evil.invalid' } })).status, 403);
  assert.equal(f.calls.length, 0);
});

test('invalid public origin configuration is rejected at startup', () => {
  for (const publicOrigin of ['http://reader.example.com', 'https://reader.example.com/path', 'https://user:password@reader.example.com', 'https://reader.example.com?query=1', 'https://reader.example.com#fragment', 'not-a-url']) {
    assert.throws(() => createApp({ publicOrigin }), /PUBLIC_ORIGIN/);
  }
});
