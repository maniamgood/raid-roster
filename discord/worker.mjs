// Discord HTTP interactions bridge. No tokens belong in this file or index.html.
const API = 'https://discord.com/api/v10';
const STATUSES = { o: '可以', t: '不確定', x: '不行', _: '未填' };
const MONTHS = /^(?:[1-9]\d{3})-(?:0[1-9]|1[0-2])-\d{2}$/;
const json = (body, status = 200) => Response.json(body, { status });
const row = components => ({ type: 1, components });
const button = (label, custom_id, style = 2) => ({ type: 2, label, custom_id, style });
const text = (value, length = 1000) => String(value ?? '').slice(0, length).replace(/[\\*_`~|]/g, '\\$&');
const rosterUrl = env => env.ROSTER_URL || 'https://maniamgood.github.io/raid-roster/';
const link = env => row([{ type: 2, style: 5, label: '開啟整月出團表', url: rosterUrl(env) }]);
const errorReply = content => json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });

export function validDate(value) {
  if (typeof value !== 'string' || !MONTHS.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  return day > 0 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}
function fromHex(value, size) {
  if (typeof value !== 'string' || value.length !== size * 2 || !/^[0-9a-f]+$/i.test(value)) return null;
  return Uint8Array.from(value.match(/../g), part => parseInt(part, 16));
}
export async function verifySignature(request, body, publicKey) {
  const signature = fromHex(request.headers.get('X-Signature-Ed25519'), 64);
  const keyBytes = fromHex(publicKey, 32);
  const timestamp = request.headers.get('X-Signature-Timestamp');
  if (!signature || !keyBytes || !/^\d{10}$/.test(timestamp || '')) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  try {
    const key = await crypto.subtle.importKey('raw', keyBytes, 'Ed25519', false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, signature, new TextEncoder().encode(timestamp + body));
  } catch { return false; }
}
async function backend(env, payload, signal) {
  const url = new URL(env.APPS_SCRIPT_URL);
  if (url.protocol !== 'https:' || url.hostname !== 'script.google.com' || !/^\/macros\/s\/[^/]+\/exec$/.test(url.pathname)) throw new Error('Apps Script 網址設定錯誤');
  const options = payload
    ? { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...payload, bridgeSecret: env.DISCORD_BRIDGE_SECRET }), signal }
    : { method: 'GET', signal, cache: 'no-store' };
  const response = await fetch(url, options);
  if (!response.ok) throw new Error('出團表連線失敗，請稍後重試');
  const result = await response.json();
  if (!result.ok) throw new Error(result.error || '出團表操作失敗');
  return result;
}
async function discord(path, body, signal, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bot ${token}`;
  const response = await fetch(API + path, { method: 'PATCH', headers, body: JSON.stringify({ ...body, allowed_mentions: { parse: [] } }), signal });
  if (!response.ok) throw new Error('Discord 訊息更新失敗');
}
function replyPath(interaction) {
  return `/webhooks/${encodeURIComponent(interaction.application_id)}/${encodeURIComponent(interaction.token)}/messages/@original`;
}
function activeCharacters(state) {
  return (state.players || []).flatMap(player => (player.characters || []).filter(character => character.raid).map(character => ({ player, character })));
}
function characterName(character) {
  return [character.last, character.first].filter(Boolean).join(' ') || '未命名角色';
}
export function dailyMessage(state, date, env) {
  const raids = (state.raids || []).filter(raid => raid.date === date);
  const available = activeCharacters(state).filter(({ character }) => character.attendance?.[date] === 'o');
  const people = new Set(available.map(({ player }) => player.id)).size;
  const details = raids.length
    ? raids.slice(0, 8).map(raid => `• ${text(raid.dungeon, 120)} · ${raid.size} 人${raid.note ? `\n  ${text(raid.note, 160)}` : ''}`).join('\n')
    : '當天尚未安排副本，可先登記出席。';
  const names = available.slice(0, 15).map(({ player, character }) => `${text(characterName(character), 50)}（${text(player.name, 30)}）`).join('、');
  return {
    content: '',
    embeds: [{ title: `${date} 魔獸永恆服出團`, description: (details + (raids.length > 8 ? '\n其餘副本請看網頁。' : '')).slice(0,4096), color: 0xe6bd73,
      fields: [{ name: '可出席成員', value: `${people} 人`, inline: true }, { name: '可用角色', value: `${available.length} 隻`, inline: true },
        { name: '角色名單', value: ((names || '目前還沒有人填「可以」。').slice(0,960) + (available.length > 15 || names.length > 960 ? '\n完整名單請看網頁。' : '')).slice(0,1024) }],
      footer: { text: '同一成員的分身不重複計人數。網頁變更後可按「更新人數」。' } }],
    components: [row([button('○ 可以', `att:o:${date}`, 3), button('△ 不確定', `att:t:${date}`), button('× 不行', `att:x:${date}`, 4), button('清空', `att:_:${date}`), button('更新人數', `refresh:${date}`)]), link(env)],
    allowed_mentions: { parse: [] }
  };
}
export function characterPicker(state, date, status, originId, requestedPage, env) {
  const characters = activeCharacters(state).map(item => ({ ...item, value: JSON.stringify([item.player.id, item.character.id]) })).filter(item => item.value.length <= 100);
  if (!characters.length) return { content: '目前沒有可報名的角色，請先到網頁新增角色並將「出團」設為「是」。', components: [link(env)] };
  const lastPage = Math.ceil(characters.length / 25) - 1;
  const page = Math.max(0, Math.min(lastPage, requestedPage));
  const customId = `pick:${status}:${date}:${originId}:${page}`;
  const options = characters.slice(page * 25, page * 25 + 25).map(({ player, character, value }) => ({
    label: `${characterName(character)} · ${player.name || '未命名成員'}`.slice(0, 100), value,
    description: `${character.class || '未指定職業'} · ${character.spec || '未指定天賦'}`.slice(0, 100)
  }));
  const navigation = [];
  if (page > 0) navigation.push(button('上一頁', `page:${status}:${date}:${originId}:${page - 1}`));
  if (page < lastPage) navigation.push(button('下一頁', `page:${status}:${date}:${originId}:${page + 1}`));
  return { content: `${date} · ${STATUSES[status]}\n選擇這次要登記的角色（第 ${page + 1}／${lastPage + 1} 頁）。`,
    components: [row([{ type: 3, custom_id: customId, placeholder: '選擇你的角色', min_values: 1, max_values: 1, options }]), ...(navigation.length ? [row(navigation)] : []), link(env)] };
}
function parseComponent(interaction) {
  const id = interaction.data?.custom_id || '';
  const parts = id.split(':');
  if (parts[0] === 'refresh' && parts.length === 2 && validDate(parts[1])) return { action: 'refresh', date: parts[1] };
  const [action, status, date, source, page] = parts;
  if (!['att', 'page', 'pick'].includes(action) || !Object.hasOwn(STATUSES, status) || !validDate(date)) return null;
  const origin = action === 'att' ? interaction.message?.id : source;
  if (!/^\d{17,20}$/.test(origin || '')) return null;
  if (action === 'att' && parts.length !== 3) return null;
  if (action !== 'att' && (parts.length !== 5 || !/^\d{1,6}$/.test(page || ''))) return null;
  return { action, status, date, origin, page: Number(page || 0) };
}
async function processInteraction(interaction, route, env) {
  const signal = AbortSignal.timeout(22000);
  const result = await backend(env, null, signal);
  const state = result.state;
  if (!state || !Array.isArray(state.players) || !Array.isArray(state.raids)) throw new Error('出團表資料格式錯誤');
  if (route.action === 'show' || route.action === 'refresh') {
    await discord(replyPath(interaction), dailyMessage(state, route.date, env), signal);
    return;
  }
  if (!result.capabilities?.attendancePatch) throw new Error('報名功能需要先更新 Apps Script 的 Code.gs。目前可先使用網頁出席表。');
  if (!env.DISCORD_BRIDGE_SECRET || env.DISCORD_BRIDGE_SECRET.length < 32) throw new Error('Discord 報名串接尚未設定完成，請先使用網頁。');
  if (route.action === 'att' || route.action === 'page') {
    await discord(replyPath(interaction), characterPicker(state, route.date, route.status, route.origin, route.page, env), signal);
    return;
  }
  let ids;
  try { ids = JSON.parse(interaction.data.values?.[0] || ''); } catch { throw new Error('角色選擇已失效，請重新點報名按鈕'); }
  if (!Array.isArray(ids) || ids.length !== 2 || !ids.every(id => typeof id === 'string')) throw new Error('角色選擇無效');
  const selected = activeCharacters(state).find(({ player, character }) => player.id === ids[0] && character.id === ids[1]);
  if (!selected) throw new Error('角色已刪除或取消出團，請重新選擇');
  await backend(env, { op: 'setAttendance', playerId: ids[0], characterId: ids[1], date: route.date, status: route.status === '_' ? '' : route.status }, signal);
  let refreshed = true;
  try {
    const latest = await backend(env, null, signal);
    await discord(`/channels/${encodeURIComponent(interaction.channel_id)}/messages/${route.origin}`, dailyMessage(latest.state, route.date, env), signal, env.DISCORD_BOT_TOKEN);
  } catch { refreshed = false; }
  await discord(replyPath(interaction), { content: `已將「${text(characterName(selected.character), 100)}」在 ${route.date} 的出席設為「${STATUSES[route.status]}」。網頁會在同步後顯示。${refreshed ? '' : '\n報名已儲存，但公開摘要更新失敗，請按「更新人數」。'}`, embeds: [], components: [link(env)] }, AbortSignal.timeout(5000));
}

export default {
  async fetch(request, env, context) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/health' && request.method === 'GET') return json({ service: 'raid-roster-discord', configured: !!(env.DISCORD_PUBLIC_KEY && env.DISCORD_APPLICATION_ID && env.DISCORD_SERVER_ID && env.APPS_SCRIPT_URL && env.DISCORD_BOT_TOKEN && env.DISCORD_BRIDGE_SECRET) });
    if (pathname !== '/interactions') return json({ error: 'Not found' }, 404);
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
    const body = await request.text();
    if (new TextEncoder().encode(body).length > 65536) return new Response('Request too large', { status: 413 });
    if (!await verifySignature(request, body, env.DISCORD_PUBLIC_KEY)) return new Response('Invalid signature', { status: 401 });
    let interaction;
    try { interaction = JSON.parse(body); } catch { return new Response('Invalid JSON', { status: 400 }); }
    if (interaction.type === 1) return json({ type: 1 });
    if (!env.DISCORD_SERVER_ID || interaction.guild_id !== env.DISCORD_SERVER_ID || interaction.application_id !== env.DISCORD_APPLICATION_ID) return errorReply('這個出團表尚未連接到此伺服器。');
    if (!env.DISCORD_BOT_TOKEN || !env.APPS_SCRIPT_URL) return errorReply('Discord 串接尚未設定完成，請先使用網頁。');
    let route;
    if (interaction.type === 2 && interaction.data?.name === 'raid') {
      const date = interaction.data.options?.find(option => option.name === 'date')?.value;
      if (!validDate(date)) return errorReply('日期請使用 YYYY-MM-DD，例如 2026-12-05。');
      route = { action: 'show', date };
    } else if (interaction.type === 3) {
      route = parseComponent(interaction);
      if (!route) return errorReply('這個按鈕已失效，請重新使用 /raid。');
    } else return errorReply('不支援的操作。');
    // Sheets may take several seconds. Acknowledge first; finish via the interaction webhook.
    const work = processInteraction(interaction, route, env).catch(async error => {
      // Do not log interaction tokens, bot tokens, or backend secrets.
      try { await discord(replyPath(interaction), { content: '未能確認操作結果：'+text(error.message || '請重新讀取出席後再試',400), embeds: [], components: [link(env)] }, AbortSignal.timeout(5000)); }
      catch { console.error('Discord reply could not be updated'); }
    });
    context.waitUntil(work);
    const update = ['refresh', 'page', 'pick'].includes(route.action);
    return json(update ? { type: 6 } : { type: 5, ...(route.action === 'att' ? { data: { flags: 64 } } : {}) });
  }
};
