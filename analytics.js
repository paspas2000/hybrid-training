'use strict';
(() => {
  const h = Hybrid, wp = h.weeklyPlan;
  const sections = h.sections;
  const refsFor = (references, date) => new Map((h.weeklyStorage ? h.weeklyStorage.activeReferences(references || []) : references || []).filter(r => r.weekStart === wp.weekStart(date)).map(r => [r.exerciseId,r]));
  const { trainingFacts } = h.historyFacts;

  function exerciseOptions(history, block, end = h.model.today()) {
    const options = new Map();
    const add = (id, name) => options.set(id, h.exerciseDisplayName(id, name));
    for (const workout of history) {
      if (workout.date > end) continue;
      for (const fact of trainingFacts(workout)) {
        if (fact.block === block && fact.exerciseId) add(fact.exerciseId, fact.exercise?.name);
      }
    }
    return Array.from(options, ([id, name]) => ({id, name}));
  }
  function week(start,history,plans=[],references=[]) {
    const end=wp.shiftDay(start,7), completed=history.filter(w=>w.date>=start&&w.date<end);
    const workouts=completed.filter(w=>!h.historyFacts.onlyUnconfirmedTiming(w));
    const plan=wp.approved(plans.find(p=>p.weekStart===start)), refs=refsFor(references,start);
    const calculated=plan ? wp.summarize(start,plan,completed,[...refs.values()]) : null;
    const sessions = calculated?.sessions ?? { target:null, fact:workouts.length, delta:null, percent:null };
    const goals = calculated?.goals ?? [];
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
  const definitions = {
    skill: [
      ['weight','Максимальный успешный вес','кг'], ['successRate','Успешность попыток','%'],
      ['successfulAttempts','Успешные попытки',''], ['failedAttempts','Неудачные попытки',''],
      ['reps','Успешные повторения',''], ['volume','Общий тоннаж','кг','load'],
      ['workingVolume','Рабочий тоннаж 21/80','кг','load']
    ],
    lower: [
      ['weight','Вес при заданных повторениях','кг'], ['reps','Повторения за подход',''],
      ['repsTotal','Объём повторений','','load'], ['sets','Подходы','','load'],
      ['volume','Общий тоннаж','кг','load'], ['workingVolume','Рабочий тоннаж 21/80','кг','load']
    ],
    capacity: [
      ['weight','Записанный вес при заданной дистанции','кг'], ['distance','Дистанция одного подхода','м'],
      ['distanceTotal','Общая дистанция','м','load'], ['distanceByWeight','Дистанция по весам','м','load'],
      ['sets','Подходы','','load']
    ],
    anaerobic: [
      ['activeMs','Активное время','мс'], ['rounds','Завершённые рабочие фазы',''],
      ['restMs','Отдых','мс','load'], ['weight','Нагрузка','кг','load'],
      ['reps','Повторения и контрольные замеры',''], ['workRate','Темп работы','повт./мин']
    ],
    endurance: [
      ['activeMs','Активное время','мс'], ['distance','Дистанция','м'], ['speed','Средняя скорость','км/ч'],
      ['pace','Темп','с/км'], ['weeklyDistance','Недельная дистанция','м','load'],
      ['weeklyActiveMs','Недельное активное время','мс','load']
    ]
  };
  definitions.upper = definitions.lower;

  function range(history, { period, end = h.model.today(), workoutId, weekStart }) {
    if (period === 'workout') {
      const workout = history.find(item => item.id === workoutId);
      return { start: workout?.date ?? null, end: workout?.date ?? null, workouts: workout ? [workout] : [] };
    }
    const start = period === 'rolling28' ? wp.shiftDay(end, -27) :
      period === 'calendarWeek' ? weekStart ?? wp.weekStart(end) : h.simpleStats.startDate(period, end);
    if (period === 'calendarWeek') end = wp.shiftDay(start, 6);
    return { start, end, workouts: history.filter(item => item.date >= start && item.date <= end)
      .sort((a,b) => a.date.localeCompare(b.date) || (a.completedAt ?? '').localeCompare(b.completedAt ?? '')) };
  }

  function runValue(fact, metric) {
    const { activeMs, distanceM } = fact.values;
    switch (metric) {
      case 'weeklyActiveMs':
      case 'activeMs': return activeMs;
      case 'weeklyDistance':
      case 'distance': return distanceM;
      case 'speed': return fact.speed;
      case 'pace': return distanceM > 0 && activeMs !== null ? activeMs / distanceM : null;
      default: return null;
    }
  }

  function journalValue(fact, metric, refs) {
    const { outcome, count, reps, rawWeight, distance, block, values } = fact;
    const attempts = outcome.successful + outcome.failed;
    if (metric === 'successRate') {
      return attempts > 0 && fact.exerciseId !== h.muscleUpId
        ? { value: outcome.successful / attempts * 100, numerator: outcome.successful, denominator: attempts } : null;
    }
    if (metric === 'successfulAttempts' || metric === 'failedAttempts') {
      if (!fact.olympic || attempts === 0) return null;
      return { value: metric === 'successfulAttempts' ? outcome.successful : outcome.failed, observations: attempts };
    }
    if (metric === 'volume' || metric === 'workingVolume') {
      if (!count) return null;
      const qualifies = metric === 'volume' || wp.qualified(fact, refs);
      return { value: values.volume === null || qualifies === null ? null : qualifies ? values.volume : 0 };
    }
    if (block === 'endurance') return { value: runValue(fact, metric) };
    if (block === 'capacity' && metric === 'distance') return { value: distance };
    if (metric === 'distanceTotal' || metric === 'distanceByWeight') return { value: values.distanceM };
    if (metric === 'repsTotal') return { value: values.reps };
    if (metric === 'reps' && ['lower','upper'].includes(block)) return { value: reps };
    if (metric === 'weight') {
      const unloaded = fact.exerciseId === h.muscleUpId && fact.record.bodyweightMode === 'self';
      return { value: count > 0 ? unloaded ? 0 : rawWeight : null,
        observations: fact.olympic ? outcome.successful : 1 };
    }
    if (metric === 'sets' && (reps !== null || distance !== null || rawWeight !== null)) return { value: count };
    if (metric === 'reps') return { value: count > 0 ? values.reps ?? null : null };
    if (metric === 'rounds' || metric === 'activeMs') return { value: values[metric] ?? null };
    return null;
  }

  function profileKey(fact) {
    const p = fact.profile;
    return p ? [p.type, p.weight, p.equipment, p.implements, p.distanceUnit, p.distance, p.time, p.version] : null;
  }

  function intervalSeries(fact, control) {
    const { phase, result, protocol, protocolParts, loadKg, standard, ambiguous, mergedRest, status } = fact;
    // A running protocol is defined by work/rest, independently of planned round count.
    const key = fact.exerciseId === 'interval-run' && !ambiguous
      ? [phase.kind === 'work' ? phase.durationMs : null, fact.scheduledRestMs, standard]
      : [protocol, standard];
    const speeds = phase.speeds;
    if (speeds) key.push(speeds.workSpeedKmh,speeds.restSpeedKmh);
    if (mergedRest) key.push('merged-rest', phase.durationMs);
    const durationMs = result.correction?.durationMs ?? result.durationMs;
    if (control) key.push(phase.round ?? phase.id, durationMs, status, loadKg);
    const seconds = ms => Math.round(ms / 1000) + ' с';
    const parts = fact.exerciseId === 'interval-run' ? [['work', fact.exerciseId, phase.durationMs, fact.scheduledRestMs]] : protocolParts;
    const protocols = new Map(parts.filter(([kind, id]) => kind === 'work' && id === fact.exerciseId)
      .map(([, , work, rest]) => [JSON.stringify([work, rest]), 'работа ' + seconds(work) + ' · отдых ' +
        (typeof rest === 'number' ? seconds(rest) : '—')]));
    const label = 'Интервалы · ' + [...protocols.values()].join(' / ') +
      (speeds ? ' · ' + speeds.workSpeedKmh + ' / ' + speeds.restSpeedKmh + ' км/ч' : '') +
      (mergedRest ? ' · отдых со сменой ' + seconds(phase.durationMs) : '') +
      (control ? ' · раунд ' + (phase.round ?? '—') + ' · ' + seconds(durationMs) +
        (loadKg === null ? '' : ' · ' + loadKg + ' кг') : '');
    return { key, label, comparable: standard !== null && !ambiguous && (fact.exerciseId !== 'interval-run' || fact.scheduledRestMs !== null) &&
      (!control || loadKg !== null || h.recording.defaults[fact.exerciseId]?.weight === 'none'),
      reason: ambiguous ? 'Базовый отдых и смена упражнения неразличимы.' :
        standard === null ? 'Стандарт выполнения не зафиксирован.' : 'Нагрузка интервала не зарегистрирована.' };
  }

  function runningSeries(fact, metric) {
    const { activeMs, distanceM } = fact.values;
    const fixedDistance = metric === 'speed' || metric === 'pace';
    const fixedSpeed = metric === 'distance';
    const fixed = fixedDistance ? distanceM : fixedSpeed ? fact.speed : null;
    const format = fact.exercise?.format ?? null;
    const label = fact.source === 'running' ? 'Бег · дорожка' : ['Журнал', fact.variant, h.formatLabels[format],
      h.recording.equipment[fact.profile?.equipment]].filter(Boolean).join(' · ') + (!fact.variant && !format ? ' · режим не указан' : '');
    const condition = fixedDistance ? ' м' : ' км/ч';
    return { key: ['run',fact.source,fact.mode,format,profileKey(fact),fixed],
      label: fixedDistance || fixedSpeed ? label + ' · ' + (fixed === null ? 'условие не измерено' : fixed + condition) : label,
      comparable: (fixedDistance || fixedSpeed) && fixed !== null && activeMs > 0 &&
        (fact.source === 'running' || Boolean(fact.variant || format)) && !fact.incomplete,
      reason: 'Для сравнения нужны одинаковый режим и измеренная дистанция или скорость.' };
  }

  function progress(history, options = {}) {
    const { block='skill', exerciseId='', period='rolling28', references=[] } = options;
    let metrics = (definitions[block] || []).map(([id,label,unit,kind='result']) => ({id,label,unit,kind}));
    if (exerciseId === 'interval-run') {
      metrics = metrics.filter(item => ['activeMs','rounds'].includes(item.id));
      for (const [id,label,unit,kind='result'] of [
        ['restMs','Восстановление','мс'], ['totalMs','Работа и восстановление','мс'],
        ['distance','Дистанция · оценка','м'], ['workDistanceM','Работа · оценка','м'],
        ['restDistanceM','Восстановление · оценка','м'], ['speed','Средняя скорость · оценка','км/ч'],
        ['reps','Ускорения за тренировку','повт.'], ['weeklyReps','Ускорения за неделю','повт.','load']
      ]) metrics.push({id,label,unit,kind});
      if (!options.metric && history.some(w=>w.sections?.some(s=>s.exercises.some(e=>
          e.exerciseId === exerciseId && e.recording?.type === 'repetitions')))) {
        metrics.unshift(...metrics.splice(-2));
      }
    }
    if (block === 'skill') metrics = h.powerReps(exerciseId)
      ? metrics.filter(item => item.id === 'reps' || item.kind === 'load' ||
          exerciseId === h.explosiveLiftId && item.id === 'weight')
      : metrics.filter(item => item.id !== 'reps');
    const metric = metrics.some(item => item.id === options.metric) ? options.metric : metrics[0]?.id;
    const load = metrics.find(item=>item.id===metric)?.kind === 'load';
    const scope = range(history, { ...options, period });
    const protocols = new Map(), pointsByProtocol = new Map(), unknownAttempts = [];

    function add(fact, series, measurement, { maximum=false, individual=false } = {}) {
      if (!measurement) return;
      const { value, numerator=0, denominator=0 } = measurement;
      const observations = measurement.observations ?? (denominator || 1);
      const key = JSON.stringify(series.key);
      if (!protocols.has(key)) protocols.set(key, { key, label: series.label, comparable: series.comparable !== false,
        reason: series.reason, observations: 0, missing: 0, total: null });
      const summary = protocols.get(key);
      if (value !== null) {
        summary.observations += observations;
        summary.last = value;
        summary.total = (summary.total ?? 0) + value;
      } else summary.missing++;
      if (series.comparable === false) summary.comparable = false;
      if (!options.allSeries && key !== protocols.keys().next().value && key !== options.protocol) return;
      if (!pointsByProtocol.has(key)) pointsByProtocol.set(key,new Map());
      const points = pointsByProtocol.get(key);
      const weekly = metric === 'weeklyReps' || metric === 'weeklyDistance' || metric === 'weeklyActiveMs';
      const date = weekly ? wp.weekStart(fact.date) : fact.date;
      const workoutId = weekly ? undefined : fact.workoutId;
      const sourceId = individual ? fact.sourceId : undefined;
      const identity = JSON.stringify([date,workoutId,sourceId,individual ? fact.exerciseEntryId : undefined]);
      if (!points.has(identity)) points.set(identity,{date,workoutId,sourceId,maximum,
        sum:0,max:-Infinity,numerator:0,denominator:0,observations:0,unknown:0});
      const point = points.get(identity);
      if (fact.source === 'interval' && fact.phase.kind === 'work') {
        if (fact.exerciseId !== 'interval-run') {
          point.loadsKg ??= new Set();
          point.loadsKg.add(fact.loadKg);
        }
        if (fact.calculation !== 'measured') {
          point.adjustments ??= new Set();
          point.adjustments.add(fact.calculation);
        }
        if (metric === 'activeMs') point.measuredActiveMs = (point.measuredActiveMs ?? 0) + fact.result.durationMs;
      }
      if (value === null) { point.unknown++; return; }
      point.sum += value;
      point.max = Math.max(point.max,value);
      point.numerator += numerator;
      point.denominator += denominator;
      point.observations += observations;
    }

    for (const workout of exerciseId ? scope.workouts : []) {
      const facts = (options.factsByWorkout?.get(workout) ?? [...trainingFacts(workout)])
        .filter(fact=>fact.block===block && fact.exerciseId===exerciseId);
      const refs = metric === 'workingVolume' ? refsFor(references,workout.date) : null;
      const intervalFacts = facts.filter(fact=>fact.source==='interval');
      for (const fact of facts) {
        if (block === 'endurance') {
          add(fact,runningSeries(fact,metric),{value:runValue(fact,metric)},
            {individual:metric!=='weeklyDistance' && metric!=='weeklyActiveMs'});
          continue;
        }
        if (exerciseId === 'interval-run') {
          if (fact.mode === 'sprints' && ['reps','weeklyReps'].includes(metric) && fact.values.reps != null)
            add(fact,{key:['sprints'],label:'Ускорения'},{value:fact.values.reps});
          if (!fact.estimate || fact.result.status === 'open') continue;
          const estimate = fact.estimate;
          const value = metric === 'rounds' ? fact.values.rounds : estimate[metric === 'distance' ? 'distanceM' : metric];
          if (value != null) add(fact,intervalSeries(fact,false),metric === 'speed'
            ? {value,numerator:estimate.distanceM * 3600,denominator:estimate.totalMs,observations:1} : {value});
          continue;
        }
        if (fact.source === 'interval') {
          const { phase,result,values,loadKg } = fact;
          if (result.status === 'open') continue;
          const work = phase.kind === 'work', control = metric === 'workRate';
          const durationMs = result.correction?.durationMs ?? result.durationMs;
          if (control && (!work || values.reps == null)) continue;
          const value = { activeMs:work?values.calculatedActiveMs:null, restMs:phase.kind==='rest'?result.durationMs:null,
            rounds:work?values.rounds:null, reps:values.reps??null, weight:work&&durationMs>0?loadKg:null,
            workRate:control && durationMs>0 ? values.reps / (durationMs / 60000) : null }[metric];
          if (value == null) continue;
          add(fact,intervalSeries(fact,control),{value},{maximum:metric==='weight'||control,individual:control});
          continue;
        }
        const { exercise,rawWeight,reps,distance,record,body } = fact;
        const mode = fact.bodyweightMode;
        const basis = body ? (mode === 'unknown' ? 'режим отягощения не указан' : 'свой вес: ' + mode) : h.recording.basisLabel(fact.basis);
        const strength = block === 'lower' || block === 'upper';
        const byWeight = metric === 'successRate' || metric === 'distanceByWeight' ||
          block === 'capacity' && metric === 'distance' || (strength || h.powerReps(exerciseId)) && metric === 'reps';
        const fixed = byWeight ? mode === 'self' ? 0 : rawWeight :
          metric === 'weight' && strength ? reps : metric === 'weight' && block === 'capacity' ? distance : undefined;
        const fixedUnit = byWeight ? ' кг' : strength ? ' повт.' : ' м';
        const profile = profileKey(fact);
        const basisKnown = body ? mode === 'self' || mode === 'weighted' && rawWeight !== null : Boolean(fact.basis);
        const series = { key: ['journal',exercise.variant??'',exercise.format??'',profile,fact.basis,mode,fixed],
          label: [exercise.variant||'Без варианта',exercise.format||'Формат не указан',basis,
            exerciseId === 'trap-bar-farmer-carry' ? null : h.recording.equipment[fact.profile?.equipment], fixed !== undefined ? fixed===null?'условие не измерено':fixed+fixedUnit : ''].filter(Boolean).join(' · '),
          comparable: fixed !== null && basisKnown && (block!=='capacity'||Number.isInteger(fact.implements)),
          reason: 'Для сравнения нужны одинаковые условия и измеренный вес или дистанция.' };
        if (block === 'anaerobic') {
          if (fact.linked) continue; // Measurements on a known phase are included above.
          const note = /^Контрольный замер · раунд (\d+)$/.exec(record.note || '');
          const candidates = note && intervalFacts.filter(item=>item.phase.kind==='work' && item.phase.round===Number(note[1]));
          const linked = candidates?.length===1 ? candidates[0] : null;
          if (linked && metric==='reps') {
            if (fact.values.reps == null) continue;
            const source = intervalSeries(linked,true);
            add(fact,{...source,key:[source.key,profile,exercise.variant??'',fact.basis],
              comparable:false, reason:'Связь старого замера с фазой не подтверждена.'},
              {value:fact.values.reps},
              {maximum:true,individual:true});
            continue;
          }
          if (metric==='workRate') continue;
          series.key.push(note ? [fact.workoutId,fact.sourceId] : 'manual');
          series.label = 'Журнал · ' + (note ? 'связь не определена · ' : '') + series.label;
          series.comparable = false;
          series.reason = 'Для прямого сравнения нужна подтверждённая связь с одинаковым протоколом.';
        }
        const measurement = journalValue(fact,metric,refs);
        if (block==='skill' && fact.olympic && fact.outcome.successful + fact.outcome.failed === 0 && rawWeight!==null) {
          unknownAttempts.push({date:fact.date,weight:rawWeight,workoutId:fact.workoutId});
        }
        // Keep unknown measurements in series where they are material, without
        // selecting an empty weighted series ahead of observed successful lifts.
        if (measurement?.value === null && !['volume','workingVolume','distance','distanceTotal','distanceByWeight','repsTotal'].includes(metric)) continue;
        add(fact,series,measurement,{maximum:metric==='weight'||metric==='reps'&&!(block==='skill'&&h.powerReps(exerciseId)),individual:block==='capacity'&&metric==='distance'});
      }
    }
    const protocol = protocols.has(options.protocol) ? options.protocol : protocols.keys().next().value ?? null;
    const seriesPoints = key => Array.from(pointsByProtocol.get(key)?.values() ?? [], point => {
      const value = !point.observations || ['volume','workingVolume'].includes(metric) && point.unknown ? null :
        metric==='speed' && point.denominator ? point.numerator / point.denominator :
        metric==='successRate' ? point.numerator / point.denominator * 100 : point.maximum ? point.max : point.sum;
      return { date:point.date,value,workoutId:point.workoutId,sourceId:point.sourceId,observations:point.observations,
        ...(point.loadsKg ? { loadsKg:[...point.loadsKg] } : {}),
        ...(point.adjustments ? { adjustments:[...point.adjustments] } : {}),
        ...(point.measuredActiveMs !== undefined ? { measuredActiveMs:point.measuredActiveMs } : {}),
        incomplete:point.unknown>0,...(metric==='successRate' ? { successful:point.numerator,failed:point.denominator-point.numerator } : {}) };
    });
    const points = seriesPoints(protocol);
    const series = protocols.get(protocol);
    const enough = points.filter(point=>point.value!==null).length > 1;
    const allSeries = options.allSeries ? [...protocols.values()].map(item => ({ ...item, points:seriesPoints(item.key) })) : [];
    return { metrics,metric,load,unknownAttempts,selectedSeries:series,protocols:[...protocols.values()],protocol,points,allSeries,
      start:scope.start,end:scope.end,observations:series?.observations??0,
      comparable:!load&&Boolean(series?.comparable)&&enough,
      reason:load?'Показатель тренировочной нагрузки.':!series?'Нет зарегистрированных измерений.':
        !series.comparable?series.reason:!enough?'Для сравнения нужно больше одного сопоставимого результата.':'' };
  }

  function blockOverview(history, options) {
    const { workouts } = range(history,options);
    const byExercise = new Map(), factsByWorkout = new Map();
    for (const workout of workouts) {
      const facts = [...trainingFacts(workout)].filter(fact=>fact.block===options.block && fact.exerciseId);
      factsByWorkout.set(workout,facts);
      for (const fact of facts) {
        if (!byExercise.has(fact.exerciseId)) byExercise.set(fact.exerciseId,new Set());
        byExercise.get(fact.exerciseId).add(workout);
      }
    }
    return [...byExercise].map(([exerciseId,rows])=>{
      const result = progress([...rows],{...options,exerciseId,factsByWorkout,allSeries:true});
      return { exerciseId, metric:result.metrics.find(item=>item.id===result.metric), series:result.allSeries.map(series=>({...series,last:series.points.findLast(point=>point.value!==null)?.value})) };
    });
  }

  h.analytics = { week, progress, exerciseOptions, blockOverview };
})();
