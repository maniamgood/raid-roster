/**
 * 魔獸出團表 — Google Apps Script 後端
 *
 * 架設步驟（團長一次做完）：
 *   1. 建立一個 Google 試算表（資料會存在這裡，可空著）
 *   2. 擴充功能 → Apps Script → 把本檔內容整段貼上
 *   3. 上方工具列執行一次 setup() 並授權
 *   4. 部署 → 新部署 → 類型選「網頁應用程式」
 *        - 執行身分：我（自己）
 *        - 誰可以存取：任何人
 *   5. 複製產生的「網頁應用程式 URL」，貼到 index.html 頂端的 HARDCODED_URL
 *   6.（選填）設團長 PIN：專案設定 → 指令碼屬性 → 新增 LEADER_PIN = 你要的密碼
 *       （不設 PIN = 所有人都有團長權限，平等編輯）
 */

const SHEET_PLAYERS = 'Players';
const SHEET_RAIDS   = 'Raids';
const SHEET_META    = 'Meta';

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet(ss, SHEET_PLAYERS, true);
  ensureSheet(ss, SHEET_RAIDS, true);
  ensureSheet(ss, SHEET_META, false);
}

function ensureSheet(ss, name, withHeader) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (withHeader) sh.appendRow(['id', 'data']);
  }
  return sh;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function leaderPin() {
  return PropertiesService.getScriptProperties().getProperty('LEADER_PIN') || '';
}

function defaultMonth() {
  const d = new Date();
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2);
}

function doGet(e) {
  const pin = (e && e.parameter && e.parameter.pin) || '';
  const isLeader = !leaderPin() || pin === leaderPin();
  return json({ ok: true, leader: isLeader, state: readState(!isLeader) });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    let body = {};
    try {
      body = JSON.parse(e.postData.contents);
    } catch (err) {
      return json({ ok: false, error: '格式錯誤' });
    }
    return json(handle(body));
  } finally {
    lock.releaseLock();
  }
}

function handle(b) {
  const op = b.op || '';
  const me = b.me || '';
  const pin = b.pin || '';
  const isLeader = !leaderPin() || pin === leaderPin();

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const playersSh = ensureSheet(ss, SHEET_PLAYERS, true);
  const raidsSh   = ensureSheet(ss, SHEET_RAIDS, true);
  const metaSh    = ensureSheet(ss, SHEET_META, false);

  if (op === 'savePlayer')   return savePlayer(playersSh, b, isLeader, me, pin);
  if (op === 'deletePlayer') return deletePlayer(playersSh, b, isLeader);
  if (op === 'saveRaid')     return saveRaid(raidsSh, b, isLeader);
  if (op === 'deleteRaid')   return deleteRaid(raidsSh, b, isLeader);
  if (op === 'setMonth')     return setMonth(metaSh, b, isLeader);
  return { ok: false, error: '未知操作: ' + op };
}

function readState(stripPin) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const playersSh = ss.getSheetByName(SHEET_PLAYERS);
  const raidsSh   = ss.getSheetByName(SHEET_RAIDS);
  const metaSh    = ss.getSheetByName(SHEET_META);

  const players = [];
  if (playersSh && playersSh.getLastRow() > 1) {
    const vals = playersSh.getRange(2, 1, playersSh.getLastRow() - 1, 2).getValues();
    vals.forEach(function (r) {
      if (r[0]) {
        const p = JSON.parse(r[1] || '{}');
        if (stripPin) delete p.pin;
        players.push(p);
      }
    });
  }

  const raids = [];
  if (raidsSh && raidsSh.getLastRow() > 1) {
    const vals = raidsSh.getRange(2, 1, raidsSh.getLastRow() - 1, 2).getValues();
    vals.forEach(function (r) {
      if (r[0]) raids.push(JSON.parse(r[1] || '{}'));
    });
  }

  const month = (metaSh && metaSh.getRange('A1').getValue()) || defaultMonth();
  return { month: String(month), players: players, raids: raids };
}

function findRow(sh, id) {
  if (sh.getLastRow() < 2) return -1;
  const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); });
  const idx = ids.indexOf(String(id));
  return idx >= 0 ? idx + 2 : -1;
}

function checkUnique(sh, saved) {
  const key = function (c) {
    return (((c.first || '') + ' ' + (c.last || '')).trim()).toLowerCase();
  };
  const seen = {};
  const others = [];
  if (sh.getLastRow() > 1) {
    const vals = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
    vals.forEach(function (r) {
      if (r[0] && String(r[0]) !== String(saved.id)) {
        try { others.push(JSON.parse(r[1] || '{}')); } catch (e) {}
      }
    });
  }
  others.forEach(function (p) {
    (p.characters || []).forEach(function (c) {
      if (key(c)) seen[key(c)] = p.name;
    });
  });
  for (var i = 0; i < (saved.characters || []).length; i++) {
    var c = saved.characters[i];
    if (key(c) && seen[key(c)]) {
      return '角色「' + (c.first || '') + ' ' + (c.last || '') + '」已被 ' + seen[key(c)] + ' 使用';
    }
  }
  return null;
}

function savePlayer(sh, b, isLeader, me, pin) {
  const data = b.data || {};
  const id = String(data.id || b.id || '');
  if (!id) return { ok: false, error: '缺少玩家 id' };
  const row = findRow(sh, id);
  const existing = row > 0 ? JSON.parse(sh.getRange(row, 2).getValue() || '{}') : null;

  if (!isLeader) {
    if (me !== id) return { ok: false, error: '只能修改自己的區塊' };
    if (existing) {
      if (existing.role === 'viewer') return { ok: false, error: '你只有檢視權限' };
      if (existing.pin && pin !== existing.pin) return { ok: false, error: 'PIN 錯誤' };
    }
  }

  var saved;
  if (isLeader) {
    saved = Object.assign({}, existing || {}, data);
    saved.id = id;
  } else {
    saved = {
      id: id,
      name: (data.name != null) ? data.name : (existing ? existing.name : ''),
      role: existing ? existing.role : 'member',
      pin: existing ? (existing.pin || '') : '',
      updatedAt: data.updatedAt || Date.now(),
      characters: data.characters || []
    };
  }

  const err = checkUnique(sh, saved);
  if (err) return { ok: false, error: err };

  if (row > 0) {
    sh.getRange(row, 2).setValue(JSON.stringify(saved));
  } else {
    sh.appendRow([id, JSON.stringify(saved)]);
  }
  return { ok: true };
}

function deletePlayer(sh, b, isLeader) {
  if (!isLeader) return { ok: false, error: '只有團長可以刪除區塊' };
  const row = findRow(sh, String(b.id || ''));
  if (row > 0) sh.deleteRow(row);
  return { ok: true };
}

function saveRaid(sh, b, isLeader) {
  if (!isLeader) return { ok: false, error: '只有團長可以排團' };
  const data = b.data || {};
  const id = String(data.id || '');
  if (!id) return { ok: false, error: '缺少團 id' };
  const row = findRow(sh, id);
  if (row > 0) {
    sh.getRange(row, 2).setValue(JSON.stringify(data));
  } else {
    sh.appendRow([id, JSON.stringify(data)]);
  }
  return { ok: true };
}

function deleteRaid(sh, b, isLeader) {
  if (!isLeader) return { ok: false, error: '只有團長可以刪團' };
  const row = findRow(sh, String(b.id || ''));
  if (row > 0) sh.deleteRow(row);
  return { ok: true };
}

function setMonth(metaSh, b, isLeader) {
  if (!isLeader) return { ok: false, error: '只有團長可以切換月份' };
  metaSh.getRange('A1').setValue(String(b.month || defaultMonth()));
  return { ok: true };
}
