const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const project = path.resolve(__dirname,'..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'raid-browser-'));
const assert = require('node:assert/strict');
const puppeteer = require(process.env.PUPPETEER_MODULE || 'puppeteer-core');
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
const clone = value => JSON.parse(JSON.stringify(value));
const character = (id,first,cls,spec) => ({id,last:'測試',first,class:cls,spec,ilvl:60,raid:true,attendance:{'2026-12-05':'o'}});
let state = {month:'Tue Dec 01 2026 00:00:00 GMT+0800 (中國標準時間)',players:[
 {id:'p1',name:'測試阿米巴',revision:0,updatedAt:Date.now(),characters:[character('c1','盾衛','戰士','防護'),character('c2','聖光','牧師','神聖')]},
 {id:'p2',name:'測試阿光',revision:0,updatedAt:Date.now(),characters:[character('c3','冰心','法師','冰霜')]},
 {id:'p3',name:'測試新人',revision:0,updatedAt:Date.now(),characters:[character('c4','新兵','','')]}
],raids:[{id:'r1',date:'2026-12-05',dungeon:'測試副本',size:4,note:'測試資料，不會寫入線上'}]};
const calls=[],active={};let maxConcurrent=0,postDelay=0,nextGetDelay=0,failPlayer=false,failRaid=false,failMonth=false,revisions=false;
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.end(fs.readFileSync(path.join(project,'index.html')))});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await puppeteer.launch({executablePath:process.env.RAID_BROWSER || '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',headless:true,args:['--no-first-run'],userDataDir:profile});
 try {
 const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(String(error)));
 page.on('dialog',dialog=>dialog.accept());
 await page.setRequestInterception(true);
 page.on('request',async request=>{
  if(!request.url().startsWith('https://script.google.com/')) { if(request.url().startsWith('http://127.0.0.1:')||request.url().startsWith('data:')) return request.continue();return request.abort(); }
  let result;
  if(request.method()==='GET') {const snapshot=clone(state);const delay=nextGetDelay;nextGetDelay=0;calls.push({op:'get'});if(delay) await pause(delay);result={ok:true,capabilities:{revisions},state:snapshot};}
  else {
   const body=JSON.parse(request.postData());calls.push(clone(body));
   if(body.op==='savePlayer') {
    active[body.id]=(active[body.id]||0)+1;maxConcurrent=Math.max(maxConcurrent,active[body.id]);
    if(postDelay) await pause(postDelay);
    const existing=state.players.find(p=>p.id===body.id);
    if(failPlayer) {failPlayer=false;result={ok:false,error:'測試儲存失敗'};}
    else if(revisions&&existing&&(body.baseRevision!==existing.revision)) result={ok:false,code:'CONFLICT',error:'其他人已更新',current:clone(existing)};
    else {const saved=clone(body.data);saved.revision=(existing?.revision||0)+1;state.players=state.players.filter(p=>p.id!==saved.id);state.players.push(saved);result={ok:true,revision:saved.revision};}
    active[body.id]--;
   } else if(body.op==='saveRaid') {if(failRaid) {failRaid=false;result={ok:false,error:'測試排團失敗'}}else {state.raids=state.raids.filter(r=>r.id!==body.data.id);state.raids.push(clone(body.data));result={ok:true};}}
   else if(body.op==='deleteRaid') {state.raids=state.raids.filter(r=>r.id!==body.id);result={ok:true};}
   else if(body.op==='deletePlayer') {state.players=state.players.filter(p=>p.id!==body.id);result={ok:true};}
   else if(body.op==='setMonth') {if(failMonth){failMonth=false;result={ok:false,error:'測試月份失敗'};}else{const [y,m]=body.month.split('-').map(Number);state.month=new Date(y,m-1,1).toString();result={ok:true};}}
  }
  await request.respond({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(result)});
 });
 await page.setViewport({width:1440,height:1000});await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.waitForFunction(()=>ready&&S.players.length===3);
 assert.equal(await page.$eval('#currentMonth',node=>node.textContent),'2026 年 12 月');
 await page.click('[data-month-step="1"]');await page.waitForFunction(()=>S.month==='2027-01'&&!pending);
 await page.evaluate(()=>load());await page.waitForFunction(()=>!loading);assert.equal(await page.$eval('#currentMonth',n=>n.textContent),'2027 年 01 月');
 await page.click('[data-month-step="-1"]');await page.waitForFunction(()=>S.month==='2026-12'&&!pending);
 failMonth=true;await page.click('[data-month-step="1"]');await page.waitForFunction(()=>!monthChanging&&document.getElementById('statusText').textContent==='切換失敗');assert.equal(await page.evaluate(()=>S.month),'2026-12');

 assert.equal(await page.$$eval('[data-field="class"] option',nodes=>nodes.some(n=>n.value==='死亡騎士')),false);
 assert.equal(await page.$$eval('.char-row:first-child .field label',nodes=>nodes.slice(0,2).map(n=>n.textContent).join('、')),'姓、名');
 for(const width of [1440,768,390,320]) {
  await page.setViewport({width,height:1000});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),`roster overflow at ${width}`);
 }
 fs.mkdirSync(path.join(project,'.audit-artifacts'),{recursive:true});
 await page.screenshot({path:path.join(project,'.audit-artifacts/mobile.png'),fullPage:true});
 await page.setViewport({width:1440,height:1000});await page.screenshot({path:path.join(project,'.audit-artifacts/desktop.png'),fullPage:true});
 await page.click('#themeBtn');assert.equal(await page.$eval('html',el=>el.dataset.theme),'light');assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.screenshot({path:path.join(project,'.audit-artifacts/light.png'),fullPage:true});await page.click('#themeBtn');

 await page.click('[data-tab="attendance"]');
 assert.deepEqual(await page.evaluate(()=>({people:countAvail('2026-12-05').people,chars:countAvail('2026-12-05').o})),{people:3,chars:4});
 assert(!await page.$eval('.day-button[data-date="2026-12-05"]',node=>node.parentElement.classList.contains('meet')));
 for(const width of [390,320]) {await page.setViewport({width,height:1000});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),`attendance overflow at ${width}`)}
 await page.setViewport({width:1440,height:1000});await page.screenshot({path:path.join(project,'.audit-artifacts/attendance.png'),fullPage:true});
 await page.click('.day-button[data-date="2026-12-05"]');assert((await page.$eval('#modalBody',el=>el.textContent)).includes('未指定定位'));assert((await page.evaluate(()=>daySummary('2026-12-05'))).includes('3 位成員／4 隻角色'));
 await page.$eval('#raidSize',el=>el.value='0');await page.click('#raidAdd');assert.equal(state.raids.length,1);
 failRaid=true;await page.select('#raidDungeon','海加爾山之巔(20人)');await page.$eval('#raidNote',el=>el.value='22:00 第二團');await page.click('#raidAdd');await page.waitForFunction(()=>dirtyRaids.size===1&&pending===0);
 assert.equal(await page.$$eval('.day-button[data-date="2026-12-05"] [data-raid-chip]',nodes=>nodes.length),2,'new raid must appear at the date before it is saved');
 assert((await page.$eval('.day-button[data-date="2026-12-05"]',el=>el.textContent)).includes('22:00 第二團'));
 await page.keyboard.press('Escape');await page.click('#saveBtn');await page.waitForFunction(()=>!dirtyRaids.size&&pending===0);assert.equal(state.raids.length,2);
 await page.click('.day-button[data-date="2026-12-05"]');await page.select('#raidDungeon','奧妮克希亞巢穴(40人)');await page.$eval('#raidNote',el=>el.value='23:00 第三團');await page.click('#raidAdd');await page.waitForFunction(()=>!pending&&!dirtyRaids.size);
 assert.equal(state.raids.length,3);assert.equal(new Set(state.raids.map(r=>r.id)).size,3);
 assert.equal(await page.$$eval('.day-button[data-date="2026-12-05"] [data-raid-chip]',nodes=>nodes.length),3,'every raid on the same day must be visible');
 const third=state.raids.find(r=>r.note==='23:00 第三團');await page.click('[data-delraid="'+third.id+'"]');await page.waitForFunction(()=>!pending&&S.raids.length===2);
 assert.equal(await page.$$eval('.day-button[data-date="2026-12-05"] [data-raid-chip]',nodes=>nodes.length),2);await page.keyboard.press('Escape');

 const setField=async(selector,value)=>page.$eval(selector,(node,value)=>{node.value=value;node.dispatchEvent(new Event('input',{bubbles:true}))},value);

 await page.click('[data-tab="roster"]');
 const savesBefore=calls.filter(call=>call.op==='savePlayer').length;
 await setField('[data-charid="c1"][data-field="first"]','聖光');await page.waitForFunction(()=>saveErrors.has('p1'));
 assert.equal(calls.filter(call=>call.op==='savePlayer').length,savesBefore,'duplicate names must be stopped before API');
 await setField('[data-charid="c1"][data-field="first"]','盾衛');await page.waitForFunction(()=>!dirty.size&&!pending);
 postDelay=600;

 await setField('[data-charid="c1"][data-field="first"]','第一次');await page.waitForFunction(()=>pending>0);
 await setField('[data-charid="c1"][data-field="first"]','最後一次');await page.waitForFunction(()=>pending===0&&dirty.size===0);
 assert.equal(state.players.find(p=>p.id==='p1').characters[0].first,'最後一次');assert.equal(maxConcurrent,1,'saves must be serial for each member');
 postDelay=0;failPlayer=true;await setField('[data-charid="c1"][data-field="first"]','失敗後重試');await page.waitForFunction(()=>pending===0&&dirty.has('p1')&&saveErrors.has('p1'));
 await page.click('#saveBtn');await page.waitForFunction(()=>pending===0&&dirty.size===0);assert.equal(state.players.find(p=>p.id==='p1').characters[0].first,'失敗後重試');
 postDelay=500;await setField('[data-charid="c3"][data-field="first"]','刪除中');await page.waitForFunction(()=>pending>0);await page.click('[data-delplayer="p2"]');await page.waitForFunction(()=>pending===0&&!S.players.some(p=>p.id==='p2'));await pause(700);assert(!state.players.some(p=>p.id==='p2'),'deleted member must not reappear');
 postDelay=0;nextGetDelay=700;const getBefore=calls.filter(c=>c.op==='get').length;await page.evaluate(()=>{document.activeElement.blur();load()});
 while(calls.filter(c=>c.op==='get').length===getBefore) await pause(10);
 await setField('[data-charid="c1"][data-field="last"]','保留新資料');await page.waitForFunction(()=>!pending&&!dirty.size);await pause(800);
 assert.equal(await page.evaluate(()=>playerById('p1').characters[0].last),'保留新資料','stale GET must not replace a completed local edit');
 revisions=true;await page.evaluate(()=>{document.activeElement.blur();load()});await page.waitForFunction(()=>backendCapabilities.revisions===true);
 const remote=state.players.find(p=>p.id==='p1');remote.name='其他人改的名字';remote.revision+=10;
 await setField('[data-charid="c1"][data-field="first"]','衝突修改');await page.waitForFunction(()=>conflicts.has('p1')&&pending===0);await page.click('#saveBtn');await page.waitForSelector('[data-reloadplayer="p1"]');
 await page.click('[data-reloadplayer="p1"]');assert.equal(await page.evaluate(()=>playerById('p1').name),'其他人改的名字');assert.equal(await page.evaluate(()=>dirty.size),0);


 const writesBeforeFilters=calls.filter(call=>call.op&&call.op!=='get').length;
 revisions=false;state={month:'2026-12',players:Array.from({length:80},(_,i)=>({id:'big'+i,name:'大團'+(i+1),updatedAt:Date.now(),characters:Array.from({length:3},(_,j)=>({id:'bc'+i+'_'+j,last:'角色'+i+'_',first:String(j),class:'法師',spec:'冰霜',ilvl:60,raid:true,attendance:i===0&&j===0?{'2026-12-05':'o'}:i===79&&j===1?{'2026-12-05':'t'}:{}}))})),raids:[{id:'largeRaid',date:'2026-12-05',dungeon:'多人排團測試',size:20,note:'21:00'}]};
 await page.evaluate(()=>{document.activeElement.blur();return load()});await page.waitForFunction(()=>S.players.length===80&&!loading);
 await page.click('[data-tab="roster"]');assert.equal(await page.$$eval('.roster-table tbody[data-player]',nodes=>nodes.length),80);assert.equal(await page.$$eval('.roster-row',nodes=>nodes.length),240,'every member and character must be present in the details table');
 assert.deepEqual(await page.$$eval('.roster-table thead th',nodes=>nodes.map(n=>n.textContent)),['成員','姓','名','職業','天賦','定位','裝等','出團','更新','角色操作']);
 await page.click('[data-tab="attendance"]');
 assert.equal(await page.$$eval('.member-summary',nodes=>nodes.length),25);assert.equal(await page.$$eval('.attendance-button',nodes=>nodes.length),0,'large rosters should initially collapse member characters');
 await page.click('[data-attendance-page="1"]');assert.equal(await page.$eval('.page-number',el=>el.textContent),'2 / 4');
 await page.type('#attendanceSearch','大團80');assert.equal(await page.$$eval('.member-summary',nodes=>nodes.length),1);
 await page.click('button[data-attendance-member="big79"]');assert.equal(await page.$$eval('.attendance-button',nodes=>nodes.length),93);
 await page.click('button[data-attendance-member="big79"]');assert.equal(await page.$$eval('.attendance-button',nodes=>nodes.length),0);
 await page.focus('button[data-attendance-member="big79"]');await page.keyboard.press('Enter');assert.equal(await page.$$eval('.attendance-button',nodes=>nodes.length),93);
 assert(!/收合|展開/.test(await page.$eval('#view',el=>el.innerText)),'attendance controls should not print folding labels');
 await setField('#attendanceSearch','角色79_1');assert.equal(await page.$$eval('.attendance-button',nodes=>nodes.length),31,'character search should keep only the matching character');
 assert.equal(await page.evaluate(()=>countAvail('2026-12-05').people),1,'filters do not change global totals');
 await page.click('#attendanceReset');await page.select('#attendanceDate','2026-12-05');await page.click('#attendanceOnlyAvailable');
 assert.equal(await page.$$eval('thead th',nodes=>nodes.length),2);assert.equal(await page.$$eval('.member-summary',nodes=>nodes.length),1);assert.equal(await page.evaluate(()=>attendanceGroups()[0].p.id),'big0');
 assert.equal(await page.evaluate(()=>S.players.length),80);
 await page.click('#attendanceReset');assert.equal(await page.$$eval('[data-attendance-collapse]',nodes=>nodes.length),0);
 await page.click('button[data-attendance-member="big0"]');assert.equal(await page.$$eval('.attendance-button',nodes=>nodes.length),93);
 await page.click('button[data-attendance-member="big0"]');assert.equal(await page.$$eval('.member-summary',nodes=>nodes.length),25);
 for(const width of [1440,390,320]) {await page.setViewport({width,height:1000});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`large attendance controls overflow at ${width}`)}
 await page.screenshot({path:path.join(project,'.audit-artifacts/large-attendance-mobile.png'),fullPage:true});
 await page.setViewport({width:1440,height:1000});await page.screenshot({path:path.join(project,'.audit-artifacts/large-attendance.png'),fullPage:true});
 assert.equal(calls.filter(call=>call.op&&call.op!=='get').length,writesBeforeFilters,'search, filters, collapse and pagination must never write data');
 state.players=[];await page.evaluate(()=>{document.activeElement.blur();return load()});assert.equal(await page.$$eval('.day-button',nodes=>nodes.length),31,'scheduling must work before any roles are entered');
 state.players=[{id:'empty',name:'尚無角色',characters:[],updatedAt:Date.now()}];await page.evaluate(()=>{document.activeElement.blur();return load()});await page.click('[data-tab="roster"]');
 assert.equal(await page.$$eval('.empty-player',nodes=>nodes.length),1);assert(await page.$('[data-addchar="empty"]'));
 await page.click('[data-addchar="empty"]');await page.waitForFunction(()=>!pending&&!dirty.size);assert.equal(await page.$$eval('.roster-row',nodes=>nodes.length),1);
 const addedCharacter=state.players[0].characters[0].id;await page.click('[data-delchar="'+addedCharacter+'"]');await page.waitForFunction(()=>!pending&&!dirty.size);assert.equal(await page.$$eval('.empty-player',nodes=>nodes.length),1);assert.equal(state.players.length,1);

 await page.setContent(fs.readFileSync(path.join(project,'discord/preview.html'),'utf8'));
 await page.waitForSelector('#people');assert.equal(await page.$eval('#people',n=>n.textContent),'2 人');
 await page.click('[data-status="x"]');await page.select('#character','0');await page.click('#confirm');assert.equal(await page.$eval('#people',n=>n.textContent),'2 人');
 await page.click('[data-status="x"]');await page.select('#character','1');await page.click('#confirm');assert.equal(await page.$eval('#people',n=>n.textContent),'1 人');
 for(const width of [1440,390,320]) {await page.setViewport({width,height:1000});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Discord demo overflow at ${width}`)}
 await page.screenshot({path:path.join(project,'.audit-artifacts/discord-mobile.png'),fullPage:true});
 assert.deepEqual(errors,[],'browser must not report runtime errors');
 console.log('PASS browser: all-member details table, name-click and keyboard member toggles without folding labels, empty-member editing, immediate multi-raid labels, 80-member/240-character paging and filters, no writes from view controls, empty-roster scheduling, 320/390/768/1440 layouts, actual month rendering, unique people count, failed raid retry, serial saves, failure recovery, delete race, stale GET, revision conflicts, Escape modal.');
 } finally {await browser.close();server.close();fs.rmSync(profile,{recursive:true,force:true});}
})().catch(error=>{console.error(error);server.close();process.exitCode=1});
