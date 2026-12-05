const {openDetails}=require('./log-ui.cjs');
const { waitForAsync } = require('./storage-wait.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require('playwright');

const root=path.resolve(__dirname,'..');
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
(async()=>{
 const server=http.createServer(async(req,res)=>{
  const file=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/^\/$/,'/index.html'));
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}
  try{
   const data=await fs.readFile(file);
   res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(data);
  }catch{res.writeHead(404).end()}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({channel:process.env.HYBRID_BROWSER||'chrome',headless:true, chromiumSandbox: true});
  const output=process.env.HYBRID_SCREENSHOT_DIR||os.tmpdir();
  await fs.mkdir(output,{recursive:true});
  for(const motion of ['no-preference','reduce']){
   const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:motion});
   const page=await context.newPage(),errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   const navigate=name=>page.locator('[data-view='+name+']').click();
   const ready=()=>page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
   const screenshot=async name=>{
    if(motion==='reduce')return;
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:path.join(output,`hybrid-final-${name}.png`),animations:'disabled',scale:'css'});
   };
   const widths=[320,390,768,1280];
   const assertWidths=async screen=>{
    for(const width of widths){
     await page.setViewportSize({width,height:844});
     assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),screen+' на ширине '+width);
    }
    await page.setViewportSize({width:390,height:844});
   };
   const duration=selector=>page.locator(selector).evaluate(node=>parseFloat(getComputedStyle(node).animationDuration)*1000);
   const dock=page.locator('#training-dock'),entry=page.locator('#compact-entry'),timer=page.locator('#timer-toggle');
   const graph=page.locator('#stats-graph svg');
   const field=key=>entry.locator('[data-field='+key+']');
   await page.clock.setFixedTime(new Date('2026-11-18T12:00:00Z'));
   await page.goto('http://127.0.0.1:'+server.address().port);
   await ready();
   await page.evaluate(async()=>{
    function workout(date,weight,completed){
     const result=Hybrid.model.empty();
     result.date=date;
     if(completed){result.id='session-'+date;result.completedAt=date+'T10:00:00Z'}
     const section=result.sections.find(block=>block.id==='lower');
     section.exercises.push({
      id:'squat',exerciseId:'front-squat',name:'Фронтальный присед',note:'',
      recording:Hybrid.recording.resolve({id:'front-squat'}),
      records:[0,1,2].map(n=>({id:'squat-'+n,note:'',weightKg:weight+n*5,weightBasis:'total',reps:5}))
     });
     result.order=['e:squat'];
     return Hybrid.model.validate(result,completed);
    }
    const history=[workout('2026-11-08',65,true),workout('2026-11-15',70,true)];
    const draft=workout('2026-11-18',75,false);
    Hybrid.timing.setBlock(draft,'lower',128);
    await Hybrid.db.import(history,draft,[],[]);
   });
   await page.reload();await ready();
   await page.evaluate(()=>{
    const initial=Date.now();
    Object.defineProperty(performance,'now',{value:()=>Date.now()-initial});
   });
   await dock.click();
   assert.equal(await page.locator('#group-list thead th').first().innerText(),'№');
   assert.equal(await dock.isVisible(),false);
   await timer.click();
   await page.waitForFunction(()=>document.querySelector('#timer-toggle').getAttribute('aria-pressed')==='true');
   await page.locator('#back-blocks').click();
   assert.equal(await dock.getAttribute('data-section'),'lower');
   assert.equal(await dock.getAttribute('data-running'),'');
   assert.equal(await dock.getAttribute('aria-describedby'),'training-dock-time');
   assert.equal(await dock.locator('.training-dock-time').innerText(),'2:08');
   assert(await dock.evaluate(node=>{
    const rect=node.getBoundingClientRect(),nav=document.querySelector('.bottom-nav').getBoundingClientRect();
    const clock=node.querySelector('.training-dock-time').getBoundingClientRect();
    return rect.left>nav.right&&rect.right<=innerWidth&&rect.bottom<=innerHeight&&clock.bottom<=rect.bottom;
   }));
   await assertWidths('Главная');
   await screenshot('dashboard');
   await navigate('history');
   assert.equal(await dock.getAttribute('data-running'),'');
   await page.clock.setFixedTime(new Date('2026-11-18T12:00:01Z'));
   await page.waitForFunction(()=>document.querySelector('#training-dock-time').textContent==='2:09');
   assert(await page.locator('#history-view').isVisible());
   await dock.click();
   await timer.click();
   await page.waitForFunction(()=>document.querySelector('#timer-toggle').getAttribute('aria-pressed')==='false');
   await field('weightKg').fill('87.5');
   await field('reps').fill('6');
   await page.locator('#workspace-blocks [data-section=upper]').click();
   await page.locator('#workspace-blocks [data-section=lower]').click();
   assert.equal(await field('weightKg').inputValue(),'87.5');
   assert.equal(await field('reps').inputValue(),'6');
   for(const name of ['history','stats','data','today','history','today']){
    await navigate(name);
    assert.deepEqual(await page.locator('.view:visible').evaluateAll(views=>views.map(view=>view.id)),[name+'-view'],motion+' · '+name);
    assert.equal(await page.locator('[aria-current="page"][data-view]').getAttribute('data-view'),name);
    if(name==='stats'){
     if(!await page.locator('#stats-exercises-panel').evaluate(node=>node.open))await page.locator('#stats-exercises-panel > summary').click();
     await page.locator('[data-lab-block=lower]').click();
     assert(await graph.isVisible());
     const chartDuration=await duration('#stats-graph svg');
     if(motion==='reduce')assert(chartDuration<=1);
     else assert(chartDuration>=400&&chartDuration<=700);
    }
   }
   await dock.click();
   assert.equal(await page.locator('#group-list .record-row').count(),3);
   assert.equal(await field('weightKg').inputValue(),'87.5');
   assert.equal(await field('reps').inputValue(),'6');
   await field('weightKg').focus();
   const focus=await field('weightKg').evaluate(node=>({
    gap:parseFloat(getComputedStyle(node.parentElement).rowGap),
    offset:parseFloat(getComputedStyle(node).outlineOffset)
   }));
   assert(focus.gap>=4&&focus.offset<=0);
   await entry.locator('#compact-save').click();
   const row=page.locator('#group-list .record-confirmed');
   await row.waitFor();
   assert.match(await row.innerText(),/87,5\s+6/);
   assert.equal(await page.locator('#record-feedback').textContent(),'Записано: Фронтальный присед · подход 4');
   const rowDuration=await duration('#group-list .record-confirmed');
   if(motion==='reduce')assert(rowDuration<=1);
   else assert(rowDuration>=80&&rowDuration<=150);
   await waitForAsync(page, async()=>{
    const draft=(await Hybrid.db.read()).draft;
    return draft?.sections.find(block=>block.id==='lower').exercises[0].records.length===4;
   });
   await screenshot('training');

   for(const width of widths){
    await page.setViewportSize({width,height:844});
    await page.waitForFunction(()=>Number.parseFloat(document.documentElement.style.getPropertyValue('--entry-height'))===
     Math.ceil(document.querySelector('#compact-entry').getBoundingClientRect().height));
    const layout=await page.evaluate(()=>{
     const scroll=document.scrollingElement;
     scroll.scrollTop=scroll.scrollHeight;
     return {
      fits:scroll.scrollWidth<=innerWidth,
      tools:document.querySelector('#clear-draft').getBoundingClientRect().bottom,
      entry:document.querySelector('#compact-entry').getBoundingClientRect().top
     };
    });
    assert(layout.fits&&layout.tools<=layout.entry,'Workspace на ширине '+width);
   }
   await page.setViewportSize({width:390,height:844});
   await navigate('history');
   await page.locator('#history-month').click();
   assert.equal(await page.locator('#history-month').getAttribute('aria-expanded'),'true');
   const calendarDuration=await duration('#history-days');
   if(motion==='reduce')assert(calendarDuration<=1);
   else assert(calendarDuration>=200&&calendarDuration<=350);
   await page.locator('#history-month').click();
   const card=page.locator('.history-card').first();
   await card.locator('summary').click();
   assert(await card.evaluate(node=>node.open));
   await card.locator('summary').click();
   assert.equal(await card.evaluate(node=>node.open),false);
   await assertWidths('История');
   await screenshot('history');

   await navigate('stats');
   assert(await graph.isVisible());
   await page.locator('[data-lab-period=quarter]').click();
   assert.equal(await page.locator('[data-lab-period=quarter]').getAttribute('aria-pressed'),'true');
   await graph.locator('.chart-point[tabindex="0"]').press('ArrowLeft');
   assert.match(await page.locator('#stats-graph .chart-readout').innerText(),/8 ноября/);
   await screenshot('stats');
   await openDetails(page,'#stats-week-details');await page.locator('#stats-activity-panel > summary').click();
   await assertWidths('Статистика');
   const cells=page.locator('.activity-cell');
   assert.equal(await cells.count(),365);
   assert.equal(await page.locator('.activity-cell[tabindex="0"]').count(),1);
   await cells.last().press('Home');
   assert.equal(await cells.first().getAttribute('aria-pressed'),'true');
   assert(await cells.first().evaluate(node=>node.parentElement.parentElement.scrollLeft===0));
   await cells.first().press('ArrowRight');
   assert.equal(await cells.nth(7).getAttribute('aria-pressed'),'true');
   await cells.nth(7).press('End');
   assert.equal(await cells.last().getAttribute('aria-pressed'),'true');
   assert(await cells.last().evaluate(node=>{
    const scroller=node.parentElement.parentElement;
    return node.getBoundingClientRect().right<=scroller.getBoundingClientRect().right;
   }));

   await navigate('data');
   assert(await page.locator('#data-view').isVisible());
   await navigate('today');
   await dock.click();
   assert.equal(await page.locator('#group-list .record-row').count(),4);
   await timer.click();
   await navigate('stats');
   assert.equal(await dock.getAttribute('data-running'),'');
   await page.clock.setFixedTime(new Date('2026-11-18T12:00:02Z'));
   await page.waitForFunction(()=>document.querySelector('#training-dock-time').textContent==='2:10');
   assert(await page.locator('#stats-view').isVisible());
   await dock.click();
   await page.locator('#finish').click();
   const historyView=page.locator('#history-view');
   await historyView.waitFor({state:'visible'});
   assert.equal(await page.locator('[aria-current="page"][data-view]').getAttribute('data-view'),'history');
   assert.equal(await page.locator('#toast').innerText(),'Тренировка сохранена.');
   const completionDuration=await duration('.toast-completion');
   if(motion==='reduce')assert(completionDuration<=1);
   else assert(completionDuration>=400&&completionDuration<=700);
   assert.equal(await historyView.locator('.history-card').count(),3);
   assert.deepEqual(errors,[]);
   await context.close();
  }
  console.log('PASS: navigation, dock, workspace and record integrity, motion preferences, history, charts and heatmap.');
 }finally{
  if(browser)await browser.close();
  server.close();
 }
})().catch(error=>{console.error(error);process.exitCode=1});
