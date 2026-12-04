import assert from 'node:assert/strict';
import test from 'node:test';
import worker, { dailyMessage, characterPicker, validDate } from '../discord/worker.mjs';

const keyPair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keyPair.publicKey)).toString('hex');
const env = {
  DISCORD_PUBLIC_KEY: publicKey, DISCORD_APPLICATION_ID: '100000000000000001', DISCORD_SERVER_ID: '100000000000000002',
  DISCORD_BOT_TOKEN: 'test-token', DISCORD_BRIDGE_SECRET: 'test-secret-with-at-least-32-characters',
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/test/exec', ROSTER_URL: 'https://example.com/roster/'
};
const interaction = (type, data, extra = {}) => ({ type, data, application_id: env.DISCORD_APPLICATION_ID, guild_id: env.DISCORD_SERVER_ID,
  channel_id: '100000000000000003', token: 'test-interaction', message: { id: '100000000000000004' }, ...extra });
async function signedRequest(value, timestamp = String(Math.floor(Date.now() / 1000))) {
  const body = typeof value === 'string' ? value : JSON.stringify(value);
  const signature = await crypto.subtle.sign('Ed25519', keyPair.privateKey, new TextEncoder().encode(timestamp + body));
  return new Request('https://bridge.example/interactions', { method: 'POST', body,
    headers: { 'X-Signature-Ed25519': Buffer.from(signature).toString('hex'), 'X-Signature-Timestamp': timestamp } });
}
async function send(value, settings = env) {
  const jobs = [];
  const response = await worker.fetch(await signedRequest(value), settings, { waitUntil: job => jobs.push(job) });
  const result = await response.json();
  await Promise.all(jobs);
  return result;
}
function mockBackend(t, count = 30, capabilities = true) {
  const calls = [];
  const state = { month: '2026-12', players: [{ id: 'p1', name: '阿米巴', characters: Array.from({ length: count }, (_, i) => ({
    id: `c${i}`, last: '測試', first: String(i), class: '法師', spec: '冰霜', raid: true, attendance: { '2026-12-05': 'o' }
  })) }], raids: [{ id: 'r1', date: '2026-12-05', dungeon: '測試副本', size: 10 }] };
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = String(input);
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url, options, body });
    if (url.startsWith('https://script.google.com/')) {
      if (body) {
        assert.equal(body.op, 'setAttendance');
        assert.equal(body.bridgeSecret, env.DISCORD_BRIDGE_SECRET);
        const ch = state.players.find(p => p.id === body.playerId).characters.find(c => c.id === body.characterId);
        if (body.status) ch.attendance[body.date] = body.status; else delete ch.attendance[body.date];
        return Response.json({ ok: true });
      }
      return Response.json({ ok: true, state, capabilities: { attendancePatch: capabilities } });
    }
    if (url.startsWith('https://discord.com/api/v10/')) return Response.json({ id: 'test-response' });
    throw new Error('Unexpected external request');
  });
  return { state, calls, replies: () => calls.filter(call => call.url.startsWith('https://discord.com/')) };
}
test('signed Discord PING succeeds; missing, altered and expired signatures fail', async () => {
  const jobs = { waitUntil() { throw new Error('PING must not start a job'); } };
  assert.deepEqual(await (await worker.fetch(await signedRequest({ type: 1 }), env, jobs)).json(), { type: 1 });
  const missing = new Request('https://bridge.example/interactions', { method: 'POST', body: '{"type":1}' });
  assert.equal((await worker.fetch(missing, env, jobs)).status, 401);
  const original = await signedRequest({ type: 1 });
  const altered = new Request(original.url, { method: 'POST', headers: original.headers, body: '{"type":2}' });
  assert.equal((await worker.fetch(altered, env, jobs)).status, 401);
  const expired = await signedRequest({ type: 1 }, String(Math.floor(Date.now() / 1000) - 400));
  assert.equal((await worker.fetch(expired, env, jobs)).status, 401);
});
test('rejects a different server before making any external call', async t => {
  const { calls } = mockBackend(t);
  const result = await send(interaction(2, { name: 'raid', options: [{ name: 'date', value: '2026-12-05' }] }, { guild_id: 'other' }));
  assert.equal(result.type, 4); assert.equal(result.data.flags, 64); assert.equal(calls.length, 0);
});
test('/raid posts a public summary and counts a member with 30 alts only once', async t => {
  const mock = mockBackend(t);
  const result = await send(interaction(2, { name: 'raid', options: [{ name: 'date', value: '2026-12-05' }] }));
  assert.equal(result.type, 5); assert(!result.data?.flags);
  const message = mock.replies()[0].body;
  assert.equal(message.embeds[0].fields[0].value, '1 人');
  assert.equal(message.embeds[0].fields[1].value, '30 隻');
  assert.deepEqual(message.allowed_mentions, { parse: [] });
  assert.equal(mock.calls.filter(call => call.body?.op).length, 0, 'viewing must not create or modify records');
});
test('button reporting is private, and role selection paginates beyond 25 characters', async t => {
  const mock = mockBackend(t);
  const first = await send(interaction(3, { custom_id: 'att:o:2026-12-05' }));
  assert.deepEqual(first, { type: 5, data: { flags: 64 } });
  assert.equal(mock.replies()[0].body.components[0].components[0].options.length, 25);
  const second = await send(interaction(3, { custom_id: 'page:o:2026-12-05:100000000000000004:1' }));
  assert.equal(second.type, 6);
  assert.equal(mock.replies().at(-1).body.components[0].components[0].options.length, 5);
});
test('selecting a character applies one attendance update and refreshes the public message', async t => {
  const mock = mockBackend(t, 2);
  const result = await send(interaction(3, { custom_id: 'pick:x:2026-12-05:100000000000000004:0', values: ['["p1","c0"]'] }));
  assert.equal(result.type, 6);
  assert.equal(mock.state.players[0].characters[0].attendance['2026-12-05'], 'x');
  assert.equal(mock.state.players[0].characters[1].attendance['2026-12-05'], 'o');
  assert.equal(mock.calls.filter(call => call.body?.op === 'setAttendance').length, 1);
  assert(mock.replies().some(call => call.url.includes('/channels/100000000000000003/messages/100000000000000004')));
  assert(mock.replies().at(-1).body.content.includes('已將'));
  for (const reply of mock.replies()) assert.deepEqual(reply.body.allowed_mentions, { parse: [] });
});
test('legacy backend is read-only for the bridge until the Apps Script upgrade', async t => {
  const mock = mockBackend(t, 2, false);
  await send(interaction(3, { custom_id: 'att:o:2026-12-05' }));
  assert.equal(mock.calls.filter(call => call.body?.op).length, 0);
  assert(mock.replies().at(-1).body.content.includes('Code.gs'));
});
test('acknowledges interactions before a slow Sheets read finishes', async t => {
  let release;
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { release = resolve; }));
  const jobs = [];
  const response = await worker.fetch(await signedRequest(interaction(2, { name: 'raid', options: [{ name: 'date', value: '2026-12-05' }] })), env, { waitUntil: job => jobs.push(job) });
  assert.equal((await response.json()).type, 5);
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  release(Response.json({ ok: true, state: { players: [], raids: [] } }));
  await Promise.all(jobs);
});
test('calendar dates and Discord payload size limits are enforced', () => {
  assert(validDate('2028-02-29')); assert(!validDate('2026-02-29')); assert(!validDate('NaN-NaN'));
  const state = { players: Array.from({ length: 50 }, (_, i) => ({ id: `p${i}`, name: '*'.repeat(100), characters: [{ id: `c${i}`, first: '*'.repeat(100), last: '_'.repeat(100), raid: true, attendance: { '2026-12-05': 'o' } }] })),
    raids: Array.from({ length: 20 }, () => ({ date: '2026-12-05', dungeon: '*'.repeat(200), note: '*'.repeat(1000), size: 40 })) };
  const message = dailyMessage(state, '2026-12-05', env);
  assert(message.embeds[0].description.length <= 4096);
  for (const field of message.embeds[0].fields) assert(field.value.length <= 1024);
  const picker = characterPicker(state, '2026-12-05', 'o', '100000000000000004', 0, env);
  for (const component of picker.components.flatMap(row => row.components)) {
    if (component.custom_id) assert(component.custom_id.length <= 100);
    for (const option of component.options || []) { assert(option.label.length <= 100); assert(option.value.length <= 100); }
  }
});
