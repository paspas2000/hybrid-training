'use strict';

(() => {
  function build(snapshot, asOf, exportedAt) {
    const { weeklyPlan, weeklyStorage, analytics, historyFacts } = Hybrid;
    const { history, plans = [], revision } = snapshot;
    const references = weeklyStorage.activeReferences(snapshot.references);
    const weeks = new Set([weeklyPlan.weekStart(asOf), ...plans.map(plan => plan.weekStart)]);
    const workoutsByWeek = new Map(), factsByWorkout = new Map(), exerciseWorkouts = new Map();
    for (const workout of history) {
      const start = weeklyPlan.weekStart(workout.date);
      weeks.add(start);
      if (!workoutsByWeek.has(start)) workoutsByWeek.set(start, []);
      workoutsByWeek.get(start).push(workout);
      const facts = [...historyFacts.trainingFacts(workout)];
      factsByWorkout.set(workout, facts);
      for (const fact of facts) {
        if (!fact.exerciseId) continue;
        const key = JSON.stringify([fact.block, fact.exerciseId]);
        if (!exerciseWorkouts.has(key)) exerciseWorkouts.set(key, new Set());
        exerciseWorkouts.get(key).add(workout);
      }
    }

    const planExecution = plans.map(plan => ({
      planId: plan.id, weekStart: plan.weekStart,
      revisions: plan.revisions.map(edition => {
        const execution = weeklyPlan.summarize(plan.weekStart, edition, workoutsByWeek.get(plan.weekStart) ?? [], references);
        return {revisionId:edition.id, completedGoals:weeklyPlan.completedGoals(execution.goals), ...execution};
      })
    }));

    const periods = ['rolling28', 'all'];
    const intervalPhases = [...factsByWorkout.values()].flatMap(facts => facts
      .filter(fact => fact.source === 'interval' && fact.phase.kind === 'work' && fact.result.status !== 'open')
      .map(({workoutId, exerciseId, run, phase, result, values, scheduledRestMs, loadKg, status, calculation, estimate, restResult}) => ({
        workoutId, exerciseId, runId:run.id, phaseId:phase.id, round:phase.round,
        workMs:phase.durationMs, restMs:scheduledRestMs, measuredActiveMs:result.durationMs,
        calculatedActiveMs:values.calculatedActiveMs, measuredStatus:result.status, status,
        calculation,
        ...(result.correction ? { correction:result.correction } : {}),
        ...(exerciseId === 'interval-run' ? {mode:'timer',speeds:phase.speeds ?? null,estimate,
          measuredRestMs:restResult?.durationMs ?? 0,completedRounds:values.rounds} : {loadKg, reps:values.reps ?? null})
      })));
    const exercises = [...exerciseWorkouts].map(([key, entries]) => {
      const [block, exerciseId] = JSON.parse(key);
      const workouts = [...entries];
      const options = {block, exerciseId, end:asOf, references, factsByWorkout, allSeries:true};
      const {metrics} = analytics.progress(workouts,{...options,period:'rolling28'});
      return {block,exerciseId, periods:periods.map(period => ({
        period, metrics:metrics.map(metric => {
          const result = analytics.progress(workouts,{...options,period,metric:metric.id});
          return {...metric,start:result.start,end:result.end,series:result.allSeries,unknownAttempts:result.unknownAttempts};
        })
      }))};
    });

    return {
      app:'hybrid-training',kind:'analytics',schemaVersion:1,exportedAt,asOf,sourceRevision:revision,
      basis:{weekStartsOn:'monday',periods,workingVolume:{windowDays:weeklyPlan.windowDays,thresholdRatio:weeklyPlan.thresholdRatio},
        intervalToleranceMs:historyFacts.intervalToleranceMs,
        units:{weight:'kg',distance:'m',workoutDuration:'s',activeDuration:'ms',speed:'km/h',pace:'s/km',completion:'%'}},
      history,plans,references,planExecution,intervalPhases,
      progress:{weeks:[...weeks].sort().map(start =>
        analytics.week(start,workoutsByWeek.get(start) ?? [],plans,references)),exercises}
    };
  }

  Hybrid.analyticsExport = { build };
})();
