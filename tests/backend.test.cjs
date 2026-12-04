const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const source = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const character = (id, first = '艾琳') => ({ id, last: '霜月', first, class: '法師', spec: '冰霜', ilvl: 60, raid: true, attendance: { '2026-12-05': 't' } });
class Sheet {
  constructor(rows = []) { this.rows = rows; this.formats = {}; }
  getLastRow() { return this.rows.length; }
  appendRow(row) { this.rows.push(row); }
  deleteRow(row) { this.rows.splice(row - 1, 1); }
  getRange(row, col, rows = 1, cols = 1) {
    if (row === 'A1') { row = 1; col = 1; }
    const sheet = this;
    return {
      getValue: () => sheet.rows[row - 1]?.[col - 1] ?? '',
      getValues: () => Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => sheet.rows[row - 1 + y]?.[col - 1 + x] ?? '')),
      setValue(value) { sheet.rows[row - 1] ||= []; sheet.rows[row - 1][col - 1] = value; return this; },
      setNumberFormat(format) { sheet.formats[`${row}:${col}`] = format; return this; }
    };
  }
}
function backend() {
  const events = [];
  let locked = false;
  const sheets = { Players: new Sheet([['id', 'data']]), Raids: new Sheet([['id', 'data']]), Meta: new Sheet([['2026-12']]) };
  const ss = { getSheetByName: name => sheets[name], insertSheet: name => (sheets[name] = new Sheet()), getSpreadsheetTimeZone: () => 'Asia/Taipei' };
  const context = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush: () => events.push('flush') },
    LockService: { getScriptLock: () => ({ waitLock() { locked = true; events.push('lock'); }, hasLock: () => locked, releaseLock() { locked = false; events.push('release'); } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: body => ({ setMimeType: () => JSON.parse(body) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'test-secret-with-at-least-32-characters' }) },
    Utilities: { formatDate: date => date.toISOString().slice(0, 7) }
  });
  vm.runInContext(source, context);
  return { sheets, events, post: body => context.doPost({ postData: { contents: JSON.stringify(body) } }), call: body => context.handle(body), player: id => JSON.parse(sheets.Players.rows.find(row => row[0] === id)[1]) };
}
test('pending spreadsheet writes are flushed before the script lock is released', () => {
  const { post, events } = backend();
  assert(post({ op: 'setMonth', month: '2027-01' }).ok);
  assert.deepEqual(events, ['lock', 'flush', 'release']);
});
test('month writes reject NaN and force Sheets plain-text formatting', () => {
  const { sheets, call } = backend();
  assert(!call({ op: 'setMonth', month: 'NaN-NaN' }).ok);
  assert.equal(sheets.Meta.rows[0][0], '2026-12');
  assert(call({ op: 'setMonth', month: '2027-01' }).ok);
  assert.equal(sheets.Meta.formats['1:1'], '@');
  assert.equal(sheets.Meta.rows[0][0], '2027-01');
});
test('duplicate names within the same member are rejected', () => {
  const { call } = backend();
  const result = call({ op: 'savePlayer', create: true, data: { id: 'p1', name: '成員', characters: [character('c1'), character('c2')] } });
  assert(!result.ok);
  assert(result.error.includes('已被'));
});
test('stale saves cannot overwrite a newer member or revive a deleted member', () => {
  const { call, player } = backend();
  const data = { id: 'p1', name: '成員', characters: [character('c1')] };
  assert(call({ op: 'savePlayer', create: true, data }).ok);
  assert.equal(player('p1').revision, 1);
  const changed = { ...data, name: '新名字' };
  assert(!call({ op: 'savePlayer', baseRevision: 0, data: changed }).ok);
  assert.equal(player('p1').name, '成員');
  assert(call({ op: 'savePlayer', baseRevision: 1, data: changed }).ok);
  assert.equal(player('p1').revision, 2);
  assert(call({ op: 'savePlayer', baseRevision: 1, data: changed }).ok, 'identical retry is idempotent');
  assert.equal(player('p1').revision, 2);
  assert(call({ op: 'deletePlayer', id: 'p1', baseRevision: 2 }).ok);
  assert.equal(call({ op: 'savePlayer', baseRevision: 2, data }).code, 'DELETED');
});
test('Discord updates only one attendance cell and requires the bridge secret', () => {
  const { call, player } = backend();
  call({ op: 'savePlayer', create: true, data: { id: 'p1', name: '成員', characters: [character('c1'), character('c2', '梅林')] } });
  const request = { op: 'setAttendance', playerId: 'p1', characterId: 'c1', date: '2026-12-06', status: 'o' };
  assert(!call(request).ok);
  assert(!player('p1').characters[0].attendance['2026-12-06']);
  assert(call({ ...request, bridgeSecret: 'test-secret-with-at-least-32-characters' }).ok);
  assert.equal(player('p1').characters[0].attendance['2026-12-06'], 'o');
  assert.equal(player('p1').characters[0].attendance['2026-12-05'], 't');
  assert.equal(player('p1').characters[1].attendance['2026-12-05'], 't');
  assert(!player('p1').characters[1].attendance['2026-12-06']);
});
test('invalid raid sizes and impossible calendar dates are rejected', () => {
  const { call } = backend();
  const data = { id: 'r1', dungeon: '副本', date: '2026-02-30', size: 10 };
  assert(!call({ op: 'saveRaid', data }).ok);
  assert(!call({ op: 'saveRaid', data: { ...data, date: '2026-12-05', size: 0 } }).ok);
  assert(call({ op: 'saveRaid', data: { ...data, date: '2026-12-05', size: 10 } }).ok);
});
