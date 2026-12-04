'use strict';
(() => {
  const h = Hybrid, wp = h.weeklyPlan;
  const has = (o,k) => o[k] !== undefined && o[k] !== null && o[k] !== '' && Number.isFinite(Number(o[k]));
  const val = (o,k) => has(o,k) ? Number(o[k]) : null;
  const sections = h.sections;
  const refsFor = (references, date) => new Map((h.weeklyStorage ? h.weeklyStorage.activeReferences(references || []) : references || []).filter(r => r.weekStart === wp.weekStart(date)).map(r => [r.exerciseId,r]));
  const isBody = (e,r) => !!r.bodyweightMode || e.recording?.type === 'bodyweight' || e.recording?.weight === 'added' || h.bodyweightIds.includes(e.exerciseId);
  function weightBasis(exercise, record) {
    if (record.weightBasis === 'total' || record.weightBasis === 'perHand') return record.weightBasis;
    return h.recording.key(exercise, record);
  }
  function weight(exercise, record) {
    if (isBody(exercise, record)) {
      return record.bodyweightMode === 'assisted' ? null : val(record, 'addedWeightKg');
    }
    const value = val(record, 'weightKg');
    if (value === null) return null;
    const basis = weightBasis(exercise, record);
    if (basis === 'total' || !basis && !exercise.recording) return value;
    if (basis.startsWith('implement:')) return value * exercise.recording.implements;
    return null; // No known conversion for historical per-hand or per-implement loads.
  }
  function performance(block, exercise, record) {
    const sets = h.model.setCount(record);
    let outcome = h.model.attemptOutcome(exercise, record);
    const olympic = block === 'skill' && h.exerciseProfiles[exercise.exerciseId]?.direction === 'olympic';
    const reps = val(record, 'reps');
    if (olympic && !outcome.successful && !outcome.failed && reps !== null) {
      outcome = reps > 0 ? {successful: sets, failed: 0} : {successful: 0, failed: sets};
    }
    const hasAttempts = outcome.successful + outcome.failed > 0;
    const requiresAttempt = olympic || h.attemptExerciseIds.includes(exercise.exerciseId);
    return {
      outcome,
      count: hasAttempts || requiresAttempt ? outcome.successful : reps === 0 ? 0 : sets
    };
  }
  function thresholdRequired(block,e,r) {
    return !isBody(e,r) && (block==='lower'||block==='upper'||block==='skill' && (h.attemptExerciseIds.includes(e.exerciseId)||h.exerciseProfiles[e.exerciseId]?.direction==='olympic'));
  }
  function qualified(block,e,r,refs) {
    if(!thresholdRequired(block,e,r)) return true;
    const ref=refs.get(e.exerciseId), w=weight(e,r);
    if(!ref || ref.sourceKind === 'none' || !Number.isFinite(ref.thresholdWeightKg) || w===null) return null;
    return w >= ref.thresholdWeightKg || ref.thresholdWeightKg-w<=Number.EPSILON*w;
  }
  function measured(record) {
    return h.model.isActual(record) && (record.marked === true ||
      h.model.keys.some(key => has(record, key)) ||
      Number(record.attempts?.successful) > 0 || Number(record.attempts?.failed) > 0);
  }
  function* exercisesIn(workout) {
    for (const section of workout.sections || []) for (const exercise of section.exercises || []) {
      const block = h.historyFacts.historyBlockId(workout, section.id, exercise) ??
        (section.id === 'strength' ? h.blockForExercise(exercise.exerciseId) : null);
      yield {block, exercise};
    }
  }
  function* entries(workout, selectedBlock, selectedExercise) {
    for (const {block, exercise} of exercisesIn(workout)) {
      if (selectedBlock && block !== selectedBlock || selectedExercise && exercise.exerciseId !== selectedExercise) continue;
      for (const record of exercise.records || []) if (measured(record)) yield {block, exercise, record};
    }
  }
  function exerciseOptions(history, block, end = h.model.today()) {
    const options = new Map();
    const add = (id, name) => options.set(id, name || h.exerciseProfiles[id]?.name || id);
    for (const workout of history) {
      if (workout.date > end) continue;
      for (const item of exercisesIn(workout)) {
        const {exercise} = item;
        if (item.block === block && exercise.records.some(measured)) add(exercise.exerciseId, exercise.name);
      }
      if (block === 'anaerobic') for (const run of workout.intervalRuns || []) {
        const phaseIds = new Set(run.results.filter(result => result.durationMs > 0).map(result => result.phaseId));
        for (const phase of run.phases) {
          if (phase.exerciseId && phaseIds.has(phase.id) && !options.has(phase.exerciseId)) add(phase.exerciseId);
        }
      }
      if (block === 'endurance' && workout.runningRuns?.length && !options.has('run')) add('run');
    }
    return Array.from(options, ([id, name]) => ({id, name}));
  }
  function week(start,history,plans=[],references=[]) {
    const end=wp.shiftDay(start,7), workouts=history.filter(w=>w.date>=start&&w.date<end&&!h.historyFacts.onlyUnconfirmedTiming(w));
    const plan=wp.approved(plans.find(p=>p.weekStart===start)), refs=refsFor(references,start);
    const calculated=plan ? wp.summarize(start,plan,workouts,[...refs.values()]) : null;
    const sessions={target:plan?.plannedSessions??null,fact:workouts.length,delta:plan ? workouts.length-plan.plannedSessions : null,percent:plan?.plannedSessions>0?workouts.length/plan.plannedSessions*100:null};
    const goals=(calculated?.goals || []).map(goal=>{
      const allMatches=workouts.flatMap(w=>[...entries(w)]).filter(x=>x.exercise.exerciseId===goal.exerciseId);
      const matches=allMatches.filter(({block,exercise,record})=>{
        const {outcome}=performance(block,exercise,record);
        return !(outcome.failed>0 && !outcome.successful);
      });
      const attemptEvidence=allMatches.some(({block,exercise,record})=>{
        const {outcome}=performance(block,exercise,record);
        return outcome.successful+outcome.failed>0;
      });
      const unknown=matches.some(({block,exercise,record})=>qualified(block,exercise,record,refs)===null);
      const groupFacts=goal.metric==='rounds' && workouts.some(w=>(w.groups||[]).some(group=>
        h.historyFacts.groupMembers(w,group).some(item=>item.exercise.exerciseId===goal.exerciseId) &&
        (Number(group.rounds)>0 || group.result && !group.result.pending && (group.result.marked || Number(group.result.rounds)>0) ||
          (group.roundResults||[]).some(r=>!r.pending && (r.marked || h.model.keys.some(k=>has(r,k)))))));
      const timerFacts=goal.metric==='activeMs' && workouts.some(w=>(w.intervalRuns||[]).some(run=>(run.results||[]).some(result=>result.durationMs>0 && run.phases.some(p=>p.id===result.phaseId && p.kind==='work' && p.exerciseId===goal.exerciseId)))) ||
        goal.exerciseId==='run' && ['activeMs','distanceM'].includes(goal.metric) && workouts.some(w=>(w.runningRuns||[]).some(run=>(run.segments||[]).some(segment=>segment.durationMs>0) || run.openElapsedMs>0));
      const field={reps:'reps',volume:'reps',distanceM:'distanceM',activeMs:'durationSec',rounds:'rounds'}[goal.metric];
      const absent=matches.some(({record})=>field && (!has(record,field) && !(goal.metric==='rounds' && (record.circuitRound || groupFacts)) || goal.metric==='volume' && !has(record,'weightKg') && !has(record,'addedWeightKg')));
      const missing=goal.metric==='successfulAttempts' ? !attemptEvidence : (!matches.length && !timerFacts && !groupFacts) || absent;
      return {...goal,...(unknown||missing?{fact:null,total:missing?null:goal.total,delta:null,percent:null,remaining:null,perSession:null}:{}),unknown};
    });
    let totalSeconds=0, known=0, totalIncomplete=false;
    const blocks=sections.map(s=>({id:s.id,title:s.title,seconds:null}));
    for(const w of workouts) {
      const facts=h.historyFacts.historyFacts(w);
      if(facts.total!==null){known++;totalSeconds+=facts.total;} else totalIncomplete=true;
      if(facts.totalIncomplete)totalIncomplete=true;
      for(const b of blocks){const t=h.timing.statTotal(w,b.id);if(t!==null)b.seconds=(b.seconds??0)+t;}
    }
    return {start,end:wp.shiftDay(start,6),sessions,goals,totalSeconds:known?totalSeconds:null,totalIncomplete,blocks,days:Array.from({length:7},(_,i)=>{const date=wp.shiftDay(start,i);return {date,count:workouts.filter(w=>w.date===date).length};})};
  }
  const definitions={
    skill:[['weight','Максимальный успешный вес','кг'],['successRate','Успешность попыток','%'],['volume','Общий тоннаж','кг'],['workingVolume','Рабочий тоннаж','кг']],
    lower:[['weight','Вес','кг'],['reps','Повторения',''],['sets','Подходы',''],['volume','Общий тоннаж','кг'],['workingVolume','Рабочий тоннаж','кг']],
    upper:[['weight','Вес','кг'],['reps','Повторения',''],['sets','Подходы',''],['volume','Общий тоннаж','кг'],['workingVolume','Рабочий тоннаж','кг']],
    capacity:[['weight','Вес снаряда','кг'],['distance','Дистанция','м'],['sets','Подходы','']],
    anaerobic:[['activeMs','Подтверждённая работа','мс'],['rounds','Завершённые раунды',''],['restMs','Отдых','мс'],['weight','Нагрузка','кг'],['reps','Повторения и контрольные замеры','']],
    endurance:[['activeMs','Активное время','мс'],['distance','Дистанция','м'],['speed','Средняя скорость','км/ч'],['pace','Темп','с/км']]
  };
  function progress(history,options={}) {
    const {block='skill',exerciseId='',period='month',references=[]}=options;
    const metrics=(definitions[block]||[]).map(([id,label,unit])=>({id,label,unit}));
    const metric=metrics.some(m=>m.id===options.metric)?options.metric:metrics[0]?.id;
    const end=options.end||h.model.today(), start=h.simpleStats.startDate(period,end);
    const workouts=history.filter(w=>w.date>=start&&w.date<=end).slice().sort((a,b)=>a.date.localeCompare(b.date));
    const protocols = new Map(), days = new Map();
    const intervalKey=run=>JSON.stringify(['interval',run.phases.map(p=>[p.kind,p.exerciseId??null,p.durationMs,p.weightKg??null])]);
    let unlinked=0;
    function add(id, date, key, label, {value, numerator, denominator, unknown, control}) {
      if (id !== exerciseId || value === null && !unknown) return;
      if (!protocols.has(key)) protocols.set(key, {key, label});
      const firstProtocol = protocols.keys().next().value;
      if (key !== firstProtocol && key !== options.protocol) return;

      // Keep only the selected protocol and the default if the selection is stale.
      if (!days.has(key)) days.set(key, new Map());
      const byDate = days.get(key);
      if (!byDate.has(date)) byDate.set(date, {sum: 0, max: -Infinity, numerator: 0, denominator: 0, unknown: false, control});
      const point = byDate.get(date);
      point.unknown ||= Boolean(unknown);
      if (value === null) return;
      point.sum += value;
      point.max = Math.max(point.max, value);
      point.numerator += numerator ?? 0;
      point.denominator += denominator ?? 0;
    }
    const controlProtocol = (protocol, phase, result) =>
      JSON.stringify([protocol, phase.round ?? phase.id, result.durationMs, result.status]);
    const controlDuration = result => String(result.durationMs / 1000).replace('.', ',') + ' с';
    for(const w of exerciseId ? workouts : []) {
      const refs=metric==='workingVolume' ? refsFor(references,w.date) : null, intervalMatches=new Map();
      if(block==='anaerobic' && ['reps','weight','activeMs','rounds'].includes(metric)) for(const run of w.intervalRuns||[]) {
        const results=new Map((run.results||[]).map(result=>[result.phaseId,result])), protocol=intervalKey(run);
        for(const phase of run.phases) if(phase.kind==='work' && phase.exerciseId===exerciseId && phase.round!=null && results.get(phase.id)?.durationMs>0) {
          const key=JSON.stringify([phase.exerciseId,phase.round]);
          const list=intervalMatches.get(key)||[]; list.push({protocol,phase,result:results.get(phase.id)});intervalMatches.set(key,list);
        }
      }
      for(const {block:b,exercise:e,record:r} of entries(w,block,exerciseId)) {
        const {outcome,count}=performance(b,e,r), successful=count>0;
        const reps=val(r,'reps'), wt=weight(e,r);
        const body=isBody(e,r);
        const rawWeight=body ? val(r,'addedWeightKg') : val(r,'weightKg');
        const basis=body?'свой вес: '+(r.bodyweightMode||(rawWeight>0?'weighted':'self')):h.recording.basisLabel(weightBasis(e,r));
        const extra=(metric==='reps'||metric==='sets'||metric==='successRate'||block==='capacity' && metric==='distance') && rawWeight!==null?' · вес '+rawWeight+' кг':metric==='weight' && reps!==null?' · '+reps+' повт.':'';
        const controlMatch=block==='anaerobic' && /^Контрольный замер · раунд (\d+)$/.exec(r.note||'');
        const control=!!controlMatch, linked=control?intervalMatches.get(JSON.stringify([e.exerciseId,Number(controlMatch[1])])):null;
        const source=control?'Контрольный замер':'Журнал';
        const match=linked?.length===1 ? linked[0] : null;
        const controlKey=control ? match ? controlProtocol(match.protocol,match.phase,match.result) : JSON.stringify(['unlinked',w.id,unlinked++]) : '';
        const controlLabel=control ? match ? ' · раунд '+match.phase.round+' · работа '+controlDuration(match.result) : ' · связь не определена' : '';
        const label=[block==='anaerobic'?source+controlLabel:'',e.variant||'Без варианта',e.format||'Формат не указан',basis,extra.trim()].filter(Boolean).join(' · ');
        let value=null, numerator,denominator;
        if(metric==='successRate' && outcome.successful+outcome.failed>0){numerator=outcome.successful;denominator=outcome.successful+outcome.failed;value=numerator/denominator*100;}
        else if(successful){
          if(metric==='weight')value=rawWeight;
          if(metric==='reps'&&reps!==null)value=reps*count;
          if(metric==='sets' && (reps!==null||val(r,'distanceM')!==null||rawWeight!==null)) value=count;
          if(metric==='distance'&&val(r,'distanceM')!==null)value=val(r,'distanceM')*count;
          if(metric==='activeMs'&&val(r,'durationSec')!==null)value=val(r,'durationSec')*1000*count;
          if(metric==='rounds'&&val(r,'rounds')!==null)value=val(r,'rounds')*count;
          if((metric==='volume'||metric==='workingVolume')&&wt!==null&&reps!==null){const q=metric==='volume'||qualified(b,e,r,refs);if(q===true)value=wt*reps*count;else if(q===false)value=0;}
          if((metric==='speed'||metric==='pace')&&val(r,'durationSec')>0&&val(r,'distanceM')>0){numerator=val(r,'durationSec')*1000*count;denominator=val(r,'distanceM')*count;value=metric==='speed'?denominator/numerator*3600:numerator/denominator;}
        }
        add(e.exerciseId,w.date,JSON.stringify([source,controlKey,e.variant||'',e.format||'',basis,extra]),label,{value,numerator,denominator,control,unknown:successful && (metric==='volume'||metric==='workingVolume') && (wt===null || reps===null || metric==='workingVolume' && qualified(b,e,r,refs)===null)});
      }
      if(block==='anaerobic') for(const run of w.intervalRuns||[]) {
        const phases=new Map(), owners=new Map(); let lastExercise=null;
        for(const phase of run.phases) {
          phases.set(phase.id,phase);
          if(phase.kind==='work') lastExercise=phase.exerciseId;
          owners.set(phase.id,phase.exerciseId || (phase.kind==='rest'?lastExercise:null));
        }
        const protocol=intervalKey(run);
        const label='Интервалы · '+run.phases.filter(p=>p.kind==='work'||p.kind==='rest').map(p=>(p.kind==='work'?'работа ':'отдых ')+Math.round(p.durationMs/1000)+' с'+(p.weightKg!=null?' · '+p.weightKg+' кг':'')).join(' / ');
        for(const result of run.results||[]) {const p=phases.get(result.phaseId);if(!p || !result.durationMs)continue;
          const owner=owners.get(p.id); if(owner!==exerciseId)continue;
          let value=null;if(metric==='activeMs'&&p.kind==='work')value=result.durationMs;if(metric==='restMs'&&p.kind==='rest')value=result.durationMs;if(metric==='rounds'&&p.kind==='work'&&result.status==='completed')value=1;if(metric==='reps'&&p.kind==='work'&&val(result,'reps')!==null)value=val(result,'reps');if(metric==='weight'&&p.kind==='work'&&val(p,'weightKg')!==null)value=val(p,'weightKg');
          if(value===null)continue;
          const control=metric==='reps';
          add(owner,w.date,control?controlProtocol(protocol,p,result):protocol,
            control?'Интервальный замер · раунд '+(p.round??'—')+' · работа '+controlDuration(result)+' · '+label:label,{value,control});
        }
      }
      if(block==='endurance') for(const run of w.runningRuns||[]) {
        const segments=[...(run.segments||[]), ...(run.openElapsedMs>0 && Number.isFinite(run.speedKmh) ? [{durationMs:run.openElapsedMs,speedKmh:run.speedKmh}] : [])], calc=segments.reduce((a,s)=>({ms:a.ms+s.durationMs,m:a.m+s.speedKmh*s.durationMs/3600}),{ms:0,m:0});
        const ms=run.corrections?.activeMs??calc.ms, m=run.corrections?.distanceM??run.correctedDistanceM??calc.m;
        let value=null;if(metric==='activeMs'&&ms>0)value=ms;if(metric==='distance'&&(m>0||run.corrections?.distanceM===0||run.correctedDistanceM===0))value=m;if(metric==='speed'&&ms>0&&m>0)value=m/ms*3600;if(metric==='pace'&&ms>0&&m>0)value=ms/m;
        add('run',w.date,'running','Бег · таймер',{value,numerator:ms,denominator:m});
      }
    }
    const protocol = protocols.has(options.protocol) ? options.protocol : protocols.keys().next().value ?? null;
    const points = Array.from(days.get(protocol) || [], ([date, point]) => {
      let value = point.sum;
      if (point.unknown) value = null;
      else if (metric === 'weight' || point.control) value = point.max;
      else if (metric === 'successRate') value = point.numerator / point.denominator * 100;
      else if (metric === 'speed') value = point.denominator / point.numerator * 3600;
      else if (metric === 'pace') value = point.numerator / point.denominator;
      return {date, value};
    });
    return {blocks:sections.map(s=>({id:s.id,title:s.title})),metrics,metric,protocols:[...protocols.values()],protocol,points};
  }
  h.analytics={week,progress,exerciseOptions};
})();
