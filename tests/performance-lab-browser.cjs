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
  assert.equal(await metric.isDisabled(),true);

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
  await page.reload();await ready();await nav.click();
  const output=process.env.HYBRID_SCREENSHOT_DIR||os.tmpdir();
  await fs.mkdir(output,{recursive:true});
  const screenshot=async view=>{
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.screenshot({path:path.join(output,`hybrid-performance-${view}.png`),animations:'disabled',scale:'css'});
  };
  const expected=[
   ['A','skill','barbell-snatch','weightKgMax',/70 кг/,'#ffaa45',2],
   ['B','lower','front-squat','weightKgMax',/90 кг/,'#c19aff',3],
   ['C','upper','pullup','addedWeightKgMax',/7 кг/,'#ff638f',3],
   ['D','capacity','farmer','carryVolume',/2[\s\u00a0]016 кг·м/,'#ff7957',3],
   ['E','anaerobic','burpee','repsSum',/12 повт\./,'#acf36e',3],
   ['F','endurance','run','pace',/5:13 мин\/км/,'#8b91ff',3]
  ];
  for(const [letter,id,exerciseId,key,value,color,total] of expected){
   const button=page.locator('[data-lab-block='+id+']');
   await button.click();await exercise.selectOption(exerciseId);
   assert.equal(await button.getAttribute('aria-pressed'),'true');
   assert((await page.locator('#lab-block-name').innerText()).length>1);
   const settings=page.locator('#stats-view .chart-settings'),basis=page.locator('#stats-basis');
   if(letter==='D'){
    await settings.locator('summary').click();
    assert(await basis.locator('option[value=all]').isDisabled());
    await basis.selectOption('implement:2:kettlebell');
    await settings.locator('summary').click();
   }
   assert.equal(await metric.inputValue(),key);
   assert.match(await hero.locator('strong').innerText(),value);
   assert.equal(await hero.evaluate(node=>getComputedStyle(node).getPropertyValue('--tile-main').trim().toLowerCase()),color);
   assert.equal(await points.count(),total);
   const selected=graph.locator('.chart-point[aria-pressed=true]');
   assert.equal(await selected.getAttribute('data-date'),'2026-11-18');
   await screenshot(letter);
   assert(await graph.locator('.chart-readout').evaluate(node=>
    node.getBoundingClientRect().bottom<=document.querySelector('.dock-shell').getBoundingClientRect().top));
   if(letter==='B'){
    const ticks=await graph.locator('svg text[text-anchor=end]').allTextContents();
    assert(Number(ticks[0])>0);
    assert(Number(ticks.at(-1))-Number(ticks[0])>=20);
    assert.match(await hero.locator('.metric-change').innerText(),/\+10 кг к первому замеру/);
   }
   if(letter==='A'){
    assert.equal(await graph.locator('polyline').count(),0);
    assert.deepEqual(await graph.locator('circle title').allTextContents().then(labels=>labels.map(label=>label.split(': ').at(-1))),['60 кг','70 кг']);
    await page.locator('[data-metric="attemptOutcomes"]').click();
    assert.equal(await graph.locator('polyline').count(),2);
    assert.equal(await graph.locator('polyline[stroke-dasharray]').count(),1);
    assert.equal(await points.count(),6);
    await points.first().focus();
    await points.first().press('ArrowRight');
    assert.match(await graph.locator('.chart-readout').innerText(),/Удачные: 2 подх\.[\s\S]*Неудачные: 1 подх\./);
    assert.equal(await graph.locator('.chart-point[aria-pressed=true]').count(),1);
   }
   if(letter==='B'){
    await page.locator('[data-metric="volume"]').click();
    assert.match(await hero.locator('strong').innerText(),/900 кг·повт\./);
    assert.equal(await points.count(),3);
   }
   if(letter==='D'){
    await page.locator('[data-metric="weightKgMax"]').click();
    assert.match(await hero.locator('.metric-change').innerText(),/Без изменений/);
    await metric.selectOption('carryVolume');
    await settings.locator('summary').click();
    await basis.selectOption('implement:1:kettlebell');
    assert.equal(await points.count(),1);
    assert.equal(await hero.locator('.metric-change').count(),0);
    assert.match(await hero.locator('strong').innerText(),/504 кг·м/);
    await points.first().tap();
    assert.match(await graph.locator('.chart-readout').innerText(),/15 ноября 2026 г\.[\s\S]*504 кг·м/);
    await settings.locator('summary').click();
   }
   if(letter==='F'){
    assert.match(await hero.locator('.metric-change').innerText(),/\+0:13 мин\/км к первому замеру/);
    await period('week');
    assert.equal(await points.count(),2);
    await period('quarter');
    assert.equal(await points.count(),3); // Old run lacks distance, so it has no pace.
    await page.locator('[data-metric="durationSecSum"]').click();
    assert.equal(await points.count(),4);
    assert.equal(await hero.locator('strong').innerText(),'24:00');
    const xs=await points.evaluateAll(nodes=>nodes.map(node=>Number(node.getAttribute('cx'))));
    assert(Math.abs((xs[1]-xs[0])/(xs[2]-xs[1])-47/5)<.001);
    await points.first().focus();
    assert.match(await graph.locator('.chart-readout').innerText(),/24 сентября 2026 г\.[\s\S]*14:00$/);
    await period('year');assert.equal(await points.count(),4);
    await period('month');assert.equal(await points.count(),3);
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
   assert.equal(await metric.inputValue(),'durationSecSum');
   assert.equal(await page.locator('[data-lab-block=endurance]').getAttribute('aria-pressed'),'true');
   assert.equal(await page.locator('[data-lab-period=month]').getAttribute('aria-pressed'),'true');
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
