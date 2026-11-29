import { demoUser, demoGuilds, demoChannels, getDemoMessages } from './demo-data.js';

const $ = id => document.getElementById(id);
const state = {
  connected: false, demo: false, user: null, guilds: [], channels: [], messages: [],
  guild: null, channel: null, hasMore: false, loading: false, generation: 0,
  controller: null, timer: null, retryAt: 0, toastTimer: null,
};
const timeFormat = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function initials(name = '?') {
  return name.split(/[\s_-]+/u).filter(Boolean).slice(0, 2).map(word => [...word][0]).join('').toLocaleUpperCase();
}

function avatar(user, className = 'avatar') {
  const element = node('div', className, initials(user.displayName));
  if (user.avatarUrl) {
    const img = node('img');
    img.src = user.avatarUrl;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => img.replaceWith(document.createTextNode(initials(user.displayName))), { once: true });
    element.replaceChildren(img);
  }
  return element;
}

function safeLink(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function linkTo(url, text, className = '') {
  const link = node('a', className, text);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

// Text is rendered as DOM nodes; messages never enter innerHTML.
function inlineText(parent, text, mentions = []) {
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|<@!?\d+>|<#\d+>|<a?:\w+:\d+>|https?:\/\/[^\s<>]+)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    parent.append(document.createTextNode(text.slice(last, match.index)));
    const value = match[0];
    if (value.startsWith('`')) parent.append(node('code', '', value.slice(1, -1)));
    else if (value.startsWith('**')) parent.append(node('strong', '', value.slice(2, -2)));
    else if (value.startsWith('<@')) {
      const id = value.replace(/\D/g, '');
      const user = mentions.find(item => item.id === id);
      parent.append(node('span', 'mention', `@${user?.displayName || id}`));
    } else if (value.startsWith('<#')) {
      const id = value.replace(/\D/g, '');
      parent.append(node('span', 'mention', `#${state.channels.find(item => item.id === id)?.name || id}`));
    } else if (value.startsWith('<')) {
      parent.append(document.createTextNode(`:${value.split(':')[1]}:`));
    } else {
      const url = safeLink(value);
      parent.append(url ? linkTo(url, value) : document.createTextNode(value));
    }
    last = match.index + value.length;
  }
  parent.append(document.createTextNode(text.slice(last)));
}

function contentNode(message) {
  const element = node('div', 'message-content');
  const blocks = message.content.split('```');
  blocks.forEach((block, i) => {
    if (i % 2) {
      const pre = node('pre');
      const code = block.replace(/^[a-zA-Z0-9_+-]+\r?\n/, '');
      pre.append(node('code', '', code));
      element.append(pre);
    } else inlineText(element, block, message.mentions);
  });
  if (!message.content && !message.attachments.length && !message.embeds.length) {
    element.textContent = message.stickers.length ? `Sticker: ${message.stickers.join(', ')}` : 'Tin nhắn hệ thống hoặc nội dung không được hỗ trợ.';
  }
  return element;
}

function messageCard(message) {
  const card = node('article', 'message-card');
  card.dataset.messageId = message.id;
  card.append(avatar(message.author));
  const body = node('div', 'message-body');
  const header = node('div', 'message-header');
  header.append(node('span', 'author-name', message.author.displayName));
  header.append(node('span', 'author-handle', `@${message.author.username}`));
  if (message.author.bot) header.append(node('span', 'bot-tag', 'BOT'));
  const time = node('time', 'message-time', timeFormat.format(new Date(message.timestamp)));
  time.dateTime = message.timestamp;
  time.title = new Date(message.timestamp).toLocaleString('vi-VN');
  header.append(time);
  body.append(header);
  if (message.reply) {
    const reply = node('div', 'reply-preview');
    reply.append(node('strong', '', `↳ ${message.reply.author.displayName}: `), document.createTextNode(message.reply.content));
    body.append(reply);
  }
  body.append(contentNode(message));
  if (message.attachments.length) {
    const list = node('div', 'attachment-list');
    for (const attachment of message.attachments) {
      const isImage = /^image\/(?:png|jpe?g|gif|webp|avif)$/i.test(attachment.contentType);
      const link = linkTo(attachment.url, isImage ? '' : `↗ ${attachment.name}`, isImage ? 'attachment-image' : 'file-link');
      if (isImage) {
        const img = node('img');
        img.src = attachment.previewUrl;
        img.alt = attachment.name;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error', () => {
          link.className = 'file-link';
          link.textContent = `↗ ${attachment.name}`;
        }, { once: true });
        link.append(img);
      }
      list.append(link);
    }
    body.append(list);
  }
  for (const embed of message.embeds) {
    if (!embed.title && !embed.description && !embed.image) continue;
    const block = node('div', 'embed-card');
    if (embed.title) {
      const url = safeLink(embed.url);
      block.append(url ? linkTo(url, embed.title) : node('strong', '', embed.title));
    }
    if (embed.description) block.append(node('p', '', embed.description));
    if (embed.image) {
      const img = node('img');
      img.src = embed.image;
      img.alt = embed.title || 'Ảnh trong tin nhắn';
      img.loading = 'lazy';
      img.addEventListener('error', () => img.remove(), { once: true });
      block.append(img);
    }
    body.append(block);
  }
  const actions = node('div', 'message-actions');
  for (const [label, value] of [['Copy', message.content || message.attachments.map(item => item.url).join('\n')], ['ID', message.id]]) {
    const button = node('button', '', label);
    button.type = 'button';
    button.setAttribute('aria-label', label === 'ID' ? 'Sao chép ID tin nhắn' : 'Sao chép nội dung tin nhắn');
    button.addEventListener('click', () => copy(value));
    actions.append(button);
  }
  if (!state.demo) actions.append(linkTo(`https://discord.com/channels/${state.guild.id}/${state.channel.id}/${message.id}`, 'Mở ↗'));
  if (message.edited) actions.append(node('span', 'edited-label', 'đã chỉnh sửa'));
  body.append(actions);
  card.append(body);
  return card;
}

async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast('Đã sao chép');
  } catch { toast('Trình duyệt chưa cho phép sao chép. Bạn có thể nhấn giữ nội dung để chọn.'); }
}

function toast(message) {
  clearTimeout(state.toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  state.toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

function notice(message = '') {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...options });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Không kết nối được với máy chủ. Hãy kiểm tra mạng rồi thử tải lại trang.');
  }
  const data = await response.json();
  if (!response.ok) {
    if (data.retryAfter) state.retryAt = Date.now() + data.retryAfter * 1000;
    const error = new Error(data.error || 'Không tải được dữ liệu.');
    Object.assign(error, { status: response.status, code: data.code });
    throw error;
  }
  return data;
}

function handleError(error) {
  if (error.name === 'AbortError') return;
  if (error.status === 401 && state.connected) {
    reset();
    openConnection();
    $('connect-error').textContent = error.message;
    $('connect-error').hidden = false;
  } else notice(error.message);
}

function setSidebar(open) {
  document.body.classList.toggle('sidebar-open', open);
  $('sidebar-overlay').hidden = !open;
  $('menu-button').setAttribute('aria-expanded', String(open));
  $('channel-sidebar').inert = !open && matchMedia('(max-width: 850px)').matches;
}

function renderAccount() {
  const available = state.connected || state.demo;
  $('connection-label').textContent = state.demo ? 'Đang xem thử' : state.connected ? 'Đã kết nối' : 'Chưa kết nối';
  $('connection-dot').classList.toggle('online', available);
  $('account-name').textContent = state.user ? `@${state.user.username}` : 'Chỉ đọc tin nhắn';
  $('mode-badge').textContent = state.demo ? 'XEM THỬ' : 'CHỈ ĐỌC';
  $('auto-refresh').disabled = !state.connected;
  $('account-button').replaceChildren(...(state.user ? [...avatar(state.user).childNodes] : [document.createTextNode('?')]));
  $('account-button').title = state.user?.displayName || 'Tài khoản';
}

function renderServers() {
  $('server-list').replaceChildren(...state.guilds.map(guild => {
    const button = node('button', `server-icon${state.guild?.id === guild.id ? ' active' : ''}`, initials(guild.name));
    button.title = guild.name;
    button.setAttribute('aria-label', guild.name);
    button.setAttribute('aria-pressed', String(state.guild?.id === guild.id));
    if (guild.iconUrl) {
      const img = node('img');
      img.src = guild.iconUrl;
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('error', () => img.replaceWith(document.createTextNode(initials(guild.name))), { once: true });
      button.replaceChildren(img);
    }
    button.addEventListener('click', () => selectGuild(guild));
    return button;
  }));
}

function renderChannels() {
  const fragment = document.createDocumentFragment();
  const query = $('channel-search').value.trim().toLocaleLowerCase('vi');
  let lastCategory;
  for (const channel of state.channels.filter(item => item.name.toLocaleLowerCase('vi').includes(query))) {
    if (channel.category !== lastCategory) {
      fragment.append(node('p', 'category-name', channel.category));
      lastCategory = channel.category;
    }
    const button = node('button', `channel-button${state.channel?.id === channel.id ? ' active' : ''}`);
    button.append(node('span', 'channel-hash', '#'), node('span', 'channel-label', channel.name));
    button.title = channel.topic || channel.name;
    button.setAttribute('aria-pressed', String(state.channel?.id === channel.id));
    button.addEventListener('click', () => selectChannel(channel));
    fragment.append(button);
  }
  if (!fragment.childNodes.length) fragment.append(node('p', 'sidebar-placeholder', query ? 'Không có kênh phù hợp.' : 'Không có kênh văn bản để hiển thị.'));
  $('channel-list').replaceChildren(fragment);
}

function renderMessages({ bottom = false } = {}) {
  const query = $('message-search').value.trim().toLocaleLowerCase('vi');
  const visible = state.messages.filter(message => `${message.content} ${message.author.displayName} ${message.author.username} ${message.attachments.map(item => item.name).join(' ')}`.toLocaleLowerCase('vi').includes(query));
  const fragment = document.createDocumentFragment();
  let lastDate;
  for (const message of visible) {
    const date = dateFormat.format(new Date(message.timestamp));
    if (date !== lastDate) {
      fragment.append(node('div', 'date-divider', date));
      lastDate = date;
    }
    fragment.append(messageCard(message));
  }
  $('message-list').replaceChildren(fragment);
  $('message-count').textContent = query ? `${visible.length}/${state.messages.length} tin` : `${state.messages.length} tin`;
  $('empty-state').hidden = visible.length > 0 || state.loading;
  $('empty-state').textContent = query ? 'Không có tin phù hợp trong phần đã tải.' : 'Kênh này chưa có tin nhắn để hiển thị.';
  $('older-button').hidden = !state.hasMore;
  $('older-button').disabled = state.loading;
  $('refresh-button').disabled = state.loading || !state.channel;
  $('message-list').setAttribute('aria-busy', String(state.loading));
  if (bottom) requestAnimationFrame(() => { $('message-scroller').scrollTop = $('message-scroller').scrollHeight; });
}

function reset() {
  state.controller?.abort();
  clearInterval(state.timer);
  Object.assign(state, { connected: false, demo: false, user: null, guilds: [], channels: [], messages: [], guild: null, channel: null, hasMore: false, loading: false, generation: state.generation + 1, retryAt: 0 });
  $('welcome').hidden = false;
  $('conversation').hidden = true;
  $('guild-name').textContent = 'Discord Reader';
  $('channel-name').textContent = 'Tin nhắn';
  $('channel-description').textContent = 'Discord, trong một góc web gọn gàng.';
  $('channel-list').replaceChildren(node('p', 'sidebar-placeholder', 'Kết nối để xem các kênh của bạn.'));
  $('message-list').replaceChildren();
  $('message-search').value = '';
  $('channel-search').value = '';
  $('auto-refresh').checked = false;
  $('refresh-button').disabled = true;
  $('update-status').textContent = 'Sẵn sàng kết nối';
  $('token-input').value = '';
  notice();
  setSidebar(false);
  renderAccount();
  renderServers();
}

function openConnection() {
  const connected = state.connected;
  $('connect-title').textContent = connected ? state.user.displayName : 'Kết nối Discord';
  $('connect-description').textContent = connected ? `Đang kết nối bằng tài khoản @${state.user.username}.` : 'Nhập token tài khoản của bạn để mở danh sách server và đọc tin nhắn.';
  $('connect-form').hidden = connected;
  $('dialog-demo').hidden = connected;
  $('disconnect-button').hidden = !connected && !state.demo;
  $('disconnect-button').textContent = state.demo ? 'Thoát chế độ xem thử' : 'Ngắt kết nối tài khoản';
  $('connect-error').hidden = true;
  $('token-input').value = '';
  $('token-input').type = 'password';
  $('show-token').textContent = 'Hiện';
  if (!$('connect-dialog').open) $('connect-dialog').showModal();
}

async function loadGuilds() {
  const generation = state.generation;
  $('update-status').textContent = 'Đang tải danh sách server…';
  try {
    const data = state.demo ? { guilds: demoGuilds } : await api('/api/guilds');
    if (generation !== state.generation) return;
    state.guilds = data.guilds;
    renderServers();
    if (state.guilds.length) await selectGuild(state.guilds[0]);
    else {
      $('update-status').textContent = 'Tài khoản chưa tham gia server nào';
      notice('Chưa có server để hiển thị. Trang này hỗ trợ các kênh văn bản trong server.');
    }
  } catch (error) { if (generation === state.generation) handleError(error); }
}

async function selectGuild(guild) {
  state.controller?.abort();
  state.controller = new AbortController();
  const generation = ++state.generation;
  state.guild = guild;
  state.channel = null;
  state.channels = [];
  state.messages = [];
  state.loading = false;
  $('guild-name').textContent = guild.name;
  $('channel-name').textContent = guild.name;
  $('channel-description').textContent = 'Chọn kênh để đọc tin nhắn';
  $('channel-search').value = '';
  $('message-search').value = '';
  $('conversation').hidden = true;
  $('welcome').hidden = true;
  $('refresh-button').disabled = true;
  $('update-status').textContent = 'Đang tải các kênh…';
  $('channel-list').replaceChildren(node('p', 'sidebar-placeholder', 'Đang tải các kênh…'));
  notice();
  renderServers();
  try {
    const data = state.demo ? { channels: demoChannels[guild.id] } : await api(`/api/guilds/${guild.id}/channels`, { signal: state.controller.signal });
    if (generation !== state.generation) return;
    state.channels = data.channels;
    renderChannels();
    if (state.channels.length) await selectChannel(state.channels[0]);
    else {
      $('update-status').textContent = 'Không có kênh văn bản';
      notice('Server này chưa có kênh văn bản được hỗ trợ. Hãy chọn server khác.');
    }
  } catch (error) { if (generation === state.generation) handleError(error); }
}

async function selectChannel(channel) {
  state.controller?.abort();
  state.controller = new AbortController();
  ++state.generation;
  state.channel = channel;
  state.messages = [];
  state.hasMore = false;
  state.loading = false;
  $('channel-name').textContent = channel.name;
  $('channel-description').textContent = channel.topic || state.guild.name;
  $('conversation-guild').textContent = state.guild.name;
  $('conversation-title').textContent = `# ${channel.name}`;
  $('message-search').value = '';
  $('welcome').hidden = true;
  $('conversation').hidden = false;
  setSidebar(false);
  renderChannels();
  await loadMessages('initial');
}

function byId(a, b) { return a.id.length - b.id.length || a.id.localeCompare(b.id); }

async function loadMessages(mode = 'refresh') {
  if (!state.channel || state.loading) return;
  if (state.retryAt > Date.now()) {
    notice(`Đợi ${Math.ceil((state.retryAt - Date.now()) / 1000)} giây trước khi tải tiếp.`);
    return;
  }
  const generation = state.generation;
  const scroller = $('message-scroller');
  const scrollTop = scroller.scrollTop;
  const height = scroller.scrollHeight;
  const nearBottom = height - scrollTop - scroller.clientHeight < 180;
  state.loading = true;
  notice();
  $('older-button').textContent = 'Đang tải…';
  renderMessages();
  if (mode === 'initial') $('message-list').replaceChildren(node('p', 'loading-message', 'Đang đọc tin nhắn…'));
  $('update-status').textContent = 'Đang tải tin nhắn…';
  try {
    const query = new URLSearchParams({ limit: '50' });
    if (mode === 'older' && state.messages.length) query.set('before', state.messages[0].id);
    const data = state.demo ? { messages: getDemoMessages(state.channel.id), hasMore: false }
      : await api(`/api/channels/${state.channel.id}/messages?${query}`, { signal: state.controller.signal });
    if (generation !== state.generation) return;
    const incoming = data.messages.sort(byId);
    if (mode === 'older') {
      state.messages = [...new Map([...incoming, ...state.messages].map(item => [item.id, item])).values()].sort(byId);
      state.hasMore = data.hasMore;
    } else if (mode === 'refresh' && incoming.some(item => state.messages.some(old => old.id === item.id))) {
      const first = incoming[0];
      state.messages = [...state.messages.filter(item => byId(item, first) < 0), ...incoming];
      if (!data.hasMore) { state.messages = incoming; state.hasMore = false; }
    } else {
      state.messages = incoming;
      state.hasMore = data.hasMore;
    }
    state.loading = false;
    renderMessages({ bottom: mode === 'initial' || (mode === 'refresh' && nearBottom) });
    if (mode === 'older') {
      requestAnimationFrame(() => { scroller.scrollTop = scrollTop + scroller.scrollHeight - height; });
    } else if (mode === 'refresh' && !nearBottom) scroller.scrollTop = scrollTop;
    $('update-status').textContent = state.demo ? 'Dữ liệu mẫu · chưa kết nối Discord' : `Đã cập nhật ${timeFormat.format(new Date())}`;
  } catch (error) {
    if (generation !== state.generation) return;
    state.loading = false;
    renderMessages();
    $('update-status').textContent = 'Chưa tải được · bấm ↻ để thử lại';
    handleError(error);
  } finally {
    if (generation === state.generation) $('older-button').textContent = 'Tải tin cũ hơn ↑';
  }
}

function configurePolling() {
  clearInterval(state.timer);
  if ($('auto-refresh').checked && state.connected) {
    state.timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !state.loading && Date.now() >= state.retryAt) loadMessages();
    }, 15000);
  }
}

async function startDemo() {
  if (state.connected) return;
  reset();
  state.demo = true;
  state.user = demoUser;
  $('connect-dialog').close();
  renderAccount();
  await loadGuilds();
}

$('connect-form').addEventListener('submit', async event => {
  event.preventDefault();
  $('connect-submit').disabled = true;
  $('connect-submit').textContent = 'Đang kết nối…';
  $('connect-error').hidden = true;
  try {
    const pending = api('/api/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: $('token-input').value.trim() }),
    });
    $('token-input').value = '';
    const data = await pending;
    reset();
    state.connected = true;
    state.user = data.user;
    renderAccount();
    $('connect-dialog').close();
    await loadGuilds();
  } catch (error) {
    $('connect-error').textContent = error.message;
    $('connect-error').hidden = false;
  } finally {
    $('connect-submit').disabled = false;
    $('connect-submit').textContent = 'Kết nối →';
  }
});

$('disconnect-button').addEventListener('click', async () => {
  $('disconnect-button').disabled = true;
  try {
    if (state.connected) await api('/api/session', { method: 'DELETE' });
    reset();
    $('connect-dialog').close();
    toast('Đã ngắt kết nối');
  } catch (error) { toast(error.message); }
  finally { $('disconnect-button').disabled = false; }
});

for (const id of ['home-button', 'account-button', 'welcome-connect']) $(id).addEventListener('click', openConnection);
for (const id of ['welcome-demo', 'dialog-demo']) $(id).addEventListener('click', startDemo);
$('close-dialog').addEventListener('click', () => $('connect-dialog').close());
$('connect-dialog').addEventListener('close', () => { $('token-input').value = ''; });
$('show-token').addEventListener('click', () => {
  const show = $('token-input').type === 'password';
  $('token-input').type = show ? 'text' : 'password';
  $('show-token').textContent = show ? 'Ẩn' : 'Hiện';
  $('show-token').setAttribute('aria-label', show ? 'Ẩn token' : 'Hiện token');
});
$('menu-button').addEventListener('click', () => setSidebar(!document.body.classList.contains('sidebar-open')));
$('sidebar-overlay').addEventListener('click', () => setSidebar(false));
$('channel-search').addEventListener('input', renderChannels);
$('message-search').addEventListener('input', () => renderMessages());
$('refresh-button').addEventListener('click', () => loadMessages());
$('older-button').addEventListener('click', () => loadMessages('older'));
$('auto-refresh').addEventListener('change', configurePolling);
matchMedia('(max-width: 850px)').addEventListener('change', () => setSidebar(false));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') setSidebar(false);
  if (event.key === '/' && !$('connect-dialog').open && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
    event.preventDefault();
    $('message-search').focus();
  }
});

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('theme-button').textContent = theme === 'dark' ? 'Sáng' : 'Tối';
  $('theme-button').setAttribute('aria-label', theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối');
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#101112' : '#f8f8f5';
  try { localStorage.setItem('reader-theme', theme); } catch {}
}
$('theme-button').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
try { setTheme(localStorage.getItem('reader-theme') === 'light' ? 'light' : 'dark'); } catch { setTheme('dark'); }

async function init() {
  const generation = state.generation;
  setSidebar(false);
  renderAccount();
  try {
    const data = await api('/api/session');
    if (generation !== state.generation) return;
    if (data.connected) {
      state.connected = true;
      state.user = data.user;
      renderAccount();
      await loadGuilds();
    }
  } catch (error) { if (generation === state.generation) notice(error.message); }
}
init();
