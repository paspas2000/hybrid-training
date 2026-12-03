'use strict';

(() => {
 const { sections, model } = Hybrid;
 const { historyBlockId, historyFacts, onlyUnconfirmedTiming } = Hybrid.historyFacts;

 function create(view, { getHistory, getSortedHistory, getProfiles, el, fmt, dateLabel, plural, basisNames, blockId, matches }) {
  const $ = selector => view.querySelector(selector);
  let statsPeriod = 'month', statsBlock = '', statsExerciseId = '';
  let activityCells = [];
  const chartInteractions = new WeakMap();

  function button(label, className, ariaLabel = '') {
   const node = el('button', label, className);
   node.type = 'button';
   if (ariaLabel) node.setAttribute('aria-label', ariaLabel);
   return node;
  }

  const metricNames={
   successfulWeightKgMax:'Успешный вес',distanceMMax:'Максимальная дистанция',
   successfulAttempts:'Удачные подходы',failedAttempts:'Неудачные подходы',totalAttempts:'Все попытки',
   attemptOutcomes:'Удачные и неудачные',successRate:'Успешность',setsCount:'Подходы',
   weightKgMax:'Максимальный вес',addedWeightKgMax:'Максимальный дополнительный вес',
   repsSum:'Повторения',repsMax:'Максимум повторений в подходе',repsMin:'Минимум повторений в подходе',
   carryVolume:'Объём переносов',durationSecSum:'Продолжительность',distanceMSum:'Дистанция',
   roundsSum:'Круги',volume:'Силовой объём',pace:'Темп',speed:'Средняя скорость'
  };

  const blockColors=Object.fromEntries(sections.map(section=>[section.id,'var(--'+section.number.toLowerCase()+'-main)']));
  const chartsSeen=new WeakSet();
  function labAxis(values,adaptive,timeScale,integer){
   const peak=Math.max(...values),low=Math.min(...values);
   // Leave a meaningful amount of vertical space around small changes.
   const margin=peak*.12;
   const start=adaptive&&low>margin?low-margin:0;
   const limit=peak+margin||1;
   const target=Math.max((limit-start)/4,integer?1:0);
   const magnitude=10**Math.floor(Math.log10(target));
   const steps=timeScale&&target>=5&&target<=300?[5,10,15,20,30,60,90,120,180,240,300]:[1,2,2.5,5,10].map(n=>n*magnitude).filter(n=>!integer||Number.isInteger(n));
   const step=steps.find(n=>n>=target)??steps.at(-1);
   const first=Math.floor(start/step),last=Math.ceil(limit/step);
   return Array.from({length:last-first+1},(_,i)=>(first+i)*step);
  }
  function chart(root,series,type='line',{lab=false,adaptive=false,axisLabel=fmt,timeScale=false,integer=false}={}){
   root.replaceChildren();
   const points=series.flatMap(item=>item.points);
   const isPoint=point=>Number.isFinite(point.value);
   const values=points.filter(isPoint).map(point=>point.value);
   if(!values.length){
    root.append(el('p','Нет данных за выбранный период.','chart-caption chart-empty'));
    return;
   }
   const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
   const W=440,H=lab?245:218,pad=lab?57:49,right=lab?18:pad,top=lab?14:pad,bottom=H-(lab?26:pad);
   const max=Math.max(...values)||1;
   const ticks=lab?labAxis(values,adaptive,timeScale,integer):Array.from({length:5},(_,i)=>max*i/4);
   const min=ticks[0],ceiling=ticks.at(-1),plotWidth=W-pad-right;
   const dates=[...new Set(points.map(point=>point.date))].sort();
   const x=i=>pad+(dates.length===1?plotWidth/2:
    (Date.parse(dates[i])-Date.parse(dates[0]))/(Date.parse(dates.at(-1))-Date.parse(dates[0]))*plotWidth);
   const y=value=>bottom-(value-min)/(ceiling-min)*(bottom-top);
   svg.setAttribute('viewBox','0 0 '+W+' '+H);
   if(!chartsSeen.has(root)&&(!lab||!root.closest('[hidden]'))){
    svg.setAttribute('class','chart-enter');chartsSeen.add(root)
   }
   svg.setAttribute('role','group');
   svg.setAttribute('aria-label','График результатов');
   const add=(tag,attrs)=>{
    const node=document.createElementNS(ns,tag);
    Object.entries(attrs).forEach(([key,value])=>node.setAttribute(key,String(value)));
    svg.append(node);
    return node;
   };
   for(const value of ticks){
    const yy=y(value);
    add('line',{x1:pad,x2:W-right,y1:yy,y2:yy,stroke:'var(--line)'});
    add('text',{x:pad-7,y:yy+4,'text-anchor':'end','font-size':13,fill:'var(--muted)'}).textContent=axisLabel(value);
   }
   const shade=lab&&type==='line'&&series.length===1&&min===0;
   if(shade){
    const definitions=add('defs',{});
    const gradient=add('linearGradient',{id:'lab-chart-fill',x1:'0%',x2:'0%',y1:'0%',y2:'100%'});
    definitions.append(gradient);
    for(const [offset,opacity] of [['0%',.19],['100%',0]]){
     gradient.append(add('stop',{offset,'stop-color':series[0].color,'stop-opacity':opacity}));
    }
   }
   if(type==='line')for(const item of series){
    let segment=[];
    const flush=()=>{
     if(segment.length>1){
      if(shade)add('polygon',{points:[segment[0][0]+','+bottom,...segment,segment.at(-1)[0]+','+bottom].join(' '),
       fill:'url(#lab-chart-fill)','aria-hidden':true,'pointer-events':'none'});
      add('polyline',{points:segment.join(' '),fill:'none',stroke:item.color,
       'stroke-width':2.5,'stroke-linecap':'round','stroke-linejoin':'round',...(item.dash?{'stroke-dasharray':item.dash}:{})});
     }
     segment=[];
    };
    for(const point of item.points){
     if(isPoint(point))segment.push([x(dates.indexOf(point.date)),y(point.value)]);
     else flush();
    }
    flush();
   }
   const caption=el('p',lab?'':'Выбери точку графика, чтобы увидеть день и значение.','chart-caption chart-readout');
   caption.setAttribute('role','status');
   const markers=[];
   for(const item of series)for(const point of item.points){
    if(!isPoint(point))continue;
    const xx=x(dates.indexOf(point.date)),yy=y(point.value);
    const width=Math.min(38,plotWidth/dates.length*.6);
    const marker=type==='bar'
     ?add('rect',{x:xx-width/2,y:yy,width,height:Math.max(1,bottom-yy),fill:item.color,rx:3})
     :add('circle',{cx:xx,cy:yy,r:4.5,fill:item.color});
    marker.setAttribute('class','chart-point');
    marker.setAttribute('role','button');
    marker.setAttribute('tabindex','-1');
    marker.dataset.date=point.date;
    const title=document.createElementNS(ns,'title');
    title.textContent=item.title+' · '+point.date+': '+(point.detail||fmt(point.value));
    marker.append(title);
    const label=other=>other.detail||(fmt(other.value)+(item.unit?' '+item.unit:''));
    marker.setAttribute('aria-label',dateLabel(point.date)+' · '+item.title+': '+label(point));
    const select=()=>{
     for(const node of markers)node.setAttribute('tabindex',node===marker?'0':'-1');
     svg.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
     marker.setAttribute('aria-pressed','true');
     const daily=series.flatMap(row=>row.points.filter(other=>other.date===point.date&&isPoint(other))
      .map(other=>(lab&&series.length===1?'':row.title+': ')+(other.detail||(fmt(other.value)+(row.unit?' '+row.unit:'')))));
     caption.textContent=dateLabel(point.date)+' · '+daily.join(' · ');
    };
    marker.setAttribute('aria-pressed','false');
    const onKey=event=>{
     if(['Enter',' '].includes(event.key)){event.preventDefault();select();return}
     const direction=event.key==='ArrowRight'||event.key==='ArrowDown'?1:event.key==='ArrowLeft'||event.key==='ArrowUp'?-1:0;
     if(direction){
      event.preventDefault();
      markers[(markers.indexOf(marker)+direction+markers.length)%markers.length].focus();
     }
    };
    chartInteractions.set(marker,{select,onKey});
    markers.push(marker);
   }
   markers.sort((a,b)=>a.dataset.date.localeCompare(b.dataset.date));
   if(lab)chartInteractions.get(markers.at(-1))?.select();
   else markers[0]?.setAttribute('tabindex','0');
   for(const i of [...new Set([0,Math.floor((dates.length-1)/2),dates.length-1])]){
    if(lab&&i>0&&i<dates.length-1&&Math.min(x(i)-x(0),x(dates.length-1)-x(i))<44)continue;
    add('text',{x:x(i),y:H-(lab?8:11),'text-anchor':'middle','font-size':13,fill:'var(--muted)'}).textContent=dates[i].slice(8)+'.'+dates[i].slice(5,7);
   }
   root.append(svg,caption);
  }
  function render(){
   const history=getHistory();
   renderExerciseFrequency();
   renderMovementPatterns();
   const grid=$('#activity-grid'), detail=$('#activity-date');
   grid.replaceChildren();
   detail.textContent='Выбери день, чтобы увидеть число тренировок.';
   const counts=new Map();
   const lastDate=model.today();
   const {recent,previous:previousCount}=Hybrid.simpleStats.activity(history,lastDate);
   $('#activity-recent').textContent=recent+' '+plural(recent,['тренировка','тренировки','тренировок'])+
    ' за 4 недели · '+previousCount+' за предыдущие 4 недели';
   const end=new Date(lastDate+'T12:00:00Z'), start=new Date(end);
   const days=365;
   start.setUTCDate(start.getUTCDate()-days+1);
   const firstGridDate=start.toISOString().slice(0,10);
   let firstWorkoutDate=null, total=0;
   for(const workout of history){
    if(workout.date>lastDate||onlyUnconfirmedTiming(workout))continue;
    total++;
    if(!firstWorkoutDate||workout.date<firstWorkoutDate)firstWorkoutDate=workout.date;
    if(workout.date>=firstGridDate)counts.set(workout.date,(counts.get(workout.date)||0)+1);
   }
   const firstWeekday=(start.getUTCDay()+6)%7;
   for(let i=0;i<firstWeekday;i++){
    const spacer=el('span');
    spacer.setAttribute('aria-hidden','true');
    grid.append(spacer);
   }
   activityCells=[];
   for(const day=new Date(start);day<=end;day.setUTCDate(day.getUTCDate()+1)){
    const date=day.toISOString().slice(0,10), count=counts.get(date)||0;
    const label=dateLabel(date)+' · '+count+' '+plural(count,['тренировка','тренировки','тренировок']);
    const cell=button('','activity-cell level-'+Math.min(count,4),label);
    cell.title=label;
    cell.setAttribute('aria-pressed','false');
    cell.dataset.date=date;
    cell.tabIndex=date===lastDate?0:-1;
    activityCells.push(cell);
    grid.append(cell);
   }
   const average=$('#activity-average');
   if(firstWorkoutDate){
    const elapsedDays=(end-new Date(firstWorkoutDate+'T12:00:00Z'))/86400000+1;
    const weekly=total*7/elapsedDays, formatted=fmt(weekly);
    const unit=formatted.includes(',')?'тренировки':plural(Number(formatted.replace(/\s/g,'')),['тренировка','тренировки','тренировок']);
    average.textContent='С '+dateLabel(firstWorkoutDate)+' в среднем '+formatted+' '+unit+' в неделю';
   }else{
    average.textContent='Среднее появится после первой тренировки.';
   }
   scrollActivityToToday();
   renderStatsPicker();const workout=$('#stats-workout'),previous=workout.value;workout.replaceChildren(new Option('Все тренировки',''));getSortedHistory().forEach(w=>workout.add(new Option(dateLabel(w.date)+' · '+new Date(w.completedAt).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}),w.id)));workout.value=history.some(w=>w.id===previous)?previous:'';renderWorkoutStats();renderTimeStats();
  }
  function scrollActivityToToday(){
   const scroll=$('#activity-grid').parentElement;
   scroll.scrollLeft=scroll.scrollWidth;
  }
  function exerciseStatsHistory(){
   const history=getHistory();
   if(!statsBlock)return history;
   return history.map(workout=>({...workout,sections:workout.sections.map(section=>({
    ...section,exercises:section.exercises.filter(exercise=>historyBlockId(workout,section.id,exercise)===statsBlock)
   }))}));
  }
  function renderStatsPicker(){
   const select=$('#stats-exercise'),previous=select.value;
   $('#lab-block-name').textContent=sections.find(section=>section.id===statsBlock)?.title||'Все блоки';
   for(const button of $('#lab-blocks').children)button.setAttribute('aria-pressed',String(button.dataset.labBlock===statsBlock));
   const query=$('#stats-search').value.toLocaleLowerCase('ru').trim();
   const available=new Map();
   for(const workout of exerciseStatsHistory())for(const section of workout.sections)for(const exercise of section.exercises){
    if(workout.date<=model.today()&&exercise.records.some(model.isActual))available.set(exercise.exerciseId,exercise.name);
   }
   select.replaceChildren(new Option('Выбери упражнение',''));
   for(const [id,name] of [...available].sort((a,b)=>a[1].localeCompare(b[1],'ru'))){
    if(name.toLocaleLowerCase('ru').includes(query))select.add(new Option(name,id));
   }
   select.value=previous&&[...select.options].some(option=>option.value===previous)?previous:(select.options[1]?.value||'');
   renderExerciseOptions();
  }
  function patternLoad({exercise,record,date}){
   const parts=[];
   const has=key=>record[key]!=null&&record[key]!=='';
   if(has('weightKg')){
    const basis=exercise.recording?Hybrid.recording.weightLabel(exercise.recording).replace(', кг','').toLowerCase():basisNames[record.weightBasis];
    if(basis)parts.push(basis+' '+fmt(record.weightKg)+' кг');
   }
   if(has('addedWeightKg'))parts.push('доп. вес '+fmt(record.addedWeightKg)+' кг');
   if(has('reps'))parts.push(fmt(record.reps)+' повт.');
   if(has('distanceM'))parts.push(fmt(record.distanceM)+' м');
   if(has('durationSec'))parts.push(model.formatDuration(record.durationSec));
   if(has('rounds'))parts.push(fmt(record.rounds)+' кр.');
   return parts.length?['Последняя запись с нагрузкой',dateLabel(date),exercise.variant,...parts].filter(Boolean).join(' · '):'';
  }
  function renderMovementPatterns(){
   const end=model.today(),from=new Date(end+'T00:00:00Z');
   from.setUTCDate(from.getUTCDate()-27);
   const analysis=Hybrid.coach.analyze(getHistory(),getProfiles(),{start:from.toISOString().slice(0,10),end});
   const root=$('#movement-patterns');
   root.replaceChildren();
   const keys=new Set(['rotation','antiRotation','antiLateralFlexion',...analysis.patternDetails.keys()]);
   for(const key of keys){
    const detail=analysis.patternDetails.get(key),row=el('details','','movement-pattern');
    const summary=el('summary'),title=el('strong',Hybrid.traitLabels.patterns[key]);
    const sessions=analysis.patterns[key]||0,sets=detail?.sets||0;
    summary.append(title,el('span',sessions+' '+plural(sessions,['тренировка','тренировки','тренировок'])+
     ' · '+sets+' '+plural(sets,['подход','подхода','подходов']),'pattern-metrics'));
    summary.append(el('small',detail?'Последнее выполнение · '+dateLabel(detail.lastDate):'Нет записей за период'));
    row.append(summary);
    if(detail){
     const list=el('ul','','pattern-exercises');
     for(const item of detail.exercises.values()){
      const entry=el('li');
      entry.append(el('strong',item.name),el('span',item.sets+' '+plural(item.sets,['подход','подхода','подходов'])));
      const load=item.sample&&patternLoad(item.sample);
      if(load)entry.append(el('small',load));
      list.append(entry);
     }
     row.append(list);
    }else row.append(el('p','За последние 28 дней нет фактических подходов.','chart-caption'));
    root.append(row);
   }
  }
  function renderExerciseFrequency(){
   const root=$('#exercise-frequency');
   const frequency=Hybrid.simpleStats.frequency(getHistory());
   root.replaceChildren();
   for(const section of sections){
    const main=new Set(Hybrid.personalLibrary[section.id]?.main||[]);
    if(!main.size)continue;
    const group=el('section','','frequency-group');
    group.style.setProperty('--frequency-color',blockColors[section.id]);
    group.dataset.section=section.id;
    const list=el('ul','','exercise-frequency-list');
    for(const [id,name] of section.exercises){
     if(!main.has(id))continue;
     const item=frequency.get(id),count=item?.count28??0;
     let last='Нет записей';
     if(item){
      const {daysAgo}=item;
      const age=daysAgo===0?'сегодня':daysAgo===1?'вчера':
       daysAgo+' '+plural(daysAgo,['день','дня','дней'])+' назад';
      last=dateLabel(item.lastDate)+' · '+age;
     }
     const entry=el('li');
     const row=item?button('','frequency-row'):el('div','','frequency-row');
     if(item)row.dataset.exerciseId=id;
     const exercise=el('span','','frequency-exercise');
     exercise.append(el('strong',name),el('span',last,'frequency-last'));
     const result=el('span',String(count),'frequency-count');
     result.dataset.zero=String(count===0);
     result.setAttribute('aria-label',count+' '+plural(count,['тренировка','тренировки','тренировок'])+' за 4 недели');
     row.append(exercise,result);
     entry.append(row);
     list.append(entry);
    }
    group.append(el('h3',section.title),list);
    root.append(group);
   }
  }
  function renderExerciseComparison(id,rows,key,block){
   const root=$('#exercise-comparison');
   root.replaceChildren();
   if(!id||!rows.length)return;
   const setText=set=>{
    const reps=fmt(set.reps)+' повт.';
    if(set.weighted)return fmt(set.weight)+' кг × '+reps;
    return set.weight?'+'+fmt(set.weight)+' кг × '+reps:reps+' со своим весом';
   };
   function show(points,describe,compare){
    const first=points[0],last=points.at(-1);
    if(!first)return;
    if(first!==last)root.append(el('p',dateLabel(first.date)+' · '+describe(first)));
    root.append(el('p',dateLabel(last.date)+' · '+describe(last)));
    if(first===last||!compare)return;
    const delta=compare(first,last);
    const labels={1:'Результат вырос',0:'Результат без изменений','-1':'Результат снизился'};
    if(delta!==null)root.prepend(el('strong',labels[delta]));
   }
   const sets=rows.filter(row=>row.set);
   if(sets.length){
    show(sets,row=>setText(row.set)+[row.set.variant,row.set.label].filter(Boolean).map(text=>' · '+text).join(''),
     (first,last)=>Hybrid.simpleStats.compareSets(first.set,last.set));
   }else if(id==='run'){
    show(rows.filter(row=>row.run),row=>fmt(row.run.meters/1000)+' км · '+model.formatDuration(row.run.seconds)+' · '+metricDisplay('pace',row.metrics.pace,true));
   }else if(Hybrid.attemptExerciseIds.includes(id)){
    show(rows.filter(row=>row.metrics.totalAttempts),row=>{
     const max=row.metrics.weightKgMax;
     return (max===undefined?'':fmt(max)+' кг · ')+row.metrics.successfulAttempts+'/'+row.metrics.totalAttempts+' удачных';
    });
   }else if(id==='farmer'||id==='suitcase-carry'){
    const carries=rows.filter(row=>row.carry);
    if(carries.length)show(carries,row=>fmt(row.carry.weightKg)+' кг · '+fmt(row.carry.distanceM)+' м · '+Hybrid.recording.basisLabel(row.carry._basis));
    else if(key)show(rows.filter(row=>row.metrics[key]!=null),row=>metricNames[key]+' · '+metricDisplay(key,row.metrics[key],true,block));
   }else if(key&&key!=='attemptOutcomes'){
    show(rows.filter(row=>row.metrics[key]!=null),row=>metricNames[key]+' · '+metricDisplay(key,row.metrics[key],true,block));
   }
  }
  function renderExerciseOptions(){
   const exercise=$('#stats-exercise');
   $('#lab-exercise-name').textContent=exercise.selectedOptions[0]?.textContent||'Выбери упражнение';
   const id=exercise.value,variants=new Set(),bases=new Set(),weights=new Set();
   const scoped=exerciseStatsHistory();
   for(const w of scoped){
    if(w.date>model.today())continue;
    for(const e of matches(w,id)){
     const records=e.records.filter(model.isActual);
     if(!records.length)continue;
     variants.add(e.variant||'');
     for(const r of records)if(r.weightKg!=null&&r.weightKg!==''){
      bases.add(Hybrid.recording.key(e,r));
      if(id==='farmer')weights.add(Number(r.weightKg));
     }
    }
   }
   for(const [selector,values,label] of [['#stats-variant',variants,'Все варианты'],['#stats-basis',bases,'Все способы веса']]){
    const select=$(selector),old=select.value,all=new Option(label,'all');
    all.disabled=values.size>1;
    select.replaceChildren(all);
    const list=[...values].sort();
    for(const v of list)select.add(new Option(selector==='#stats-basis'?Hybrid.recording.basisLabel(v):v||'Без отметки',v));
    select.value=values.size>1?(old!=='all'&&values.has(old)?old:list[0]):'all';
    select.parentElement.hidden=values.size<2;
   }
   const weight=$('#stats-weight'),previous=weight.value;
   weight.replaceChildren(new Option('Любой вес','all'));
   [...weights].sort((a,b)=>a-b).forEach(value=>weight.add(new Option(fmt(value)+' кг',String(value))));
   weight.value=[...weight.options].some(option=>option.value===previous)?previous:'all';
   $('#stats-weight-label').hidden=id!=='farmer'||!weights.size;
   renderExerciseStats();
  }
  const statsUnits={
   weightKgMax:'кг',successfulWeightKgMax:'кг',addedWeightKgMax:'кг',
   repsSum:'повт.',repsMax:'повт.',repsMin:'повт.',distanceMMax:'м',speed:'км/ч',
   volume:'кг·повт.',carryVolume:'кг·м',setsCount:'подх.',successRate:'%'
  };
  const dailyExtremes=new Set(['weightKgMax','successfulWeightKgMax','addedWeightKgMax','distanceMMax','repsMax','repsMin']);
  const adaptiveMetrics=new Set([...dailyExtremes,'pace','speed','durationSecSum']);
  const countMetrics=new Set(['repsSum','repsMax','repsMin','setsCount','roundsSum','successfulAttempts','failedAttempts','totalAttempts']);
  function metricPlotValue(key,value,block){
   if(value==null)return null;
   if(key==='pace')return value*60;
   if(block==='endurance'&&(key==='distanceMSum'||key==='distanceMMax'))return value/1000;
   return value;
  }
  function metricUnit(key,block){
   if(key==='pace')return 'мин/км';
   if(key==='distanceMSum'||key==='distanceMMax')return block==='endurance'?'км':'м';
   return statsUnits[key]||'';
  }
  function metricDisplay(key,value,precise=false,block){
   if(key==='durationSecSum')return model.formatDuration(value);
   if(key==='pace')return model.formatDuration(Math.round(value*60))+' мин/км';
   const display=metricPlotValue(key,value,block);
   const unit=metricUnit(key,block);
   const number=precise?display.toLocaleString('ru-RU',{maximumFractionDigits:20}):fmt(display);
   return number+(unit?' '+unit:'');
  }
  function metricChange(key,rows,last,block,basis){
   const comparable=row=>{
    const value=row.metrics[key];
    if(value==null)return false;
    if(key==='pace'||key==='speed')return Boolean(row.run);
    if(key==='durationSecSum'&&block==='endurance'){
     return Boolean(row.run&&last.run&&row.run.meters===last.run.meters&&row.run.seconds===value);
    }
    if(key==='weightKgMax'&&block==='skill')return basis;
    if(key==='weightKgMax'&&block==='capacity')return basis&&row.carry?._basis===basis;
    if(key==='weightKgMax'||key==='addedWeightKgMax'){
     return Boolean(last.set&&row.set&&row.set.weighted===last.set.weighted&&
      row.set.weight===value&&row.set.context===last.set.context&&
      (key==='addedWeightKgMax'?!row.set.weighted:basis&&row.set.weighted));
    }
    return false;
   };
   if(!comparable(last))return '';
   const first=rows.find(comparable);
   if(!first||first===last)return '';
   const difference=last.metrics[key]-first.metrics[key];
   if(difference===0)return 'Без изменений к первому замеру';
   const displayResolution=key==='pace'?1/60:key==='durationSecSum'?0.001:0.01;
   if(Math.abs(difference)<displayResolution/2)return '';
   return (difference<0?'−':'+')+metricDisplay(key,Math.abs(difference),false,block)+' к первому замеру';
  }
  function renderExerciseStats(){
   const id=$('#stats-exercise').value,root=$('#stats-graph'),metric=$('#stats-metric');
   const basisSelect=$('#stats-basis'),variantSelect=$('#stats-variant');
   const basis=basisSelect.value,variant=variantSelect.value;
   let block=statsBlock||sections.find(section=>section.exercises.some(([key])=>key===id))?.id||'';
   if(id&&!block){
    for(const workout of getSortedHistory()){
     const section=workout.sections.find(item=>item.exercises.some(exercise=>exercise.exerciseId===id));
     if(section)block=historyBlockId(workout,section.id,section.exercises.find(exercise=>exercise.exerciseId===id))||'';
     if(block)break;
    }
   }
   const hero=$('#exercise-key'),cards=$('#exercise-metrics'),caption=$('#exercise-unit');
   const scoped=exerciseStatsHistory();
   const rows=Hybrid.simpleStats.exercise(scoped,id,{
    period:statsPeriod,variant,basis,weight:id==='farmer'?$('#stats-weight').value:'all'
   });
   view.dataset.section=block;
   const contexts=$('#exercise-context');
   const contextOption=select=>select.value!=='all'?select.selectedOptions[0]:select.options.length===2?select.options[1]:null;
   const variantOption=contextOption(variantSelect),basisOption=contextOption(basisSelect);
   contexts.textContent=[variantOption?.value?variantOption.textContent:'',basisOption?.textContent]
    .filter(Boolean).join(' · ');
   contexts.hidden=!contexts.textContent;
   const available=new Set(rows.flatMap(row=>Object.keys(row.metrics))),old=metric.value;
   if(available.has('totalAttempts'))available.add('attemptOutcomes');
   metric.replaceChildren();
   for(const [key,title] of Object.entries(metricNames))if(available.has(key)){
    metric.add(new Option(key==='weightKgMax'&&Hybrid.attemptExerciseIds.includes(id)?'Максимальный успешный вес':title,key));
   }
   const preferences=block==='capacity'?['carryVolume','weightKgMax','distanceMSum']:
    block==='anaerobic'?['repsSum','durationSecSum']:
    block==='endurance'?['pace','durationSecSum','distanceMSum']:
    ['weightKgMax','addedWeightKgMax','attemptOutcomes','repsSum'];
   const fallback=[...preferences,'setsCount'].find(key=>available.has(key))||metric.options[0]?.value||'';
   metric.value=statsExerciseId===id&&available.has(old)?old:fallback;
   statsExerciseId=id;
   metric.disabled=!available.size;
   if(!metric.options.length)metric.add(new Option(id?'Нет данных за период':'Выбери упражнение',''));
   const key=metric.value;
   $('#lab-metric-name').textContent=available.size?'Показатель':metric.selectedOptions[0]?.textContent||'';
   renderExerciseComparison(id,rows,key,block);
   cards.replaceChildren();hero.replaceChildren();caption.textContent='';
   hero.hidden=!id||!available.size;
   $('#chart-type').disabled=key==='attemptOutcomes';
   if(!id){root.replaceChildren(el('p','Выбери упражнение из истории.','chart-caption chart-empty'));return}
   const totals=rows.reduce((sum,row)=>({
    successful:sum.successful+(row.metrics.successfulAttempts||0),failed:sum.failed+(row.metrics.failedAttempts||0)
   }),{successful:0,failed:0});
   const color='var(--tile-main,var(--f-main))',contrast='var(--tile-sub,var(--f-sub))';
   if(key==='attemptOutcomes'){
    $('#chart-type').value='line';
    chart(root,[
     {title:'Удачные',color,unit:'подх.',points:rows.map(row=>({date:row.date,value:row.metrics.successfulAttempts??null}))},
     {title:'Неудачные',color:contrast,unit:'подх.',dash:'6 4',points:rows.map(row=>({date:row.date,value:row.metrics.failedAttempts??null}))}
    ],'line',{lab:true,integer:true});
    const legend=el('div','','attempt-legend');
    legend.append(el('span','● Удачные','success'),el('span','┄ Неудачные','failure'));
    root.prepend(legend);
    hero.append(el('span','Удачные / неудачные за период'),el('strong',totals.successful+' / '+totals.failed));
   }else{
    const title=metric.selectedOptions[0]?.textContent||'';
    const type=$('#chart-type').value,timeScale=key==='durationSecSum'||key==='pace';
    chart(root,[{title,color,points:rows.map(row=>({
     date:row.date,value:metricPlotValue(key,row.metrics[key],block),
     detail:row.metrics[key]==null?'':metricDisplay(key,row.metrics[key],true,block)
    }))}],type,{lab:true,adaptive:type==='line'&&adaptiveMetrics.has(key),
     axisLabel:timeScale?model.formatDuration:fmt,timeScale,integer:countMetrics.has(key)});
    const last=rows.findLast(row=>row.metrics[key]!=null);
    if(last){
     const formatted=metricDisplay(key,last.metrics[key],false,block);
     const unit=metricUnit(key,block),value=el('strong',unit?formatted.slice(0,-unit.length):formatted);
     if(unit)value.append(el('small',unit,'metric-unit'));
     hero.append(el('span',title),value);
     const change=metricChange(key,rows,last,block,basisOption?.value);
     if(change)hero.append(el('span',change,'metric-change'));
    }
   }
   for(const option of metric.options){
    const other=option.value;
    if(!other||other===key)continue;
    const last=rows.findLast(row=>row.metrics[other]!=null);
    const value=other==='attemptOutcomes'?totals.successful+' / '+totals.failed:last?metricDisplay(other,last.metrics[other],false,block):'';
    if(!value)continue;
    const card=button('','metric-card');
    card.dataset.metric=other;
    const date=last?new Date(last.date+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'short'}):'';
    const scope=last?(dailyExtremes.has(other)?'Последний замер':other==='pace'||other==='speed'?'Среднее за день':'За день')+' · '+date:'За период';
    card.append(el('span',option.textContent),el('strong',value),el('small',scope));
    cards.append(card);
   }
   const total=totals.successful+totals.failed;
   caption.textContent=total?'Удачные '+totals.successful+' · неудачные '+totals.failed+' · успешность '+fmt(totals.successful/total*100)+'%':'';
  }
  function renderWorkoutStats(){
   const history=getHistory();
   const root=$('#workout-stats');root.replaceChildren();
   const selected=$('#stats-workout').value;
   const period=$('#workout-period').value;
   $('#workout-period').disabled=!!selected;
   const workouts=selected?history.filter(workout=>workout.id===selected):Hybrid.simpleStats.inRange(history,period);
   if(!workouts.length){root.append(el('p','Пока нет сохранённых тренировок.','muted'));return}
   const times=sections.map(section=>{
    let count=0,total=0,measured=0;
    for(const workout of workouts){
     const seconds=Hybrid.timing.statTotal(workout,section.id);
     if(seconds!==null){total+=seconds;measured++}
     const timingCounts=Hybrid.timing.countsAsPerformed(workout,section.id);
     const performed=timingCounts
      ? workout.sections.some(source=>source.exercises.some(exercise=>
         blockId(source.id,exercise.exerciseId)===section.id&&exercise.records.some(model.isActual)))
      : historyFacts(workout).blocks.some(block=>block.id===section.id);
     if(performed||timingCounts&&seconds>0)count++;
    }
    return {section,count,value:measured?total:null};
   });
   const known=times.filter(item=>item.value!==null),sum=known.reduce((total,item)=>total+item.value,0);
   if(!selected){
    const measured=workouts.filter(workout=>sections.some(section=>Hybrid.timing.statTotal(workout,section.id)!==null)).length;
    root.append(el('p','Тренировок: '+workouts.length+' · с записанным временем: '+measured+(known.length?' · всего '+model.formatDuration(sum):''),'chart-caption'));
   }

   if(sum>0){let angle=0;const stops=known.map(t=>{const start=angle;angle+=t.value/sum*360;return blockColors[t.section.id]+' '+start+'deg '+angle+'deg'}),pie=el('div','','time-pie');pie.style.background='conic-gradient('+stops.join(',')+')';pie.setAttribute('role','img');pie.setAttribute('aria-label','Время по блокам: '+known.map(t=>t.section.title+' '+model.formatDuration(t.value)).join(', '));root.append(pie)}else root.append(el('p',known.length?'Записано 0:00.':'Время блоков не записано.','muted'));
   const legend=el('div','','time-legend');for(const {section:s,value,count} of times){const row=el('div','','time-legend-row');row.style.setProperty('--block-color',blockColors[s.id]);row.append(el('strong',s.title),el('span',(value===null?'Нет времени':model.formatDuration(value))+' · '+count+' '+plural(count,['тренировка','тренировки','тренировок'])));legend.append(row)}root.append(legend);if(known.length<sections.length)root.append(el('p','Секторы показывают только записанное время. Пропуски не считаются нулём.','chart-caption'));

  }
  function renderTimeStats(){const history=getHistory();const series=Hybrid.simpleStats.timeSeries(history,$('#time-period').value);chart($('#time-graph'),series.map(s=>({...s,color:blockColors[s.id],unit:'мин'})));const legend=$('#time-legend');legend.replaceChildren();series.forEach(s=>{const item=el('span',s.title);item.style.setProperty('--block-color',blockColors[s.id]);legend.append(item)});if(history.some(w=>w.legacyLayout||w.sectionTiming?.strength))legend.append(el('p','Прежние общие таймеры силы и смешанной работоспособности сохранены в истории и не включены в новые блоки.','chart-caption'))}

  function showWorkoutTime(id) {
   $('#stats-workout-panel').open = true;
   const workout = $('#stats-workout');
   workout.value = id;
   renderWorkoutStats();
   workout.focus();
  }

  const labPeriods = [...view.querySelectorAll('[data-lab-period]')];
  const extendedPeriod = $('#exercise-period');
  function selectStatsPeriod(period) {
   statsPeriod = period;
   for (const control of labPeriods) control.setAttribute('aria-pressed', String(control.dataset.labPeriod === period));
   extendedPeriod.value = ['half', 'all'].includes(period) ? period : '';
   renderExerciseStats();
  }
  for (const control of labPeriods) {
   control.addEventListener('click', () => selectStatsPeriod(control.dataset.labPeriod));
  }
  extendedPeriod.options[0].disabled = true;
  extendedPeriod.addEventListener('change', () => selectStatsPeriod(extendedPeriod.value));
  for (const [id, label, title] of [['', 'Все', 'Все блоки'], ...sections.map(section => [section.id, section.number, section.title])]) {
   const control = button(label, 'workspace-block', id ? label + ' · ' + title : title);
   control.dataset.labBlock = id;
   control.dataset.section = id;
   control.setAttribute('aria-pressed', String(id === statsBlock));
   control.addEventListener('click', () => {
    statsBlock = id;
    renderStatsPicker();
   });
   $('#lab-blocks').append(control);
  }

  const grid = $('#activity-grid');
  function selectActivityCell(cell) {
   $('#activity-date').textContent = cell.title;
   grid.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
   cell.setAttribute('aria-pressed', 'true');
   grid.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1');
   cell.tabIndex = 0;
  }
  grid.addEventListener('click', event => {
   const cell = event.target.closest('.activity-cell');
   if (cell) selectActivityCell(cell);
  });
  grid.addEventListener('keydown', event => {
   const index = activityCells.indexOf(event.target);
   if (index < 0) return;
   const offset = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[event.key];
   const last = activityCells.length - 1;
   const next = event.key === 'Home' ? 0 : event.key === 'End' ? last :
    offset === undefined ? null : Math.max(0, Math.min(last, index + offset));
   if (next === null) return;
   event.preventDefault();
   const cell = activityCells[next];
   selectActivityCell(cell);
   cell.focus({ preventScroll: true });
   cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  $('#stats-activity-panel').addEventListener('toggle', event => {
   if (event.currentTarget.open) scrollActivityToToday();
  });

  $('#exercise-frequency').addEventListener('click', event => {
   const row = event.target.closest('button[data-exercise-id]');
   if (!row) return;
   const id = row.dataset.exerciseId;
   const exercise = $('#stats-exercise');
   $('#stats-search').value = '';
   statsBlock = row.closest('.frequency-group').dataset.section;
   renderStatsPicker();
   if (![...exercise.options].some(option => option.value === id)) {
    statsBlock = '';
    renderStatsPicker();
   }
   exercise.value = id;
   renderExerciseOptions();
   $('#stats-exercises-panel').open = true;
   exercise.focus();
  });
  const metricCards = $('#exercise-metrics');
  metricCards.addEventListener('click', event => {
   const card = event.target.closest('button[data-metric]');
   if (!card) return;
   const metric = $('#stats-metric'), previous = metric.value;
   metric.value = card.dataset.metric;
   renderExerciseStats();
   metricCards.querySelector('[data-metric="' + previous + '"]')?.focus({ preventScroll: true });
  });
  for (const selector of ['#stats-graph', '#time-graph']) {
   const root = $(selector);
   const selectPoint = event => chartInteractions.get(event.target.closest('.chart-point'))?.select();
   root.addEventListener('click', selectPoint);
   root.addEventListener('focusin', selectPoint);
   root.addEventListener('keydown', event => chartInteractions.get(event.target)?.onKey(event));
  }
  $('#stats-search').addEventListener('input', renderStatsPicker);
  $('#stats-exercise').addEventListener('change', renderExerciseOptions);
  for (const selector of ['#stats-variant', '#stats-basis', '#stats-weight', '#stats-metric', '#chart-type']) {
   $(selector).addEventListener('change', renderExerciseStats);
  }
  $('#stats-workout').addEventListener('change', renderWorkoutStats);
  $('#workout-period').addEventListener('change', renderWorkoutStats);
  $('#time-period').addEventListener('change', renderTimeStats);

  return { render, showWorkoutTime };
 }

 Hybrid.statsView = { create };
})();
