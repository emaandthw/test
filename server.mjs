import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const COOKIE = 'reader_session';
const SESSION_TTL = 8 * 60 * 60 * 1000;
const IDLE_TTL = 2 * 60 * 60 * 1000;
const SNOWFLAKE = /^\d{16,22}$/;
const ASSETS = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/demo-data.js', ['demo-data.js', 'text/javascript; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);

class AppError extends Error {
  constructor(status, message, code = 'REQUEST_FAILED', retryAfter) {
    super(message);
    Object.assign(this, { status, code, retryAfter });
  }
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(part => {
    const at = part.indexOf('=');
    return at < 0 ? ['', ''] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
  }));
}

function setSessionCookie(res, value, maxAge = SESSION_TTL / 1000, secure = false) {
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}

function normalizePublicOrigin(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin;
  } catch {}
  throw new Error('PUBLIC_ORIGIN phải là địa chỉ HTTPS của web, ví dụ https://reader.example.com, không kèm đường dẫn.');
}

async function readJson(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) {
    throw new AppError(415, 'Yêu cầu phải dùng JSON.');
  }
  let body = '';
  for await (const chunk of req) {
    body += chunk.toString('utf8');
    if (Buffer.byteLength(body) > 8192) throw new AppError(413, 'Dữ liệu quá dài.');
  }
  try { return JSON.parse(body); }
  catch { throw new AppError(400, 'Dữ liệu không hợp lệ.'); }
}

function mediaUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password &&
        ['cdn.discordapp.com', 'media.discordapp.net', 'images-ext-1.discordapp.net', 'images-ext-2.discordapp.net'].includes(url.hostname)) {
      return url.href;
    }
  } catch {}
  return null;
}

function publicUser(user = {}, nickname) {
  const avatar = /^[a-zA-Z0-9_]+$/.test(user.avatar || '') && SNOWFLAKE.test(user.id || '')
    ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.webp?size=96` : null;
  return {
    id: user.id,
    username: user.username || 'unknown',
    displayName: nickname || user.global_name || user.username || 'Người dùng',
    avatarUrl: avatar,
    bot: Boolean(user.bot),
  };
}

function publicMessage(message) {
  return {
    id: message.id,
    channelId: message.channel_id,
    content: message.content || '',
    timestamp: message.timestamp,
    edited: Boolean(message.edited_timestamp),
    type: message.type,
    author: publicUser(message.author, message.member?.nick),
    mentions: (message.mentions || []).map(user => publicUser(user)),
    attachments: (message.attachments || []).map(item => ({
      id: item.id,
      name: item.filename || 'Tệp đính kèm',
      url: mediaUrl(item.url),
      previewUrl: mediaUrl(item.proxy_url) || mediaUrl(item.url),
      contentType: item.content_type || '',
      width: item.width,
      height: item.height,
      size: item.size,
    })).filter(item => item.url),
    embeds: (message.embeds || []).slice(0, 10).map(embed => ({
      title: embed.title,
      description: embed.description,
      url: embed.url,
      image: mediaUrl(embed.image?.proxy_url) || mediaUrl(embed.image?.url),
    })),
    reply: message.referenced_message ? {
      author: publicUser(message.referenced_message.author),
      content: message.referenced_message.content || 'Tệp đính kèm',
    } : null,
    stickers: (message.sticker_items || []).map(sticker => sticker.name),
  };
}

export function createApp({ fetchImpl = fetch, now = Date.now, publicOrigin } = {}) {
  const externalOrigin = normalizePublicOrigin(publicOrigin);
  const externalHost = externalOrigin ? new URL(externalOrigin).host : null;
  const sessions = new Map();

  function pruneSessions() {
    for (const [id, session] of sessions) {
      if (session.expiresAt <= now() || session.lastUsed + IDLE_TTL <= now()) sessions.delete(id);
    }
  }

  async function discordGet(session, path) {
    if (session.retryAt > now()) {
      throw new AppError(429, 'Discord đang giới hạn lượt tải. Vui lòng đợi một chút.', 'RATE_LIMITED', Math.ceil((session.retryAt - now()) / 1000));
    }
    let response;
    try {
      response = await fetchImpl(`https://discord.com/api/v10${path}`, {
        method: 'GET',
        headers: { Authorization: session.token, 'User-Agent': 'LocalDiscordReader/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
      });
    } catch {
      throw new AppError(502, 'Chưa kết nối được với Discord. Kiểm tra mạng rồi thử lại.', 'DISCORD_UNAVAILABLE');
    }
    if (response.status === 429) {
      const data = await response.json().catch(() => ({}));
      const retryAfter = Math.max(1, Math.ceil(Number(data.retry_after) || Number(response.headers.get('retry-after')) || 10));
      session.retryAt = now() + retryAfter * 1000;
      throw new AppError(429, `Discord yêu cầu chờ ${retryAfter} giây trước khi tải tiếp.`, 'RATE_LIMITED', retryAfter);
    }
    if (response.status === 401) throw new AppError(401, 'Token không hợp lệ hoặc đã hết hiệu lực. Hãy kết nối lại.', 'DISCORD_AUTH');
    if (response.status === 403) throw new AppError(403, 'Discord không cho tài khoản này đọc nội dung đó.', 'NO_ACCESS');
    if (response.status === 404) throw new AppError(404, 'Không tìm thấy server hoặc kênh này.', 'NOT_FOUND');
    if (!response.ok) throw new AppError(502, 'Discord chưa xử lý được yêu cầu. Vui lòng thử lại sau.', 'DISCORD_UNAVAILABLE');
    try { return await response.json(); }
    catch { throw new AppError(502, 'Discord trả về dữ liệu không hợp lệ.', 'DISCORD_UNAVAILABLE'); }
  }

  return async function app(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://cdn.discordapp.com https://media.discordapp.net https://images-ext-1.discordapp.net https://images-ext-2.discordapp.net; media-src https://cdn.discordapp.com https://media.discordapp.net; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    let sessionId;
    try {
      const port = req.socket.localPort;
      const localHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      const localHealthCheck = req.method === 'GET' && req.url === '/health' && localHosts.includes(req.headers.host);
      const allowedHosts = externalHost ? [externalHost] : localHosts;
      if (!allowedHosts.includes(req.headers.host) && !localHealthCheck) throw new AppError(403, 'Tên miền truy cập không khớp cấu hình máy chủ.');
      const expectedOrigin = externalOrigin || `http://${req.headers.host}`;
      const url = new URL(req.url, expectedOrigin);
      const path = url.pathname;
      const fetchSite = req.headers['sec-fetch-site'];
      if ((path.startsWith('/api/') && ['cross-site', 'same-site'].includes(fetchSite)) || (req.headers.origin && req.headers.origin !== expectedOrigin)) {
        throw new AppError(403, 'Yêu cầu khác nguồn bị từ chối.');
      }
      if (externalOrigin && !localHealthCheck) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      pruneSessions();
      sessionId = cookies(req)[COOKIE];
      const session = sessions.get(sessionId);
      if (session) session.lastUsed = now();

      if (req.method === 'GET' && path === '/health') return json(res, 200, { ok: true });

      if (path === '/api/session') {
        if (req.method === 'GET') {
          if (!session && sessionId) setSessionCookie(res, '', 0, Boolean(externalOrigin));
          return json(res, 200, { connected: Boolean(session), user: session?.user || null });
        }
        if (req.method === 'DELETE') {
          sessions.delete(sessionId);
          setSessionCookie(res, '', 0, Boolean(externalOrigin));
          return json(res, 200, { connected: false });
        }
        if (req.method === 'POST') {
          const data = await readJson(req);
          const token = typeof data?.token === 'string' ? data.token.trim() : '';
          if (!/^[A-Za-z0-9_.-]{20,4096}$/.test(token)) {
            throw new AppError(400, 'Hãy nhập token tài khoản hợp lệ, không kèm dấu nháy.', 'INVALID_TOKEN');
          }
          const nextSession = { token, retryAt: 0, expiresAt: now() + SESSION_TTL, lastUsed: now(), cache: new Map() };
          nextSession.user = publicUser(await discordGet(nextSession, '/users/@me'));
          sessions.delete(sessionId);
          if (sessions.size >= 5) sessions.delete(sessions.keys().next().value);
          const nextId = randomBytes(32).toString('hex');
          sessions.set(nextId, nextSession);
          setSessionCookie(res, nextId, SESSION_TTL / 1000, Boolean(externalOrigin));
          return json(res, 200, { connected: true, user: nextSession.user });
        }
        throw new AppError(405, 'Phương thức không được hỗ trợ.');
      }

      if (path.startsWith('/api/')) {
        if (req.method !== 'GET') throw new AppError(405, 'Trang này chỉ hỗ trợ đọc tin nhắn.');
        if (!session) throw new AppError(401, 'Phiên kết nối đã hết. Hãy nhập lại token.', 'SESSION_EXPIRED');

        async function cached(key, load) {
          const old = session.cache.get(key);
          if (old && old.expiresAt > now()) return old.data;
          const data = await load();
          session.cache.set(key, { data, expiresAt: now() + 60000 });
          return data;
        }

        if (path === '/api/guilds') {
          const guilds = await cached('guilds', async () => {
            const results = [];
            let after = '';
            for (let page = 0; page < 5; page++) {
              const query = new URLSearchParams({ limit: '200', ...(after ? { after } : {}) });
              const items = await discordGet(session, `/users/@me/guilds?${query}`);
              if (!Array.isArray(items)) throw new AppError(502, 'Danh sách server không hợp lệ.');
              results.push(...items.map(guild => ({
                id: guild.id,
                name: guild.name,
                iconUrl: guild.icon && /^[a-zA-Z0-9_]+$/.test(guild.icon) && SNOWFLAKE.test(guild.id)
                  ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.webp?size=96` : null,
              })));
              if (items.length < 200) break;
              after = items.at(-1).id;
            }
            return results;
          });
          return json(res, 200, { guilds });
        }

        const channelMatch = path.match(/^\/api\/guilds\/(\d{16,22})\/channels$/);
        if (channelMatch) {
          const channels = await cached(`channels:${channelMatch[1]}`, async () => {
            const items = await discordGet(session, `/guilds/${channelMatch[1]}/channels`);
            if (!Array.isArray(items)) throw new AppError(502, 'Danh sách kênh không hợp lệ.');
            const categories = new Map(items.filter(item => item.type === 4).map(item => [item.id, item]));
            return items.filter(item => item.type === 0 || item.type === 5).map(item => ({
              id: item.id,
              name: item.name,
              topic: item.topic || '',
              position: item.position || 0,
              category: categories.get(item.parent_id)?.name || 'Kênh trò chuyện',
              categoryPosition: categories.get(item.parent_id)?.position ?? -1,
            })).sort((a, b) => a.categoryPosition - b.categoryPosition || a.position - b.position);
          });
          return json(res, 200, { channels });
        }

        const messageMatch = path.match(/^\/api\/channels\/(\d{16,22})\/messages$/);
        if (messageMatch) {
          const before = url.searchParams.get('before');
          const after = url.searchParams.get('after');
          if ((before && !SNOWFLAKE.test(before)) || (after && !SNOWFLAKE.test(after)) || (before && after)) {
            throw new AppError(400, 'Mốc tải tin nhắn không hợp lệ.');
          }
          const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
          const query = new URLSearchParams({ limit: String(Math.floor(limit)) });
          if (before) query.set('before', before);
          if (after) query.set('after', after);
          const messages = await discordGet(session, `/channels/${messageMatch[1]}/messages?${query}`);
          if (!Array.isArray(messages)) throw new AppError(502, 'Danh sách tin nhắn không hợp lệ.');
          return json(res, 200, { messages: messages.map(publicMessage), hasMore: messages.length === Number(query.get('limit')) });
        }
        throw new AppError(404, 'Đường dẫn không tồn tại.');
      }

      const asset = ASSETS.get(path);
      if (asset && (req.method === 'GET' || req.method === 'HEAD')) {
        const contents = await readFile(new URL(`./public/${asset[0]}`, import.meta.url));
        res.writeHead(200, { 'Content-Type': asset[1], 'Content-Length': contents.length });
        return res.end(req.method === 'HEAD' ? undefined : contents);
      }
      throw new AppError(404, 'Trang không tồn tại.');
    } catch (error) {
      if (error.code === 'DISCORD_AUTH' && sessionId) {
        sessions.delete(sessionId);
        setSessionCookie(res, '', 0, Boolean(externalOrigin));
      }
      if (res.headersSent) return res.end();
      if (error.retryAfter) res.setHeader('Retry-After', String(error.retryAfter));
      json(res, error.status || 500, {
        error: error.status ? error.message : 'Có lỗi khi xử lý yêu cầu. Vui lòng thử lại.',
        code: error.code || 'INTERNAL_ERROR',
        ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
      });
    }
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fileURLToPath(pathToFileURL(process.argv[1]))) {
  const port = Number(process.env.PORT || 3210);
  const host = process.env.HOST || '127.0.0.1';
  const publicOrigin = process.env.PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT không hợp lệ.');
  if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !publicOrigin) {
    throw new Error('Hãy đặt PUBLIC_ORIGIN=https://ten-mien-cua-ban trước khi mở truy cập từ bên ngoài.');
  }
  const server = http.createServer(createApp({ publicOrigin }));
  server.requestTimeout = 20000;
  server.headersTimeout = 15000;
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? `Cổng ${port} đang được sử dụng. Chọn PORT khác.` : 'Không khởi động được máy chủ.');
    process.exitCode = 1;
  });
  server.listen(port, host, () => console.log(`Discord Reader đang chạy tại ${publicOrigin || `http://127.0.0.1:${port}`}`));
}
