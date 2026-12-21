'use strict';

(() => {
 const { sections, model, exerciseDisplayName } = Hybrid;
 const intervalName = Hybrid.exerciseProfiles['interval-run'].name;
 const { groupMembers, historyBlockId, historyFacts, lastMeasuredRecord } = Hybrid.historyFacts;

 function create(root, { getWorkouts, commands, el, count, dateLabel, fmt, plural, basisNames, bodyweightNames,
  flowItems, groupResultText, sectionDefinition, renderResults }) {
  const $ = selector => root.querySelector(selector);
  const calendar = $('#history-days'), monthButton = $('#history-month');
  const previous = $('#history-prev'), next = $('#history-next');
  const search = $('#history-search'), block = $('#history-block'), reset = $('#history-reset');
  const list = $('#history-list'), workoutByCard = new WeakMap();
  let days = new Map(), anchor;

  function button(label, className = 'text-button', ariaLabel = '') {
   const node = el('button', label, className);
   node.type = 'button';
   if (ariaLabel) node.setAttribute('aria-label', ariaLabel);
   return node;
  }

  function actionButton(action, label, className, ariaLabel) {
   const node = button(label, className, ariaLabel);
   node.dataset.historyAction = action;
   return node;
  }

  function sectionTitle(workout, section){
   return workout.legacyLayout==='four'&&section.id==='capacity'?'Работоспособность — старые записи':section.title;
  }

  const filter = { date: '', anchor: '', month: false };
  const historyDayFormat=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'});
  const historyMonthFormat=new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});
  const historyDate=value=>new Date(value+'T00:00:00Z');
  const historyDateKey=value=>value.toISOString().slice(0,10);
  function shiftHistoryDay(value,days){
   const date=new Date(value);
   date.setUTCDate(date.getUTCDate()+days);
   return date;
  }
  function historyWeekStart(date){return shiftHistoryDay(date,-(date.getUTCDay()+6)%7)}
  function historySignature(blocks,compact=false){
   const signature=el('span','','history-spectrum'+(compact?' history-spectrum-compact':''));
   if(compact||!blocks.length)signature.setAttribute('aria-hidden','true');
   else{
    signature.setAttribute('role','img');
    signature.setAttribute('aria-label',blocks.map(section=>section.number+' · '+section.title).join(', '));
   }
   for(const section of blocks){
    const chip=el('span',compact?'':section.number,'history-spectrum-chip');
    chip.dataset.section=section.id;
    chip.title=section.title;
    signature.append(chip);
   }
   return signature;
  }
  function renderCalendar(){
   const today=model.today();
   anchor=historyDate(filter.anchor||today);
   const month=filter.month,first=new Date(anchor);
   if(month)first.setUTCDate(1);
   const start=historyWeekStart(first);
   const count=month?Math.ceil(((first.getUTCDay()+6)%7+new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate())/7)*7:7;
   const end=shiftHistoryDay(start,count-1);
   const weekStart=historyDayFormat.format(start)+(start.getUTCFullYear()!==end.getUTCFullYear()?' '+start.getUTCFullYear():'');
   $('#history-period').textContent=month?historyMonthFormat.format(anchor):weekStart+' – '+historyDayFormat.format(end)+' '+end.getUTCFullYear();
   monthButton.textContent=month?'Неделя':'Месяц';
   monthButton.setAttribute('aria-expanded',String(month));
   previous.setAttribute('aria-label',month?'Предыдущий месяц':'Предыдущая неделя');
   next.setAttribute('aria-label',month?'Следующий месяц':'Следующая неделя');
   calendar.classList.remove('calendar-reveal');
   calendar.replaceChildren();
   calendar.dataset.month=String(month);
   for(let index=0;index<count;index++){
    const date=shiftHistoryDay(start,index),key=historyDateKey(date);
    const workouts=days.get(key)||[],ids=new Set(workouts.flatMap(item=>item.facts.blocks.map(section=>section.id)));
    const blocks=sections.filter(section=>ids.has(section.id));
    const select=button(String(date.getUTCDate()),'history-day',
     dateLabel(key)+(workouts.length?' · '+workouts.length+' '+plural(workouts.length,['тренировка','тренировки','тренировок']):'')+
     (blocks.length?' · '+blocks.map(section=>section.title).join(', '):''));
    select.dataset.date=key;
    select.setAttribute('aria-pressed',String(filter.date===key));
    if(key===today)select.setAttribute('aria-current','date');
    if(month&&date.getUTCMonth()!==anchor.getUTCMonth())select.classList.add('history-other-month');
    if(workouts.length)select.append(historySignature(blocks,true));
    calendar.append(select);
   }
  }
  function historyMetadata(record){
   return [
    record.bodyweightMode&&bodyweightNames[record.bodyweightMode],
    {warmup:'Разминка',technique:'Техника',working:'Рабочий'}[record.kind],
    record.attempts?'Удачные: '+record.attempts.successful+' · неудачные: '+record.attempts.failed:'',
    record.note
   ].filter(Boolean).join(' · ');
  }
  function historyWeightBasis(exercise,record){
   if(exercise.recording){
    const key=Hybrid.recording.key(exercise,record);
    if(key.startsWith('implement:')){
     const count=exercise.recording.implements;
     return 'на снаряд · '+count+' '+plural(count,['снаряд','снаряда','снарядов']);
    }
    if(key==='plates')return 'добавленные блины';
    if(key==='total')return 'общий вес';
   }
   return basisNames[record.weightBasis]||'база веса не указана';
  }
  function historyExercise(exercise,circuit=false){
   const item=el('div','','history-item');
   const label=[exerciseDisplayName(exercise.exerciseId, exercise.name),exercise.variant,Hybrid.formatLabels[exercise.format],exercise.rpe?'RPE '+exercise.rpe:''].filter(Boolean).join(' · ');
   item.append(el('strong',label));
   if(exercise.recording?.weight==='implement'&&exercise.records.some(record=>record.weightKg!=null)){
    item.append(el('p',historyWeightBasis(exercise,exercise.records[0]),'history-weight-basis'));
   }
   item.append(renderResults(exercise,circuit));
   exercise.records.forEach((record,index)=>{
    const extra=historyMetadata(record);
    if(extra)item.append(el('p',(circuit?'Круг '+(record.circuitRound||1):String(index+1))+'. '+extra,'muted note-text'));
   });
   if(exercise.note)item.append(el('p',exercise.note,'muted note-text'));
   return item;
  }
  function historyBody(workout,facts){
   const body=el('div','','history-content');
   const legacyStrength=facts.measured.get('strength'),legacyCapacity=facts.measured.get('capacity');
   if(legacyStrength!==undefined)body.append(el('p','Сила — прежний общий блок: '+model.formatDuration(legacyStrength),'muted'));
   const combined=workout.legacyLayout==='four'||workout.legacyBlockLayout;
   if(combined&&legacyCapacity!==undefined)body.append(el('p','Работоспособность — прежний общий блок: '+model.formatDuration(legacyCapacity),'muted'));
   const buckets=new Map();
   function append(id,node){
    if(!buckets.has(id))buckets.set(id,[]);
    buckets.get(id).push(node);
   }
   for(const flow of flowItems(workout)){
    if(flow.type==='exercise'){
     const id=historyBlockId(workout,flow.section.id,flow.exercise)||flow.section.id;
     append(id,historyExercise(flow.exercise));
     continue;
    }
    const group=flow.group,members=groupMembers(workout,group);
    const grouped=el('section','','history-group');
    grouped.append(el('h3','Комплекс «'+group.name+'»'+(group.rounds?' · '+group.rounds+' '+plural(group.rounds,['круг','круга','кругов']):'')+
     (group.restSec!==undefined?' · отдых '+fmt(group.restSec)+' сек':'')));
    if(group.note)grouped.append(el('p',group.note,'muted note-text'));
    const outcome=groupResultText(group);
    if(outcome)grouped.append(el('p',outcome,'muted note-text'));
    const source=group.sectionId||members[0]?.section.id;
    const groupBlock=historyBlockId(workout,source)||source;
    for(const {exercise,section} of members){
     const item=historyExercise(exercise,group.entryMode==='rounds');
     const id=historyBlockId(workout,section.id,exercise)||section.id;
     item.dataset.section=id;
     if(id!==groupBlock)item.append(el('p',sectionTitle(workout,sectionDefinition(id)),'muted'));
     grouped.append(item);
    }
    append(groupBlock,grouped);
   }
   if(facts.intervals.length){
    const item=el('div','','history-item');
    item.append(el('strong',intervalName));
    for(const {work,rest,activeMs,rounds,speeds,estimate} of facts.intervals){
     item.append(el('p','Работа '+fmt(work/1000)+' с · отдых '+(rest===null?'—':fmt(rest/1000)+' с')+
      ' · активное время '+fmt(activeMs/1000)+' с · завершено раундов '+rounds));
     if(speeds)item.append(el('p',speeds.workSpeedKmh+' / '+speeds.restSpeedKmh+' км/ч · '+Hybrid.historyFacts.intervalText(estimate,fmt)));
    }
    append('anaerobic',item);
   }
   for(const section of [...sections,...Hybrid.legacySections]){
    const id=section.id,time=id==='strength'||id==='capacity'&&combined?undefined:facts.measured.get(id);
    const effort=workout.sectionRpe?.[id];
    const items=buckets.get(id);
    if(!items&&time===undefined&&!effort)continue;
    const box=el('section','','history-block');
    box.dataset.section=id;
    const title=items&&id==='capacity'&&combined?sectionTitle(workout,section):section.title;
    const timerOnly=!Hybrid.timing.countsAsPerformed(workout,id)&&!facts.blocks.some(block=>block.id===id);
    const timeLabel=time===undefined?'':(timerOnly?'таймер ':'')+model.formatDuration(time);
    box.append(el('h3',[title,timeLabel,effort?'RPE '+effort:''].filter(Boolean).join(' · '),'history-section'));
    box.append(...(items||[]));body.append(box);
   }
   body.append(...(buckets.get(undefined)||[]));
   if(workout.sessionRpe)body.append(el('p','RPE тренировки: '+workout.sessionRpe,'muted'));
   if(workout.note)body.append(el('p',workout.note,'note-text'));
   return body;
  }
  function historyHighlights(workout){
   const root=el('span','','history-highlights');
   for(const exercise of workout.sections.flatMap(section=>section.exercises)){
    const record=lastMeasuredRecord(exercise);
    if(!record)continue;
    const stats=[];
    for(const key of ['weightKg','addedWeightKg','reps','durationSec','distanceM','rounds']){
     const value=record[key];
     if(value==null||value===''||!Number.isFinite(Number(value)))continue;
     if(key==='durationSec'){stats.push(model.formatDuration(value));continue}
     const inKm=key==='distanceM'&&exercise.recording?.distanceUnit==='km';
     const unit={weightKg:'кг',addedWeightKg:'кг доп.',reps:'повт.',distanceM:inKm?'км':'м',rounds:'кр.'}[key];
     stats.push(fmt(Number(value)/(inKm?1000:1))+' '+unit);
    }
    const item=el('span','','history-highlight');
    const basis=record.weightKg!=null&&record.weightKg!==''?historyWeightBasis(exercise,record):'';
    const context=[exerciseDisplayName(exercise.exerciseId, exercise.name),basis].filter(Boolean).join(' · ');
    item.append(el('strong',stats.join(' · ')),el('span',context));
    root.append(item);
    if(root.children.length===2)break;
   }
   return root;
  }
  function render(){
   const all=getWorkouts().map(workout=>({workout,facts:historyFacts(workout)}));
   days=new Map();
   for(const item of all){
    const date=item.workout.date;
    if(!days.has(date))days.set(date,[]);
    days.get(date).push(item);
   }
   renderCalendar();
   const query=search.value.trim().toLocaleLowerCase('ru-RU');
   const filtered=all.filter(({workout:w,facts})=>{
    const hasBlock=!block.value||facts.blocks.some(section=>section.id===block.value)||
     !Hybrid.timing.countsAsPerformed(w,block.value)&&facts.measured.has(block.value);
    if(filter.date&&w.date!==filter.date||!hasBlock)return false;
    if(!query)return true;
    return [w.date,dateLabel(w.date),w.note,facts.intervals.length?intervalName:'',...w.sections.flatMap(section=>section.exercises.flatMap(exercise=>
     [exerciseDisplayName(exercise.exerciseId, exercise.name),exercise.variant,exercise.note,...exercise.records.map(record=>record.note)])),
     ...(w.groups||[]).flatMap(group=>[group.name,group.note])].join(' ').toLocaleLowerCase('ru-RU').includes(query);
   });
   reset.hidden=!(filter.date||query||block.value);
   const summary=$('#history-summary'),n=filtered.length;
   summary.textContent=(filter.date?dateLabel(filter.date)+' · ':'')+n+' '+plural(n,['тренировка','тренировки','тренировок']);
   const expanded=new Set([...list.querySelectorAll('.history-card[open]')].map(card=>card.dataset.workout));
   list.replaceChildren();
   if(!n){list.append(el('p',all.length?'Нет тренировок по выбранным условиям.':'Здесь появятся завершённые тренировки.','history-empty'));return}
   for(const {workout:w,facts} of filtered){
    const card=el('details','','history-card'),head=el('summary');
    card.dataset.workout=w.id;card.open=expanded.has(w.id);
    workoutByCard.set(card,w);
    const date=el('time',dateLabel(w.date),'history-date');date.dateTime=w.date;
    head.append(date,historySignature(facts.blocks));
    const exerciseCount=count(w)+Number(facts.intervals.length>0&&!w.sections.some(s=>s.exercises.some(e=>e.exerciseId==='interval-run')));
    const details=exerciseCount+' '+plural(exerciseCount,['упражнение','упражнения','упражнений']);
    const time=facts.total===null?'':(facts.totalIncomplete?'Учтённое время ':'')+model.formatDuration(facts.total);
    head.append(el('span',details+(time?' · '+time:''),'history-meta'));
    const highlights=historyHighlights(w);
    if(highlights.children.length)head.append(highlights);
    const body=historyBody(w,facts),actions=el('div','','history-actions'),secondary=el('div','','history-secondary');
    secondary.hidden=true;
    const more=actionButton('more','Действия','text-button history-more');
    more.setAttribute('aria-expanded','false');
    secondary.append(
     actionButton('showTime','Время по блокам'),
     actionButton('remove','Удалить тренировку','text-button danger','Удалить тренировку за '+dateLabel(w.date))
    );
    actions.append(actionButton('edit','Редактировать','secondary'),
     actionButton('repeat','Повторить тренировку','secondary'),more,secondary);
    body.append(actions);
    card.append(head,body);list.append(card);
   }
  }

  function changePeriod(direction) {
   const current = anchor || historyDate(model.today());
   const date = filter.month
    ? new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + direction, 1))
    : shiftHistoryDay(current, direction * 7);
   filter.anchor = historyDateKey(date);
   renderCalendar();
  }

  for (const section of sections) block.add(new Option(section.number + ' · ' + section.title, section.id));

  previous.addEventListener('click', () => changePeriod(-1));
  next.addEventListener('click', () => changePeriod(1));
  monthButton.addEventListener('click', () => {
   filter.month = !filter.month;
   renderCalendar();
   calendar.classList.add('calendar-reveal');
  });
  calendar.addEventListener('click', event => {
   const day = event.target.closest('button[data-date]');
   if (!day) return;
   const key = day.dataset.date;
   filter.date = key;
   filter.anchor = key;
   render();
   calendar.querySelector('[data-date="' + key + '"]')?.focus({ preventScroll: true });
  });
  search.addEventListener('input', render);
  block.addEventListener('change', render);
  reset.addEventListener('click', () => {
   filter.date = '';
   search.value = '';
   block.value = '';
   render();
   search.focus({ preventScroll: true });
  });
  list.addEventListener('click', event => {
   const action = event.target.closest('button[data-history-action]');
   if (!action) return;
   const card = action.closest('.history-card');
   const workout = workoutByCard.get(card);
   if (!workout) return;
   if (action.dataset.historyAction === 'more') {
    const secondary = card.querySelector('.history-secondary');
    secondary.hidden = !secondary.hidden;
    action.setAttribute('aria-expanded', String(!secondary.hidden));
    return;
   }
   commands[action.dataset.historyAction](workout);
  });

  return { render };
 }

 Hybrid.historyView = { create };
})();
