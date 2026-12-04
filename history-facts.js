'use strict';

(() => {
  const { sections, model, catalogGroupsForExercise } = Hybrid;

  function groupMembers(workout, group) {
    const members = workout.sections.flatMap((section, index) =>
      section.exercises.map((exercise, position) => ({ exercise, section, index, position }))
    ).filter(item => item.exercise.groupId === group.id);
    const order = group.order || [];
    return members.sort((a, b) => {
      const ai = order.indexOf(a.exercise.id), bi = order.indexOf(b.exercise.id);
      return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi);
    });
  }

  function hasMeasurement(record) {
    return model.keys.some(key =>
      record[key] != null && record[key] !== '' && Number.isFinite(Number(record[key]))
    );
  }

  function hasResult(record) {
    return model.isActual(record) && (
      record.marked || record.attempts?.successful > 0 || record.attempts?.failed > 0 || hasMeasurement(record)
    );
  }

  function lastMeasuredRecord(exercise) {
    return exercise.records.findLast(record => model.isActual(record) && hasMeasurement(record));
  }

  function historyBlockId(workout, id, exercise) {
    if (id === 'strength' || id === 'capacity' && (workout.legacyLayout === 'four' || workout.legacyBlockLayout)) {
      const mapped = catalogGroupsForExercise(exercise?.exerciseId)[0]?.sectionId;
      return (id === 'strength' ? ['lower', 'upper'] : ['capacity', 'anaerobic']).includes(mapped) ? mapped : null;
    }
    return sections.some(section => section.id === id) ? id : null;
  }

  function historyFacts(workout) {
    const ids = new Set(), measured = new Map(), performed = new Set();
    const noteBlock = (id, exercise) => {
      if (id) performed.add(id);
      const mapped = historyBlockId(workout, id, exercise);
      if (mapped) ids.add(mapped);
    };
    for (const section of workout.sections) {
      for (const exercise of section.exercises) {
        if (exercise.records.some(hasResult)) noteBlock(section.id, exercise);
      }
    }
    for (const group of workout.groups || []) {
      if (group.rounds || group.result && hasResult(group.result) || (group.roundResults || []).some(hasResult)) {
        const members = groupMembers(workout, group);
        noteBlock(group.sectionId || members[0]?.section.id);
      }
    }
    for (const [id, timing] of Object.entries(workout.sectionTiming || {})) {
      if (timing.startedAt || !Number.isFinite(timing.elapsedSec)) continue;
      measured.set(id, timing.elapsedSec);
      if (timing.elapsedSec > 0 && Hybrid.timing.countsAsPerformed(workout, id)) noteBlock(id);
    }
    if (workout.intervalVersion === 1 && workout.intervalRuns.some(run =>
      run.results.some((result, index) => run.phases[index].kind === 'work' && result.durationMs > 0))) noteBlock('anaerobic');
    if (workout.runningVersion === 1 && workout.runningRuns.some(run =>
      run.segments.some(segment => segment.durationMs > 0) || run.openElapsedMs > 0)) noteBlock('endurance');
    const overlapping = measured.has('strength') && (measured.has('lower') || measured.has('upper')) ||
      (workout.legacyLayout === 'four' || workout.legacyBlockLayout) && measured.has('capacity') && measured.has('anaerobic');
    const lifecycle = workout.schemaVersion === 3 ? workout.lifecycle : undefined;
    const totalIncomplete = lifecycle?.elapsedIncomplete === true;
    const total = lifecycle ? (totalIncomplete && lifecycle.elapsedMs === 0 ? null : lifecycle.elapsedMs / 1000)
      : !overlapping && measured.size && [...performed].every(id => measured.has(id))
      ? [...measured.values()].reduce((sum, time) => sum + time, 0) : null;
    return { blocks: sections.filter(section => ids.has(section.id)), total, totalIncomplete, measured };
  }

  function onlyUnconfirmedTiming(workout) {
    return workout.lifecycle?.timerVersion === 1 &&
      ['anaerobic', 'endurance'].some(id => workout.sectionTiming?.[id]?.elapsedSec !== undefined) &&
      !historyFacts(workout).blocks.length;
  }

  Hybrid.historyFacts = { onlyUnconfirmedTiming, groupMembers, historyBlockId, historyFacts, lastMeasuredRecord };
})();
