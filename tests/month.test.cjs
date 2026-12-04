const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const script = html.split('<script>')[1].split('</script>')[0].split('/* ---------- 啟動 ---------- */')[0];

function app(month) {
  const requests = [];
  const state = { month, players: [], raids: [] };
  const context = vm.createContext({
    window: { addEventListener() {} },
    AbortController,
    document: {
      addEventListener() {},
      querySelectorAll: () => [],
      activeElement: { matches: () => false },
      getElementById: () => ({ classList: { contains: () => false } })
    },
    async fetch(url, options) {
      if (options.method === 'POST') {
        const request = JSON.parse(options.body);
        requests.push(request);
        if (request.op === 'setMonth') {
          const [year, month] = request.month.split('-').map(Number);
          state.month = new Date(year, month - 1, 1).toString();
        }
      }
      return { ok: true, json: async () => ({ ok: true, state }) };
    },
    setTimeout, clearTimeout
  });
  vm.runInContext(script, context);
  const run = code => vm.runInContext(code, context);
  run('render = () => {}; setStatus = () => {}; toast = () => {};');
  return { run, requests, state };
}

test('accepts month strings and Sheets date strings without timezone shifts', () => {
  const { run } = app();
  for (const [input, expected] of [
    ['2026-12', '2026-12'],
    ['2026-2', '2026-02'],
    ['2026-12-01T00:00:00.000Z', '2026-12'],
    ['Tue Dec 01 2026 00:00:00 GMT+0800 (中國標準時間)', '2026-12'],
    ['Sun Feb 01 2026 00:00:00 GMT-0800 (Pacific Standard Time)', '2026-02']
  ]) {
    assert.equal(run(`normalizeMonth(${JSON.stringify(input)})`), expected);
  }
});

test('rejects invalid months before they can be sent to the backend', async () => {
  const { run, requests } = app();
  for (const value of ['NaN-NaN', 'Invalid Date', '2026-00', '2026-13', '', null]) {
    assert.equal(run(`normalizeMonth(${JSON.stringify(value)})`), '');
    await run(`setMonthNow(${JSON.stringify(value)})`);
  }
  assert.equal(requests.length, 0);
});

test('loads a Sheets date and switches across the year using canonical months', async () => {
  const { run, requests } = app('Tue Dec 01 2026 00:00:00 GMT+0800 (China Standard Time)');
  await run('load()');
  assert.equal(run('S.month'), '2026-12');
  await run('stepMonth(1)');
  await run('load()');
  assert.equal(requests[0].month, '2027-01');
  assert.equal(run('monthLabel(S.month)'), '2027 年 01 月');
  await run('stepMonth(-1)');
  assert.equal(requests[1].month, '2026-12');
});

test('recovers a corrupted saved month and keeps month navigation working', async () => {
  const { run, requests } = app('NaN-NaN');
  await run('load()');
  assert.equal(run('S.month'), run('currentMonth()'));
  await run('stepMonth(1)');
  assert.match(requests[0].month, /^\d{4}-(0[1-9]|1[0-2])$/);
  assert(!run('monthLabel(S.month)').includes('NaN'));
});

test('retains the last valid month when a later sync returns a corrupted value', async () => {
  const { run, state } = app('2028-02');
  await run('load()');
  state.month = 'NaN-NaN';
  await run('load()');
  assert.equal(run('S.month'), '2028-02');
  assert.equal(run('daysInMonth(S.month)'), 29);
  assert.equal(run('dateKey(S.month, 29)'), '2028-02-29');
});
