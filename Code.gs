/**
 * 魔獸永恆服出團表 — Google Apps Script 後端 v2
 * 所有人共用編輯，不分身分、不設玩家 PIN。
 * 更新本檔後：Apps Script → 部署 → 管理部署 → 編輯 → 新版本。
 * 網址沿用原本部署；既有 Players／Raids／Meta 資料保留。
 * Discord 選用：在指令碼屬性設定 DISCORD_BRIDGE_SECRET，值與 Worker 相同。
 */
const SHEET_PLAYERS = 'Players';
const SHEET_RAIDS = 'Raids';
const SHEET_META = 'Meta';
const ALLOWED_CLASSES = ['戰士','聖騎士','獵人','盜賊','牧師','薩滿','法師','術士','德魯伊'];
const ALLOWED_SPECS = {
  '戰士':['武器','狂怒','防護'], '聖騎士':['神聖','防護','懲戒'],
  '獵人':['野獸控制','射擊','生存'], '盜賊':['刺殺','戰鬥','敏銳'],
  '牧師':['戒律','神聖','暗影'], '薩滿':['元素','增強','恢復'],
  '法師':['祕法','火焰','冰霜'], '術士':['痛苦','惡魔學識','毀滅'],
  '德魯伊':['平衡','野性戰鬥(貓)','野性戰鬥(熊)','恢復']
};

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
    if (withHeader) sh.appendRow(['id','data']);
  }
  return sh;
}
function json(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
function defaultMonth() {
  return Utilities.formatDate(new Date(), SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM');
}
function validMonth(value) { return typeof value === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value); }
function validDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])-\d{2}$/.test(value)) return false;
  const parts = value.split('-').map(Number);
  return parts[2] >= 1 && parts[2] <= new Date(Date.UTC(parts[0],parts[1],0)).getUTCDate();
}
function doGet() {
  try { return json({ok:true,apiVersion:2,capabilities:{revisions:true,attendancePatch:true},state:readState()}); }
  catch (error) { return json({ok:false,error:'讀取資料失敗，請檢查試算表資料格式'}); }
}
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse(e.postData.contents);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ok:false,error:'格式錯誤'});
    lock.waitLock(10000);
    const result = handle(body);
    SpreadsheetApp.flush();
    return json(result);
  } catch (error) { return json({ok:false,error:'操作失敗，請稍後重試'}); }
  finally { if (lock.hasLock()) lock.releaseLock(); }
}
function handle(b) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const players = ensureSheet(ss,SHEET_PLAYERS,true);
  const raids = ensureSheet(ss,SHEET_RAIDS,true);
  const meta = ensureSheet(ss,SHEET_META,false);
  if (b.op === 'savePlayer') return savePlayer(players,b);
  if (b.op === 'deletePlayer') return deletePlayer(players,b);
  if (b.op === 'saveRaid') return saveRaid(raids,b);
  if (b.op === 'deleteRaid') return deleteRaid(raids,b);
  if (b.op === 'setMonth') return setMonth(meta,b);
  if (b.op === 'setAttendance') return setAttendance(players,b);
  return {ok:false,error:'未知操作'};
}
function readRows(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2,1,sh.getLastRow()-1,2).getValues().filter(function(r) { return r[0]; }).map(function(r) {
    const value = JSON.parse(r[1] || '{}');
    if (!value.id) value.id = String(r[0]);
    // 舊版身分與玩家 PIN 不再使用，也不公開回傳。
    delete value.pin; delete value.role;
    return value;
  });
}
function readState() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const meta = ss.getSheetByName(SHEET_META);
  const value = meta ? meta.getRange('A1').getValue() : '';
  const month = Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())
    ? Utilities.formatDate(value,ss.getSpreadsheetTimeZone(),'yyyy-MM') : String(value || '');
  return {month:validMonth(month)?month:defaultMonth(),players:readRows(ss.getSheetByName(SHEET_PLAYERS)),raids:readRows(ss.getSheetByName(SHEET_RAIDS))};
}
function findRow(sh,id) {
  if (sh.getLastRow() < 2) return -1;
  const ids = sh.getRange(2,1,sh.getLastRow()-1,1).getValues().map(function(r) { return String(r[0]); });
  const index = ids.indexOf(String(id));
  return index < 0 ? -1 : index+2;
}
function existingAt(sh,row) { return row > 0 ? JSON.parse(sh.getRange(row,2).getValue() || '{}') : null; }
function revisionConflict(existing,b) {
  if (!existing) return null;
  const revision = Number(existing.revision)||0;
  if (b.baseRevision == null || Number(b.baseRevision) !== revision) {
    const current = Object.assign({},existing); delete current.pin; delete current.role;
    return {ok:false,code:'CONFLICT',error:'其他人已更新此成員，請載入最新版本後再修改',current:current};
  }
  return null;
}
function characterKey(c) {
  return [c.last||'',c.first||''].map(function(value) { return value.trim().normalize('NFC').toLowerCase(); }).join('\u0000');
}
function checkUnique(sh,saved) {
  const seen = Object.create(null);
  const others = readRows(sh).filter(function(p) { return String(p.id) !== String(saved.id); });
  others.forEach(function(p) { (p.characters||[]).forEach(function(c) { if ((c.last||'').trim() || (c.first||'').trim()) seen[characterKey(c)] = p.name||'其他成員'; }); });
  for (const c of saved.characters||[]) {
    if (!(c.last||'').trim() && !(c.first||'').trim()) continue;
    const key = characterKey(c);
    if (seen[key]) return '角色「'+[c.last,c.first].filter(Boolean).join(' ')+'」已被 '+seen[key]+' 使用';
    seen[key] = saved.name||'同一成員';
  }
  return null;
}
function validatePlayer(data) {
  if (!data || typeof data !== 'object' || typeof data.id !== 'string' || !data.id || data.id.length>100) return '缺少有效玩家 id';
  if (typeof data.name !== 'string' || data.name.length>100 || !Array.isArray(data.characters) || data.characters.length>100) return '成員資料格式錯誤';
  const ids = Object.create(null);
  for (const c of data.characters) {
    if (!c || typeof c.id !== 'string' || !c.id || c.id.length>100 || ids[c.id]) return '角色 id 格式錯誤或重複';
    ids[c.id] = true;
    if (typeof c.first !== 'string' || typeof c.last !== 'string' || c.first.length>100 || c.last.length>100) return '角色姓名格式錯誤';
    if (ALLOWED_CLASSES.indexOf(c.class)<0 || !ALLOWED_SPECS[c.class] || ALLOWED_SPECS[c.class].indexOf(c.spec)<0 || typeof c.raid !== 'boolean') return '請選擇有效職業、天賦與出團狀態';
    if (c.ilvl != null && c.ilvl !== '' && (!Number.isInteger(c.ilvl) || c.ilvl<0 || c.ilvl>9999)) return '裝等必須是 0 到 9999 的整數';
    if (c.attendance != null && (typeof c.attendance !== 'object' || Array.isArray(c.attendance))) return '出席格式錯誤';
    for (const date of Object.keys(c.attendance||{})) {
      if (!validDate(date) || ['o','t','x'].indexOf(c.attendance[date])<0) return '出席日期或狀態錯誤';
    }
  }
  return null;
}
function savePlayer(sh,b) {
  const data = b.data;
  const error = validatePlayer(data);
  if (error) return {ok:false,error:error};
  const id = data.id, row = findRow(sh,id), existing = existingAt(sh,row);
  // 相同內容的重送不增加版本，避免網路中斷後重試造成誤判。
  if (existing && existing.name === data.name && JSON.stringify(existing.characters||[]) === JSON.stringify(data.characters)) {
    return {ok:true,revision:Number(existing.revision)||0,updatedAt:existing.updatedAt};
  }
  if (!existing && !b.create) return {ok:false,code:'DELETED',error:'此成員已被刪除，請載入最新版本'};
  const conflict = revisionConflict(existing,b);
  if (conflict) return conflict;
  const saved = {id:id,name:data.name,characters:data.characters,revision:(Number(existing&&existing.revision)||0)+1,updatedAt:Date.now()};
  const uniqueError = checkUnique(sh,saved);
  if (uniqueError) return {ok:false,error:uniqueError};
  if (row>0) sh.getRange(row,2).setValue(JSON.stringify(saved));
  else sh.appendRow([id,JSON.stringify(saved)]);
  return {ok:true,revision:saved.revision,updatedAt:saved.updatedAt};
}
function deletePlayer(sh,b) {
  const row = findRow(sh,String(b.id||''));
  if (row<0) return {ok:true};
  const conflict = revisionConflict(existingAt(sh,row),b);
  if (conflict) return conflict;
  sh.deleteRow(row);
  return {ok:true};
}
function saveRaid(sh,b) {
  const data = b.data||{};
  if (typeof data.id !== 'string' || !data.id || data.id.length>100 || !validDate(data.date) || typeof data.dungeon !== 'string' || !data.dungeon.trim() || data.dungeon.length>200 || !Number.isInteger(data.size) || data.size<1 || data.size>40 || (data.note != null && (typeof data.note !== 'string' || data.note.length>1000))) return {ok:false,error:'副本、日期或人數格式錯誤'};
  const row = findRow(sh,data.id);
  const saved = {id:data.id,date:data.date,dungeon:data.dungeon.trim(),size:data.size,note:data.note||''};
  if (row>0) sh.getRange(row,2).setValue(JSON.stringify(saved));
  else sh.appendRow([saved.id,JSON.stringify(saved)]);
  return {ok:true};
}
function deleteRaid(sh,b) {
  const row = findRow(sh,String(b.id||''));
  if (row>0) sh.deleteRow(row);
  return {ok:true};
}
function setMonth(meta,b) {
  if (!validMonth(b.month)) return {ok:false,error:'月份格式錯誤'};
  meta.getRange('A1').setNumberFormat('@').setValue(b.month);
  return {ok:true};
}
function setAttendance(sh,b) {
  const secret = PropertiesService.getScriptProperties().getProperty('DISCORD_BRIDGE_SECRET');
  if (!secret || typeof b.bridgeSecret !== 'string' || b.bridgeSecret !== secret) return {ok:false,error:'Discord 串接尚未設定或驗證失敗'};
  if (!validDate(b.date) || ['o','t','x',''].indexOf(b.status)<0) return {ok:false,error:'出席日期或狀態錯誤'};
  const row = findRow(sh,String(b.playerId||''));
  if (row<0) return {ok:false,error:'找不到成員，請重新選擇'};
  const player = existingAt(sh,row);
  const character = (player.characters||[]).find(function(c) { return c.id === b.characterId; });
  if (!character || !character.raid) return {ok:false,error:'角色不存在或未設為出團'};
  character.attendance = character.attendance||{};
  if (b.status) character.attendance[b.date] = b.status;
  else delete character.attendance[b.date];
  player.revision = (Number(player.revision)||0)+1;
  player.updatedAt = Date.now();
  delete player.pin; delete player.role;
  sh.getRange(row,2).setValue(JSON.stringify(player));
  return {ok:true,revision:player.revision};
}
