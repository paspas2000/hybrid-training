const {openDetails}=require('./log-ui.cjs');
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
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-11-18T12:00:00'));
  const ready=()=>page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
  const nav=page.locator('[data-view=stats]');
  const period=value=>page.locator('[data-lab-period='+value+']').click();
  const exercise=page.locator('#stats-exercise'),metric=page.locator('#stats-metric'),hero=page.locator('#exercise-key');
  const graph=page.locator('#stats-graph'),points=graph.locator('.chart-point');
  await page.goto('http://127.0.0.1:'+server.address().port);
  await ready();await nav.click();
  assert.equal(await graph.locator('svg').count(),0);
  assert.equal(await hero.isVisible(),false);
  assert.equal(await graph.locator('.chart-point').count(),0);

  await page.evaluate(async()=>{
   const base=date=>({...Hybrid.model.empty(),id:'session-'+date,date,completedAt:date+'T10:00:00Z'});
   function add(workout,block,id,name,values,profile={},variant){
    const definition=Hybrid.recording.resolve({id});
    const exercise={
     id:block+'-'+id+(variant||''),exerciseId:id,name,note:'',...(variant?{variant}:{}),
     recording:{...definition,...profile},records:values.map((record,index)=>({id:id+'-'+index,note:'',...record}))
    };
    workout.sections.find(section=>section.id===block).exercises.push(exercise);
   }
   const first=base('2026-11-10'),middle=base('2026-11-15'),last=base('2026-11-18'),old=base('2026-09-24');
   for(const [w,n] of [[first,0],[middle,1],[last,2]]){
    add(w,'skill','barbell-snatch','Рывок штанги',[
     ...(n===1?[]:[{weightKg:60+n*5,weightBasis:'total',reps:1,sets:2}]),
     {weightKg:90+n*5,weightBasis:'total',reps:0}
    ]);
    add(w,'lower','front-squat','Фронтальный присед',[{weightKg:80+n*5,weightBasis:'total',reps:5,sets:2}]);
    add(w,'upper','pullup','Подтягивания',[{addedWeightKg:5+n,bodyweightMode:'weighted',reps:8,sets:2}]);
    add(w,'capacity','farmer','Фермерская прогулка',[{weightKg:24,weightBasis:'perImplement',distanceM:36+n*3}],{implements:2});
    add(w,'anaerobic','burpee','Бёрпи',[{reps:10+n,durationSec:45+n}]);
    add(w,'endurance','run','Бег',[{durationSec:1200+n*120,distanceM:4000+n*300}]);
   }
   add(middle,'capacity','farmer','Фермерская прогулка',[{weightKg:24,weightBasis:'perImplement',distanceM:21}],{implements:1});
   middle.sections.find(section=>section.id==='capacity').exercises.at(-1).id='carry-single';
   add(old,'endurance','run','Бег',[{durationSec:840}]);
   delete old.sections.find(section=>section.id==='endurance').exercises[0].recording;
   await Hybrid.db.import([first,middle,last,old].map(workout=>Hybrid.model.validate(workout,true)),null,[],[]);
  });
  await page.reload();await ready();await nav.click();await openDetails(page,'#stats-exercises-panel');
  const output=process.env.HYBRID_SCREENSHOT_DIR||os.tmpdir();
  await fs.mkdir(output,{recursive:true});
  const screenshot=async view=>{
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.screenshot({path:path.join(output,`hybrid-performance-${view}.png`),animations:'disabled',scale:'css'});
  };
  const expected=[
   ['A','skill','barbell-snatch','weight',/70 кг/],
   ['B','lower','front-squat','weight',/90 кг/],
   ['C','upper','pullup','weight',/7 кг/],
   ['D','capacity','farmer','weight',/24 кг/],
   ['E','anaerobic','burpee','reps',/12/],
   ['F','endurance','run','pace',/313/]
  ];
  for(const [letter,id,exerciseId,key,value] of expected){
   const control=page.locator('[data-lab-block='+id+']');
   await control.click();await exercise.selectOption(exerciseId);await metric.selectOption(key);
   assert.equal(await control.getAttribute('aria-pressed'),'true');
   assert((await page.locator('#lab-block-name').innerText()).length>1);
   if(letter==='E'||letter==='F') {
    const all=page.locator('#stats-all-series');
    if(await all.isVisible())await all.check();
   }
   assert(await points.count()>0);assert.match(await graph.locator('.chart-readout').innerText(),value);
   assert.equal(await graph.locator('.chart-point[aria-pressed=true]').count(),1);
   await screenshot(letter);
   if(letter==='A'){
    const maxima=await graph.locator('circle').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
    assert(maxima.some(label=>label.includes('70 кг')));assert(!maxima.some(label=>label.includes('100 кг')));
    await metric.selectOption('successRate');assert(await points.count()>0);
   }
   if(letter==='B'){await metric.selectOption('volume');assert.match(await graph.locator('.chart-readout').innerText(),/900/)}
   if(letter==='D'){
    const protocols=page.locator('#stats-protocol option');assert.equal(await protocols.count(),4);
    const labels=await protocols.allTextContents();assert.equal(new Set(labels).size,4);
    await page.locator('#stats-protocol').selectOption({index:1});assert.equal(await points.count(),1);
    await metric.selectOption('distance');
    assert.equal(await protocols.count(),2);
   }
   if(letter==='F'){
    assert.equal(await graph.locator('polyline').count(),0);
    await period('week');assert.equal(await points.count(),1);
    await period('quarter');assert.equal(await points.count(),3);
    await metric.selectOption('activeMs');assert.equal(await points.count(),4);
    await period('year');assert.equal(await points.count(),4);
    await period('rolling28');assert.equal(await points.count(),3);
   }
  }
  for(const width of [320,390,768,1280]){
   await page.setViewportSize({width,height:844});
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Горизонтальный скролл страницы на '+width+' px');
   for(const selector of ['.lab-periods','#lab-blocks']){
    const controls=await page.locator(selector+' button').evaluateAll(nodes=>nodes.map(node=>({
     top:node.getBoundingClientRect().top,height:node.getBoundingClientRect().height,
     fits:node.scrollWidth<=node.clientWidth
    })));
    assert(controls.every(button=>button.top===controls[0].top&&button.height>=44&&button.fits),
     'Переключатели должны помещаться в одну строку на '+width+' px');
   }
  }
  await page.setViewportSize({width:390,height:844});
  await openDetails(page,'#stats-week-details');
  const activity=page.locator('#stats-activity-panel');
  await activity.locator('summary').click();
  const activitySummary=activity.locator('#activity-recent');
  assert(await activitySummary.isVisible());
  assert.equal(await activitySummary.innerText(),'3 тренировки за 4 недели · 1 за предыдущие 4 недели');
  assert.equal(await activity.locator('.activity-cell').count(),365);
  await activity.locator('.activity-cell[data-date="2026-11-18"]').click();
  assert.match(await page.locator('#activity-date').innerText(),/18 ноября 2026 г\. · 1 тренировка/);
  await activity.locator('summary').evaluate(node=>node.scrollIntoView({block:'start'}));
  await page.screenshot({path:path.join(output,'hybrid-performance-heatmap.png'),animations:'disabled',scale:'css'});

  for(const name of ['today','history','data','today']){
   await page.locator('[data-view='+name+']').click();
   await nav.click();
   assert(await activity.evaluate(node=>node.open));
   assert.equal(await exercise.inputValue(),'run');
   assert.equal(await metric.inputValue(),'activeMs');
   assert.equal(await page.locator('[data-lab-block=endurance]').getAttribute('aria-pressed'),'true');
   assert.equal(await page.locator('[data-lab-period=rolling28]').getAttribute('aria-pressed'),'true');
  }
  const redraws=await graph.evaluate(root=>{
   const observer=new MutationObserver(()=>{});
   observer.observe(root,{childList:true});
   document.querySelector('[data-lab-period=quarter]').click();
   const redraws=observer.takeRecords().flatMap(record=>Array.from(record.addedNodes))
    .filter(node=>node.nodeName.toLowerCase()==='svg').length;
   observer.disconnect();
   return redraws;
  });
  assert.equal(redraws,1);
  assert.equal(await points.count(),4);
  await graph.locator('.chart-point[tabindex="0"]').press('ArrowLeft');
  assert.equal(await graph.locator('.chart-point[aria-pressed=true]').getAttribute('data-date'),'2026-11-15');
  assert(await graph.locator('.chart-point[aria-pressed=true]').evaluate(node=>document.activeElement===node));
  assert.deepEqual(errors,[]);
  console.log('PASS: Performance Lab six blocks, dates, accessible points, basis splits, missing data and heatmap.');
 }finally{
  if(browser)await browser.close();
  server.close();
 }
})().catch(error=>{console.error(error);process.exitCode=1});
