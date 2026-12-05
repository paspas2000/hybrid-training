const {openDetails}=require('./log-ui.cjs');
const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
(async()=>{
 const server=http.createServer(async(req,res)=>{const file=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/^\/$/,'/index.html'));if(!file.startsWith(root+path.sep))return res.writeHead(403).end();try{const data=await fs.readFile(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(data)}catch{res.writeHead(404).end()}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
 try{
  browser=await chromium.launch({channel:process.env.HYBRID_BROWSER||'chrome',headless:true,chromiumSandbox:true});
  for(const viewport of [{width:390,height:844},{width:1200,height:900}]){
   const context=await browser.newContext({viewport,reducedMotion:'reduce'}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.clock.setFixedTime(new Date('2026-11-18T12:00:00'));
   await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
   await page.evaluate(async()=>{const w={...Hybrid.model.empty(),id:'synthetic-w6',date:'2026-11-18',completedAt:'2026-11-18T10:00:00Z'};w.sections.find(s=>s.id==='lower').exercises.push({id:'squat',exerciseId:'front-squat',name:'Фронтальный присед',note:'',recording:Hybrid.recording.resolve({id:'front-squat'}),records:[{id:'one',weightKg:80,weightBasis:'total',reps:5,sets:2,note:''}]});await Hybrid.db.import([Hybrid.model.validate(w,true)],null,[],[])});
   await page.reload();await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);await page.locator('[data-view=stats]').click();
   assert.match(await page.locator('#analytics-week').innerText(),/Тренировки/);assert.equal(await page.locator('#stats-trend-panel').count(),0);
   await page.locator('#analytics-prev').click();await page.locator('#analytics-next').click();
   await openDetails(page,'#stats-exercises-panel');await page.locator('[data-lab-block=lower]').click();await page.locator('#stats-exercise').selectOption('front-squat');
   assert.equal(await page.locator('#stats-metric').inputValue(),'weight');assert.equal(await page.locator('#stats-graph .chart-point').count(),1);
   assert.match(await page.locator('#exercise-unit').innerText(),/Результаты · наблюдений: 1/);
   await openDetails(page,'.chart-settings');
   assert.match(await page.locator('#exercise-context').innerText(),/22 октября.*18 ноября/);
   await page.locator('#progress-workout').selectOption('synthetic-w6');
   assert.equal(await page.locator('#stats-graph .chart-point').getAttribute('data-workout-id'),'synthetic-w6');
   assert.equal(await page.locator('#stats-graph polyline').count(),0);
   await page.locator('#stats-metric').selectOption('repsTotal');
   assert.match(await page.locator('#exercise-unit').innerText(),/Нагрузка/);
   assert.match(await page.locator('#stats-graph .chart-readout').innerText(),/10/);
   await page.locator('#progress-block-overview > summary').click();
   await page.locator('#progress-block-results').getByText('Фронтальный присед',{exact:true}).click();
   assert.match(await page.locator('#progress-block-results').innerText(),/Вес при заданных повторениях/);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.screenshot({path:'/tmp/w6-ui-'+viewport.width+'.png',fullPage:true,animations:'disabled'});
   assert.deepEqual(errors,[]);await context.close();
  }
  console.log('PASS: W6 weekly navigation, exercise chart, no trend chart, mobile and desktop.');
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve))}
})().catch(error=>{console.error(error);process.exitCode=1});
