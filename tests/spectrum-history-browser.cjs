const { waitForAsync } = require('./storage-wait.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const mime = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png' };

(async()=>{
 const server=http.createServer(async(req,res)=>{
  const file=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/^\/$/,'/index.html'));
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}
  try{
   res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(await fs.readFile(file));
  }catch{res.writeHead(404).end()}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({channel:process.env.HYBRID_BROWSER||'chrome',headless:true, chromiumSandbox: true});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',dialog=>dialog.accept());
  await page.clock.setFixedTime(new Date('2026-11-18T12:00:00'));
  const ready=()=>page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
  await page.goto('http://127.0.0.1:'+server.address().port);
  await ready();
  const output=process.env.HYBRID_SCREENSHOT_DIR||os.tmpdir();
  await fs.mkdir(output,{recursive:true});
  const screenshot=async view=>{
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.screenshot({path:path.join(output,`hybrid-history-${view}.png`),animations:'disabled',scale:'css'});
  };
  const nav=page.locator('[data-view=history]'),cards=page.locator('.history-card');
  const days=page.locator('#history-days .history-day');
  await nav.click();
  assert.equal(await days.count(),7);
  assert.equal(await cards.count(),0);
  assert.match(await page.locator('.history-empty').innerText(),/завершённые тренировки/);
  await screenshot('empty');

  await page.evaluate(async()=>{
   const base=(id,date,ended,note)=>({...Hybrid.model.empty(),id,date,completedAt:ended,note});
   const exercise=(id,exerciseId,name,records)=>({id,exerciseId,name,note:'',
    records:records.map((record,index)=>({id:id+'-'+index,note:'',...record}))});
   const add=(workout,block,item)=>workout.sections.find(section=>section.id===block).exercises.push(item);
   const multi=base('multi','2026-11-18','2026-11-18T17:00:00Z','Смена темпа');
   add(multi,'skill',exercise('power','barbell-snatch','Рывок штанги',[
    {weightKg:60,reps:2,sets:3},{weightKg:65,reps:1,note:'Чистая техника'}
   ]));
   const carry=exercise('carry','farmer','Фермерская прогулка',[
    {weightKg:24,distanceM:42,circuitRound:1},{weightKg:24,distanceM:36,circuitRound:2}
   ]);
   carry.recording=Hybrid.recording.resolve({id:'farmer'});
   carry.groupId='complex';
   add(multi,'capacity',carry);
   multi.groups.push({id:'complex',sectionId:'capacity',entryMode:'rounds',name:'Переносы',note:'Два спокойных круга',rounds:2,order:['carry']});
   multi.sectionTiming={skill:{elapsedSec:120.5},capacity:{elapsedSec:180}};
   multi.sessionRpe=7;
   multi.sectionRpe={skill:6};

   const same=base('same-date','2026-11-18','2026-11-18T08:00:00Z','Утренняя сессия');
   add(same,'lower',exercise('squat','front-squat','Фронтальный присед',[{weightKg:75,reps:4}]));
   const old=base('legacy','2026-11-12','2026-11-12T10:00:00Z','Старая запись');
   old.sections=old.sections.filter(section=>['skill','capacity','endurance'].includes(section.id));
   old.sections.push({id:'strength',exercises:[exercise('old-squat','front-squat','Присед из архива',[{weightKg:50}])]});
   old.sectionTiming={capacity:{elapsedSec:95}};
   await Hybrid.db.import([multi,same,old].map(workout=>Hybrid.model.validate(workout,true)),null,[],[]);
  });
  await page.reload();await ready();await nav.click();
  const today=page.locator('#history-days [data-date="2026-11-18"]');
  assert.equal(await today.getAttribute('aria-current'),'date');
  const signature=locator=>locator.locator('.history-spectrum-chip').evaluateAll(nodes=>nodes.map(node=>node.dataset.section));
  const card=id=>page.locator('.history-card[data-workout="'+id+'"]');
  assert.deepEqual(await signature(today),['skill','lower','capacity']);
  assert.deepEqual(await signature(card('multi').locator('summary')),['skill','capacity']);
  assert.deepEqual(await signature(card('legacy').locator('summary')),['lower']);
  assert.deepEqual(await today.locator('.history-spectrum-chip').evaluateAll(nodes=>nodes.map(node=>
   getComputedStyle(node).getPropertyValue('--tile-main').trim().toLowerCase())),['#ffaa45','#c19aff','#ff7957']);
  assert.equal(await cards.count(),3);
  assert.match(await card('multi').locator('.history-meta').innerText(),/^2 упражнения · 5:00\.5$/);
  assert.equal(await card('legacy').locator('.history-meta').innerText(),'1 упражнение');
  assert.equal(await card('same-date').locator('.history-meta').innerText(),'1 упражнение');
  await screenshot('week');

  await page.locator('#history-prev').click();
  assert.equal(await days.first().getAttribute('data-date'),'2026-11-09');
  await page.locator('#history-next').click();
  await page.locator('#history-month').click();
  assert.equal(await page.locator('#history-month').getAttribute('aria-expanded'),'true');
  assert.equal(await days.count(),42);
  await screenshot('month');
  await page.locator('#history-next').click();
  assert.match(await page.locator('#history-period').innerText(),/декабрь/);
  await page.locator('#history-prev').click();
  await today.click();
  assert.equal(await today.getAttribute('aria-pressed'),'true');
  assert(await today.evaluate(node=>document.activeElement===node));
  assert.equal(await cards.count(),2);
  await page.locator('#history-month').click();
  assert.equal(await days.count(),7);
  await page.locator('#history-search').fill('переносы');
  assert.equal(await cards.count(),1);
  assert.equal(await card('multi').count(),1);
  for(const name of ['today','stats','data','today']){
   await page.locator('[data-view='+name+']').click();
   await nav.click();
   assert.equal(await today.getAttribute('aria-pressed'),'true');
   assert.equal(await page.locator('#history-search').inputValue(),'переносы');
   assert.equal(await cards.count(),1);
  }
  await page.locator('#history-next').click();
  assert.equal(await days.first().getAttribute('data-date'),'2026-11-23');
  await page.locator('#history-prev').click();
  assert.equal(await days.first().getAttribute('data-date'),'2026-11-16');
  await page.locator('#history-block').selectOption('lower');
  assert.equal(await cards.count(),0);
  assert.match(await page.locator('.history-empty').innerText(),/условиям/);
  await page.locator('#history-reset').click();
  assert.equal(await cards.count(),3);
  assert(await page.locator('#history-search').evaluate(node=>document.activeElement===node));

  const multi=card('multi');
  await multi.locator('summary').click();
  assert(await multi.evaluate(node=>node.open));
  assert.equal(await multi.locator('.history-result-row').count(),4);
  assert.equal(await multi.locator('.history-result-row button,.history-result-row input').count(),0);
  assert.equal(await multi.locator('.history-weight-basis').innerText(),'на снаряд · 2 снаряда');
  assert.match(await multi.locator('.history-group').innerText(),/Переносы[\s\S]*Круг[\s\S]*42/);
  assert.match(await multi.locator('.history-content').innerText(),/Чистая техника[\s\S]*Смена темпа/);
  await screenshot('expanded');
  await multi.locator('summary').click();
  assert.equal(await multi.evaluate(node=>node.open),false);

  const legacy=card('legacy');
  await legacy.locator('summary').click();
  const legacyTime=legacy.locator('.history-content').getByText('Работоспособность — прежний общий блок: 1:35',{exact:true});
  await legacyTime.waitFor({state:'visible'});
  assert.equal(await legacyTime.innerText(),'Работоспособность — прежний общий блок: 1:35');
  assert.match(await legacy.locator('.history-result-row td').innerText(),/^50\s+База веса не указана$/);
  await legacy.getByRole('button',{name:'Действия',exact:true}).click();
  for(const width of [320,390,768,1280]){
   await page.setViewportSize({width,height:844});
   const result=await page.evaluate(()=>{
    const scroll=document.scrollingElement;
    scroll.scrollTop=scroll.scrollHeight;
    const action=document.querySelector('[data-workout="legacy"] .history-secondary .danger').getBoundingClientRect();
    const dock=document.querySelector('.dock-shell').getBoundingClientRect();
    return {fits:scroll.scrollWidth<=innerWidth,clearance:dock.top-action.bottom};
   });
   assert(result.fits&&result.clearance>=8,JSON.stringify({width,...result}));
  }

  await legacy.getByRole('button',{name:/Удалить тренировку за/}).click();
  await legacy.waitFor({state:'detached'});
  assert.equal(await cards.count(),2);
  await multi.locator('summary').click();
  await today.click();
  await page.locator('#history-search').fill('переносы');
  await page.locator('#history-block').selectOption('capacity');
  assert(await multi.evaluate(node=>node.open));
  await multi.getByRole('button',{name:'Редактировать',exact:true}).click();
  assert(await page.locator('#today-view').isVisible());
  await page.locator('#clear-draft').click();
  await waitForAsync(page, async()=>!(await Hybrid.db.read()).editing);
  await ready();
  await nav.click();
  assert(await multi.evaluate(node=>node.open));
  await multi.getByRole('button',{name:'Редактировать',exact:true}).click();
  const sessionNote=page.locator('.session-note');
  if(!await sessionNote.evaluate(node=>node.open))await sessionNote.locator('summary').click();
  await page.locator('#workout-note').fill('Смена темпа после правки');
  await page.locator('#finish').click();
  await page.locator('#history-view').waitFor({state:'visible'});
  assert.equal(await today.getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#history-search').inputValue(),'переносы');
  assert.equal(await page.locator('#history-block').inputValue(),'capacity');
  assert.equal(await cards.count(),1);
  assert(await multi.evaluate(node=>node.open));
  assert.match(await multi.locator('.history-content').innerText(),/Смена темпа после правки/);
  await multi.getByRole('button',{name:'Повторить тренировку',exact:true}).click();
  await waitForAsync(page, async()=>{
   const {draft,history}=await Hybrid.db.read();
   return history.length===2&&draft.sections.some(section=>section.exercises.some(exercise=>exercise.records.some(record=>record.pending)));
  });
  assert(await page.locator('#today-view').isVisible());
  assert.deepEqual(errors,[]);
  console.log('PASS: Spectrum History calendar, filters, focus, repeated navigation, preserved expansion, legacy detail and workout operations.');
 }finally{
  if(browser)await browser.close();
  server.close();
 }
})().catch(error=>{console.error(error);process.exitCode=1});
