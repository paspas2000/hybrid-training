'use strict';
// All IndexedDB fixtures are synthetic. Two pages share one browser context/origin.
const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
  const root=process.cwd();
  async function setupContext(browser){
    const context=await browser.newContext({serviceWorkers:'block'});
    await context.route('https://hybrid.test/**',async route=>{
    const pathname=decodeURIComponent(new URL(route.request().url()).pathname);
    const file=path.join(root,pathname==='/'?'index.html':pathname);
    if(!file.startsWith(root+path.sep)){await route.fulfill({status:403});return}
    try {const body=await fs.promises.readFile(file);await route.fulfill({status:200,contentType:({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'})[path.extname(file)]||'text/plain',body})} catch {await route.fulfill({status:404,body:'Not found'})}
    });
    return context;
  }
  let browser;
  try{
    browser=await chromium.launch({channel:process.env.HYBRID_BROWSER||'chrome',headless:true,chromiumSandbox:true});
    const url='https://hybrid.test';
    // Generate a valid workout using the app's model, then discard the whole context.
    const fixtureContext=await setupContext(browser),fixturePage=await fixtureContext.newPage();
    await fixturePage.goto(url);await fixturePage.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
    const fixture=await fixturePage.evaluate(()=>{
      const draft=Hybrid.model.empty();
      draft.note='Черновик до обновления';
      const workout=Hybrid.model.empty();
      workout.id='synthetic-history';
      workout.date='2026-11-01';
      workout.completedAt='2026-11-01T12:00:00.000Z';
      workout.note='История до обновления';
      workout.sections.find(section=>section.id==='upper').exercises.push({
        id:'synthetic-exercise',
        exerciseId:'pullup',
        name:'Подтягивания',
        note:'',
        records:[{id:'synthetic-record',reps:5}]
      });
      return {draft,workout:Hybrid.model.validate(workout,true)};
    });
    await fixtureContext.close();
    const context=await setupContext(browser),a=await context.newPage(),b=await context.newPage(),errors=[];
    for(const page of [a,b]){page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept())}
    // Open a same-origin inert URL and seed precisely the previous database schema.
    await a.goto(url+'/fixture-blank');
    await a.evaluate(fixture=>new Promise((resolve,reject)=>{
      const req=indexedDB.open('hybrid-training:/',1);
      req.onupgradeneeded=()=>{req.result.createObjectStore('history',{keyPath:'id'});req.result.createObjectStore('settings')};
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{const db=req.result,tx=db.transaction(['history','settings'],'readwrite');tx.objectStore('history').put(fixture.workout);tx.objectStore('settings').put(fixture.draft,'draft');tx.objectStore('settings').put({synthetic:'original'},'legacySnapshot');tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>reject(tx.error)};
    }),fixture);
    await a.goto(url);await a.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
    let data=await a.evaluate(()=>Hybrid.db.read());
    assert.equal(data.draft.note,fixture.draft.note,'upgrade must retain previous draft');
    assert.deepEqual(data.history.find(w=>w.id==='synthetic-history'),fixture.workout,'upgrade must retain history');
    assert.deepEqual(data.legacySnapshot,{synthetic:'original'},'upgrade must retain legacy snapshot');
    assert.notEqual(data.revision,undefined,'the app exposes a storage revision');
    await b.goto(url);await b.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
    const base=await a.evaluate(()=>Hybrid.db.read());
    await Promise.all([a,b].map(p=>p.evaluate(revision=>Hybrid.db.adoptRevision(revision),base.revision)));
    // Both transactions use exactly the same baseline. IndexedDB must serialize compare-and-write.
    const result=await Promise.all([a,b].map((p,i)=>p.evaluate(async ({draft,note})=>{
      try {await Hybrid.db.draft({...draft,note});return {ok:true,note}}
      catch(e){return {ok:false,code:e.code,name:e.name,message:e.message,note}}
    },{draft:base.draft,note:'Параллельная запись '+i})));
    assert.equal(result.filter(r=>r.ok).length,1,JSON.stringify(result));
    assert.equal(result.filter(r=>!r.ok&&r.code==='REVISION_CONFLICT').length,1,JSON.stringify(result));
    const winner=result.find(r=>r.ok),loser=result.find(r=>!r.ok);
    data=await a.evaluate(()=>Hybrid.db.read());
    assert.equal(data.draft.note,winner.note,'stale writer must not overwrite winner');
    assert.equal(data.history.find(w=>w.id==='synthetic-history').note,'История до обновления');
    // A stale destructive or multi-store operation must not partially change storage.
    const losingPage=loser.note.endsWith('0')?a:b;
    const before=await a.evaluate(()=>Hybrid.db.read());
    const stale=await losingPage.evaluate(async workout=>{try{await Hybrid.db.finish(workout);return {ok:true}}catch(e){return {ok:false,code:e.code}}},{...fixture.workout,id:'stale-finish'});
    assert.equal(stale.ok,false,JSON.stringify(stale));assert.equal(stale.code,'REVISION_CONFLICT');
    const after=await a.evaluate(()=>Hybrid.db.read());
    assert.equal(after.draft.note,before.draft.note);assert.deepEqual(after.history,before.history);
    assert.equal(errors.length,0,errors.join('\n'));
    console.log('PASS: IndexedDB v1 data preserved, two same-origin tabs serialize revision checks, stale finish is atomic.');
    await context.close();
  }finally{if(browser)await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
