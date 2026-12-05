'use strict';
window.Hybrid = {
  sections: [
    { id: 'skill', number: '01', title: 'Навык / мощность', subtitle: 'Техника. Скорость. Взрывное усилие.', exercises: [
      ['broad-jump', 'Прыжок в длину с места'], ['sprint', 'Спринт'], ['kb-snatch', 'Рывок гири'],
      ['clean', 'Взятие штанги на грудь'], ['handstand', 'Стойка на руках'], ['medball', 'Броски медбола'],
      ['barbell-snatch', 'Рывок штанги'], ['barbell-jerk', 'Толчок штанги от груди'],
      ['clean-and-jerk', 'Взятие и толчок штанги'], ['kb-clean', 'Взятие гири на грудь'],
      ['kb-jerk', 'Толчок гири'], ['push-press', 'Пуш-пресс']
,
      ["single-leg-hop","Прыжки на одной ноге"], ["direction-jump","Прыжки со сменой направления"], ["explosive-pushup","Взрывные отжимания"], ["pogo-jump","Подскоки"], ["jump-lunge","Прыжковые выпады"], ["skips","Подскоки с продвижением (скипы)"]
    ]},
    { id: 'strength', number: '02', title: 'Сила', subtitle: 'Контролируемая работа с сопротивлением.', exercises: [
      ['squat', 'Приседания со штангой'], ['deadlift', 'Становая тяга'], ['bench', 'Жим лёжа'],
      ['press', 'Жим стоя'], ['pullup', 'Подтягивания'], ['dip', 'Отжимания на брусьях'],
      ['row', 'Тяга в наклоне'], ['lunge', 'Выпады'], ['pushup', 'Отжимания'],
      ['romanian-deadlift', 'Румынская тяга'], ['bulgarian-split-squat', 'Болгарские сплит-приседания'],
      ['lat-pulldown', 'Тяга вертикального блока'], ['seated-row', 'Тяга горизонтального блока'],
      ['hip-thrust', 'Ягодичный мост со штангой']
,
      ["front-squat","Фронтальный присед"], ["back-extension","Гиперэкстензия"], ["neck-work","Упражнения для мышц шеи"]
    ]},
    { id: 'capacity', number: '03', title: 'Работоспособность / прикладная сила', subtitle: 'Повторные усилия. Удержание. Перемещение.', exercises: [
      ['jump', 'Прыжки на тумбу'], ['farmer', 'Фермерская прогулка'], ['sled-push', 'Толкание саней'],
      ['sled-pull', 'Тяга саней'], ['sandbag', 'Перенос мешка'], ['burpee', 'Бёрпи'],
      ['kb-swing', 'Махи гирей'], ['stepup', 'Зашагивания на тумбу'], ['ruck', 'Ходьба с рюкзаком'],
      ['kb-goblet-squat', 'Приседания с гирей'], ['sandbag-shoulder', 'Подъём мешка на плечо'],
      ['loaded-hold', 'Удержание груза'], ['overhead-carry', 'Перенос груза над головой'],
      ['battle-ropes', 'Работа с канатами']
,
      ["shoulder-carry","Перенос груза на плече"], ["front-carry","Перенос груза перед собой"], ["kb-long-cycle","Гиревой длинный цикл"]
    ]},
    { id: 'endurance', number: '04', title: 'Выносливость', subtitle: 'Продолжительная и интервальная циклическая работа.', exercises: [
      ['run', 'Бег'], ['bike', 'Велосипед'], ['rowing', 'Гребля'], ['swim', 'Плавание'],
      ['walk', 'Ходьба'], ['ski', 'SkiErg'], ['airbike', 'AirBike'], ['jump-rope', 'Скакалка'],
      ['elliptical', 'Эллиптический тренажёр'], ['xc-ski', 'Лыжные гонки'], ['stair-climber', 'Степпер']
    ]}
  ],
  retiredIds: ['circuit'],
  bodyweightIds: ['pullup', 'dip', 'pushup'],
  equipmentLabels: [['all', 'Любой инвентарь'], ['bodyweight', 'Без снаряда'], ['barbell', 'Штанга'], ['kettlebell', 'Гиря'], ['load', 'Грузы / гантели'], ['machine', 'Тренажёр'], ['sandbag', 'Мешок / сани'], ['other', 'Другое']],
  equipment: {
    'broad-jump':'bodyweight',sprint:'bodyweight','kb-snatch':'kettlebell',clean:'barbell',handstand:'bodyweight',medball:'other',
    'barbell-snatch':'barbell','barbell-jerk':'barbell','clean-and-jerk':'barbell','kb-clean':'kettlebell','kb-jerk':'kettlebell','push-press':'barbell',
    squat:'barbell',deadlift:'barbell',bench:'barbell',press:'barbell',pullup:'bodyweight',dip:'bodyweight',row:'barbell',pushup:'bodyweight',
    'romanian-deadlift':'barbell','lat-pulldown':'machine','seated-row':'machine','hip-thrust':'barbell',
    jump:'bodyweight',farmer:'load','sled-push':'sandbag','sled-pull':'sandbag',sandbag:'sandbag',burpee:'bodyweight','kb-swing':'kettlebell',
    stepup:'bodyweight',ruck:'load','kb-goblet-squat':'kettlebell','sandbag-shoulder':'sandbag','loaded-hold':'load','overhead-carry':'load','battle-ropes':'other',
    run:'bodyweight',bike:'other',rowing:'machine',swim:'other',walk:'bodyweight',ski:'machine',airbike:'machine','jump-rope':'other',
    elliptical:'machine','xc-ski':'other','stair-climber':'machine'
  },
  traitLabels: {
    areas: { upper: 'верх', lower: 'низ', full: 'всё тело' },
    patterns: { olympic: 'тяжелоатлетическое движение', jump: 'прыжок', sprint: 'спринт', squat: 'приседание', hinge: 'тяга / сгибание в тазу', horizontalPress: 'горизонтальный жим', verticalPress: 'вертикальный жим', horizontalPull: 'горизонтальная тяга', verticalPull: 'вертикальная тяга', carry: 'перенос', hold: 'удержание', locomotion: 'локомоция', cyclic: 'циклическая работа' },
    muscles: { quads: 'квадрицепсы', glutes: 'ягодицы', hamstrings: 'задняя поверхность бедра', calves: 'икры', chest: 'грудь', back: 'спина', lats: 'широчайшие', shoulders: 'плечи', arms: 'руки', core: 'кор', grip: 'хват' }
  },
  // Характеристики дополняют блоки библиотеки и нужны только для обзора статистики.
  exerciseTraits: {
    'broad-jump':{area:'lower',patterns:['jump'],muscles:['quads','glutes','calves','core']},sprint:{area:'lower',patterns:['sprint','locomotion'],muscles:['quads','glutes','hamstrings','calves','core']},'kb-snatch':{area:'full',patterns:['hinge','verticalPress'],muscles:['glutes','hamstrings','back','shoulders','core','grip']},clean:{area:'full',patterns:['olympic','hinge','squat'],muscles:['quads','glutes','hamstrings','back','shoulders','core']},handstand:{area:'upper',patterns:['hold','verticalPress'],muscles:['shoulders','arms','core']},medball:{area:'full',patterns:['horizontalPress'],muscles:['chest','shoulders','arms','core']},'barbell-snatch':{area:'full',patterns:['olympic','hinge','squat'],muscles:['quads','glutes','hamstrings','back','shoulders','core']},'barbell-jerk':{area:'full',patterns:['olympic','verticalPress'],muscles:['quads','glutes','shoulders','arms','core']},'clean-and-jerk':{area:'full',patterns:['olympic','hinge','squat','verticalPress'],muscles:['quads','glutes','hamstrings','back','shoulders','core']},'kb-clean':{area:'full',patterns:['hinge'],muscles:['glutes','hamstrings','back','shoulders','core','grip']},'kb-jerk':{area:'full',patterns:['verticalPress'],muscles:['quads','glutes','shoulders','arms','core']},'push-press':{area:'full',patterns:['verticalPress'],muscles:['quads','glutes','shoulders','arms','core']},
    squat:{area:'lower',patterns:['squat'],muscles:['quads','glutes','core']},deadlift:{area:'lower',patterns:['hinge'],muscles:['glutes','hamstrings','back','core','grip']},bench:{area:'upper',patterns:['horizontalPress'],muscles:['chest','shoulders','arms']},press:{area:'upper',patterns:['verticalPress'],muscles:['shoulders','arms','core']},pullup:{area:'upper',patterns:['verticalPull'],muscles:['lats','back','arms','core']},dip:{area:'upper',patterns:['verticalPress'],muscles:['chest','shoulders','arms']},row:{area:'upper',patterns:['horizontalPull'],muscles:['back','lats','arms','core']},lunge:{area:'lower',patterns:['squat'],muscles:['quads','glutes','hamstrings','core']},pushup:{area:'upper',patterns:['horizontalPress'],muscles:['chest','shoulders','arms','core']},'romanian-deadlift':{area:'lower',patterns:['hinge'],muscles:['glutes','hamstrings','back','core','grip']},'bulgarian-split-squat':{area:'lower',patterns:['squat'],muscles:['quads','glutes','hamstrings','core']},'lat-pulldown':{area:'upper',patterns:['verticalPull'],muscles:['lats','back','arms']},'seated-row':{area:'upper',patterns:['horizontalPull'],muscles:['back','lats','arms']},'hip-thrust':{area:'lower',patterns:['hinge'],muscles:['glutes','hamstrings','core']},
    jump:{area:'lower',patterns:['squat','jump'],muscles:['quads','glutes','calves','core']},farmer:{area:'full',patterns:['carry'],muscles:['quads','glutes','back','core','grip']},'sled-push':{area:'full',patterns:['locomotion'],muscles:['quads','glutes','calves','shoulders','core']},'sled-pull':{area:'full',patterns:['locomotion','horizontalPull'],muscles:['quads','glutes','back','arms','core']},sandbag:{area:'full',patterns:['carry'],muscles:['quads','glutes','back','core','grip']},burpee:{area:'full',patterns:['squat','horizontalPress'],muscles:['quads','glutes','chest','shoulders','arms','core']},'kb-swing':{area:'full',patterns:['hinge'],muscles:['glutes','hamstrings','back','shoulders','core','grip']},stepup:{area:'lower',patterns:['squat'],muscles:['quads','glutes','calves','core']},ruck:{area:'lower',patterns:['locomotion','carry'],muscles:['quads','glutes','calves','back','core']},'kb-goblet-squat':{area:'lower',patterns:['squat'],muscles:['quads','glutes','core','grip']},'sandbag-shoulder':{area:'full',patterns:['hinge','carry'],muscles:['quads','glutes','hamstrings','back','shoulders','core','grip']},'loaded-hold':{area:'full',patterns:['hold'],muscles:['shoulders','back','core','grip']},'overhead-carry':{area:'full',patterns:['carry'],muscles:['shoulders','back','core','grip']},'battle-ropes':{area:'upper',patterns:['cyclic'],muscles:['shoulders','arms','core']},
    run:{area:'lower',patterns:['locomotion','cyclic'],muscles:['quads','glutes','hamstrings','calves','core']},bike:{area:'lower',patterns:['cyclic'],muscles:['quads','glutes','hamstrings','calves']},rowing:{area:'full',patterns:['cyclic','hinge'],muscles:['quads','glutes','hamstrings','back','arms','core']},swim:{area:'full',patterns:['cyclic'],muscles:['shoulders','back','chest','core']},walk:{area:'lower',patterns:['locomotion','cyclic'],muscles:['quads','glutes','calves','core']},ski:{area:'full',patterns:['cyclic'],muscles:['quads','glutes','back','arms','core']},airbike:{area:'full',patterns:['cyclic'],muscles:['quads','glutes','shoulders','arms','core']},'jump-rope':{area:'lower',patterns:['cyclic','jump'],muscles:['calves','quads','glutes','core']},elliptical:{area:'lower',patterns:['cyclic'],muscles:['quads','glutes','hamstrings','calves']},'xc-ski':{area:'full',patterns:['locomotion','cyclic'],muscles:['quads','glutes','back','arms','core']},'stair-climber':{area:'lower',patterns:['cyclic','squat'],muscles:['quads','glutes','calves','core']}
  },
  // Legacy field defaults remain available when editing older records.
  presets: {
    'broad-jump': ['distanceM', 'reps'], sprint: ['durationSec', 'distanceM'],
    handstand: ['durationSec'], medball: ['weightKg', 'reps'],
    jump: ['reps'],
    pullup: ['reps', 'addedWeightKg'], dip: ['reps', 'addedWeightKg'], pushup: ['reps'],
    farmer: ['weightKg', 'distanceM'], sandbag: ['weightKg', 'distanceM'],
    'sled-push': ['weightKg', 'distanceM'], 'sled-pull': ['weightKg', 'distanceM'],
    ruck: ['weightKg', 'durationSec', 'distanceM'],
    'loaded-hold': ['weightKg', 'durationSec'], 'overhead-carry': ['weightKg', 'distanceM'],
    burpee: ['reps', 'durationSec'], stepup: ['reps', 'weightKg'],
    'battle-ropes': ['durationSec', 'reps'],
    run: ['durationSec', 'distanceM'], bike: ['durationSec', 'distanceM'],
    rowing: ['durationSec', 'distanceM'], swim: ['durationSec', 'distanceM'],
    walk: ['durationSec', 'distanceM'], ski: ['durationSec', 'distanceM'],
    airbike: ['durationSec', 'distanceM'], 'jump-rope': ['durationSec', 'reps'],
    elliptical: ['durationSec', 'distanceM'], 'xc-ski': ['durationSec', 'distanceM'],
    'stair-climber': ['durationSec', 'reps']
  }
};

// Library metadata never rewrites saved workout IDs or results.
(() => {
 const h=window.Hybrid;
 h.libraryStatus={};
 const additional=new Set(['skips','handstand','medball','kb-clean','lat-pulldown','seated-row','hip-thrust','jump','stepup','ruck','kb-goblet-squat','sandbag-shoulder','overhead-carry','battle-ropes','walk','ski','airbike','elliptical','xc-ski','stair-climber']);
 h.sections.forEach(s=>s.exercises.forEach(([id])=>h.libraryStatus[id]=additional.has(id)?'additional':'main'));
 h.defaultVariants={lunge:['На месте','В ходьбе','Назад'],bench:['Со штангой','С гантелями','На наклонной скамье'],'explosive-pushup':['С отрывом рук','С хлопком','С перемещением к цели'],'single-leg-hop':['На месте','С продвижением'],'direction-jump':['В стороны','К заданной цели'],'broad-jump':['Одиночный прыжок','С последующим вертикальным прыжком'],'jump-rope':['На двух ногах','На одной ноге'],pullup:['Прямой хват','Обратный хват','Нейтральный хват'],row:['Со штангой','С гантелью','С опорой грудью'],'barbell-snatch':['С пола','С виса'],clean:['С пола','С виса'],run:['Непрерывно','Интервалы']};
 Object.assign(h.equipment,{skips:'bodyweight','single-leg-hop':'bodyweight','direction-jump':'bodyweight','explosive-pushup':'bodyweight','pogo-jump':'bodyweight','jump-lunge':'bodyweight','front-squat':'barbell','back-extension':'bodyweight','neck-work':'other','shoulder-carry':'load','front-carry':'load','kb-long-cycle':'kettlebell','bulgarian-split-squat':'load',lunge:'load'});
 Object.assign(h.presets,{skips:['distanceM','reps'],'single-leg-hop':['reps','distanceM'],'direction-jump':['reps'],'explosive-pushup':['reps'],'pogo-jump':['reps'],'jump-lunge':['reps'],'back-extension':['reps','weightKg'],'neck-work':['reps'],'shoulder-carry':['weightKg','distanceM'],'front-carry':['weightKg','distanceM'],'kb-long-cycle':['weightKg','durationSec','reps']});
 const traits=(area,patterns,muscles)=>({area,patterns,muscles});
 for(const id of ['single-leg-hop','direction-jump','pogo-jump','jump-lunge'])h.exerciseTraits[id]=traits('lower',['jump'],['quads','glutes','calves','core']);
 h.exerciseTraits.skips=traits('full',['jump','locomotion'],['quads','glutes','calves','core']);
 h.exerciseTraits['explosive-pushup']=traits('upper',['horizontalPress'],['chest','shoulders','arms','core']);
 h.exerciseTraits['front-squat']=traits('lower',['squat'],['quads','glutes','core']);
 h.exerciseTraits['back-extension']=traits('lower',['hinge'],['glutes','hamstrings','back']);
 h.traitLabels.patterns.neck='движения шеи';h.traitLabels.muscles.neck='мышцы шеи';
 h.exerciseTraits['neck-work']=traits('upper',['neck'],['neck']);
 for(const id of ['shoulder-carry','front-carry'])h.exerciseTraits[id]=traits('full',['carry'],['back','core','grip','quads','glutes']);
 h.exerciseTraits['kb-long-cycle']=traits('full',['hinge','verticalPress','cyclic'],['quads','glutes','back','shoulders','arms','core','grip']);
 h.traitLabels.qualities={maxStrength:'Максимальная сила',relativeStrength:'Относительная сила',power:'Взрывная мощность',reactivity:'Реактивность',speed:'Максимальная скорость',coordination:'Координация',strengthEndurance:'Силовая работоспособность',aerobic:'Аэробная выносливость',anaerobic:'Анаэробная работоспособность'};
 // Qualities describe typical use, not the measured intensity of a record.
 h.exerciseQualities={};
 const assign=(ids,primary,secondary=[])=>ids.split(' ').forEach(id=>h.exerciseQualities[id]={primary,secondary});
 assign('barbell-snatch clean barbell-jerk clean-and-jerk kb-snatch kb-clean kb-jerk push-press medball explosive-pushup broad-jump','power'.split(' '),['coordination']);
 assign('pogo-jump',['reactivity'],['coordination']);
 assign('single-leg-hop jump-lunge',['power'],['coordination']);
 assign('direction-jump',['coordination'],['power']);
 assign('skips',['coordination'],['reactivity']);assign('sprint',['speed'],['power']);assign('handstand',['coordination'],['relativeStrength']);
 assign(h.sections.find(s=>s.id==='strength').exercises.map(([id])=>id).join(' '),['maxStrength'],['strengthEndurance']);
 assign('pullup dip pushup',['relativeStrength'],['maxStrength']);
 assign(h.sections.find(s=>s.id==='capacity').exercises.map(([id])=>id).join(' '),['strengthEndurance'],['anaerobic']);
 assign('jump',['power'],['coordination']);
 assign(h.sections.find(s=>s.id==='endurance').exercises.map(([id])=>id).join(' '),['aerobic'],['anaerobic']);
})();

// Revision before personalization: explicit directions, stable independent IDs.
(() => {
 const h=window.Hybrid;
 const add=(section,id,name,equipment,traits,qualities,fields)=>{
   h.sections.find(s=>s.id===section).exercises.push([id,name]);h.equipment[id]=equipment;
   h.exerciseTraits[id]=traits;h.exerciseQualities[id]=qualities;h.presets[id]=fields;
 };
 add('strength','zercher-squat','Присед Зерхера','barbell',{area:'lower',patterns:['squat','hold'],muscles:['quads','glutes','back','core','arms']},{primary:['maxStrength'],secondary:['strengthEndurance']},['weightKg','reps']);
 add('strength','dumbbell-row','Тяга гантели','load',{area:'upper',patterns:['horizontalPull'],muscles:['back','lats','arms','core']},{primary:['maxStrength'],secondary:['strengthEndurance']},['weightKg','reps']);
 add('skill','vertical-jump','Вертикальный прыжок','bodyweight',{area:'lower',patterns:['jump'],muscles:['quads','glutes','calves','core']},{primary:['power'],secondary:['coordination']},['reps','distanceM']);
 h.directionLabels={olympic:'Тяжелоатлетическая мощность',kettlebellPower:'Гиревой навык и мощность',jumpPower:'Прыжковая мощность',reactivity:'Реактивность',speed:'Максимальная скорость',upperPower:'Взрывная сила верха',coordination:'Координация',squat:'Приседание',hinge:'Тазовый шарнир',unilateral:'Односторонняя сила ног',verticalPull:'Вертикальная тяга',horizontalPull:'Горизонтальная тяга',press:'Жим',neck:'Сила шеи',handCarry:'Перенос в руках',awkwardCarry:'Неудобный груз',repeatedStrength:'Повторная силовая работа',longCycle:'Продолжительная комплексная работа',hold:'Удержание',cyclic:'Циклическая выносливость'};
 const directions={};
 const group=(direction,ids)=>ids.split(' ').forEach(id=>directions[id]=direction);
 group('olympic','barbell-snatch barbell-jerk clean clean-and-jerk');group('kettlebellPower','kb-snatch kb-jerk kb-clean');
 group('jumpPower','broad-jump vertical-jump jump jump-lunge');group('reactivity','pogo-jump single-leg-hop');group('speed','sprint');group('upperPower','explosive-pushup medball push-press');group('coordination','handstand direction-jump skips');
 group('squat','squat front-squat zercher-squat kb-goblet-squat');group('hinge','deadlift romanian-deadlift back-extension hip-thrust');group('unilateral','lunge bulgarian-split-squat stepup');group('verticalPull','pullup lat-pulldown');group('horizontalPull','row dumbbell-row seated-row');group('press','press dip bench pushup');group('neck','neck-work');
 group('handCarry','farmer');group('awkwardCarry','sandbag shoulder-carry front-carry sandbag-shoulder overhead-carry ruck');group('repeatedStrength','kb-swing burpee sled-push sled-pull battle-ropes');group('longCycle','kb-long-cycle');group('hold','loaded-hold');
 group('cyclic',h.sections.find(s=>s.id==='endurance').exercises.map(([id])=>id).join(' '));
 const main=new Set('barbell-snatch barbell-jerk kb-snatch kb-jerk broad-jump pogo-jump sprint explosive-pushup squat front-squat zercher-squat romanian-deadlift lunge pullup dumbbell-row press dip bench farmer sandbag kb-swing kb-long-cycle run rowing bike'.split(' '));
 h.defaultVariants.farmer=['В двух руках','В одной руке'];h.defaultVariants.sandbag=['Перед собой','На плече'];h.defaultVariants['kb-snatch']=['С одной гирей','С двумя гирями'];h.defaultVariants['kb-jerk']=['С одной гирей','С двумя гирями'];
 h.defaultVariants['dumbbell-row']=['С опорой рукой','С опорой грудью'];h.defaultVariants['vertical-jump']=['С места','С разбега'];
 h.formatLabels={sets:'Подходы',continuous:'Непрерывная работа',intervals:'Интервалы',circuit:'В составе комплекса'};
 h.exerciseProfiles={};
 for(const section of h.sections)for(const [id,name] of section.exercises){
   const t=h.exerciseTraits[id],q=h.exerciseQualities[id];
   h.libraryStatus[id]=main.has(id)?'main':'additional';
   h.exerciseProfiles[id]={id,name,sectionId:section.id,direction:directions[id],areas:t.area==='full'?['upper','lower']: [t.area],area:t.area,patterns:[...t.patterns],muscles:[...t.muscles],primaryQualities:[...q.primary],secondaryQualities:[...q.secondary],fields:[...(h.presets[id]||['weightKg','reps'])],formats:['sets','continuous','intervals','circuit'],equipment:[h.equipment[id]],status:h.libraryStatus[id]};
 }
 // Holding a bar in a squat does not count as carrying a load.
})();

// Catalogue folders organize selection; exercise IDs and saved results stay independent.
(() => {
 const h=window.Hybrid;
 const add=(id,name,equipment,pattern,fields=['weightKg','reps'],bodyweight=false)=>{
  h.sections.find(s=>s.id==='strength').exercises.push([id,name]);h.equipment[id]=equipment;h.presets[id]=fields;
  const traits={area:pattern==='squat'?'lower':'upper',patterns:[pattern],muscles:pattern==='squat'?['quads','glutes','core']:pattern==='horizontalPull'?['back','lats','arms','core']:['shoulders','arms','core']};
  h.exerciseTraits[id]=traits;h.exerciseQualities[id]={primary:['maxStrength'],secondary:['strengthEndurance']};
  h.exerciseProfiles[id]={id,name,sectionId:'strength',direction:pattern==='horizontalPull'?'horizontalPull':pattern==='squat'?'squat':'press',...traits,areas:[traits.area],primaryQualities:['maxStrength'],secondaryQualities:['strengthEndurance'],fields,formats:['sets','continuous','intervals','circuit'],equipment:[equipment],status:'main'};
  if(bodyweight)h.bodyweightIds.push(id);
 };
 add('kb-row','Тяга гири','kettlebell','horizontalPull');add('kb-press','Жим гири стоя','kettlebell','verticalPress');add('bodyweight-squat','Приседания с собственным весом','bodyweight','squat',['reps'],true);
 const folder=(id,title,sectionId,exerciseIds)=>({id,title,sectionId,exerciseIds});
 h.catalogGroups=[
  folder('snatch','Рывок штанги','skill',['barbell-snatch']),
  folder('clean','Взятие на грудь','skill',['clean']),
  folder('jerk','Толчок штанги','skill',['clean-and-jerk','barbell-jerk','push-press']),
  folder('kettlebell-power','Рывок и толчок гири','skill',['kb-snatch','kb-jerk']),
  folder('jumps','Прыжки','skill',['vertical-jump','broad-jump','jump']),
  folder('throws','Броски медбола','skill',['medball']),
  folder('squats','Приседания','strength',['squat','front-squat','zercher-squat','bulgarian-split-squat','kb-goblet-squat']),
  folder('deadlifts','Становые тяги','strength',['deadlift','romanian-deadlift']),
  folder('standing-press','Жим стоя','strength',['press','kb-press']),
  folder('bench-dips','Жим лёжа и брусья','strength',['bench','dip']),
  folder('pullups','Подтягивания','strength',['pullup']),
  folder('rows','Горизонтальная тяга','strength',['dumbbell-row','kb-row']),
  folder('swings','Махи гирей','capacity',['kb-swing']),
  folder('kettlebell-cycles','Гиревые циклические движения','capacity',['kb-snatch','kb-jerk','kb-long-cycle']),
  folder('carries-holds','Переносы и удержания','capacity',['farmer','sandbag','shoulder-carry','front-carry','overhead-carry','loaded-hold']),
  folder('sleds','Сани','capacity',['sled-push','sled-pull']),
  folder('calisthenics','Калистеника и работа ног','capacity',['pushup','pullup','bodyweight-squat','lunge','stepup','kb-goblet-squat']),
  folder('running','Бег','endurance',['run']),
  folder('rope','Скакалка','endurance',['jump-rope']),
  folder('rowing','Гребля','endurance',['rowing']),
  folder('cycling','Велотренажёр','endurance',['bike','airbike'])
 ];
 h.sections.find(s=>s.id==='skill').title='Мощность';h.sections.find(s=>s.id==='capacity').title='Работоспособность';
 const included=new Set(h.catalogGroups.flatMap(g=>g.exerciseIds));
 for(const [id,profile] of Object.entries(h.exerciseProfiles)){const status=included.has(id)?'main':'hidden';h.libraryStatus[id]=status;profile.status=status;}
 h.personalLibrary=Object.fromEntries(h.sections.map(s=>[s.id,{main:[...new Set(h.catalogGroups.filter(g=>g.sectionId===s.id).flatMap(g=>g.exerciseIds))],additional:[]}])) ;
 h.catalogGroupsForExercise=id=>h.catalogGroups.filter(group=>group.exerciseIds.includes(id));
 h.personalSectionFor=(id,selected=null)=>selected&&h.sections.some(s=>s.id===selected)?selected:h.catalogGroupsForExercise(id)[0]?.sectionId||h.exerciseProfiles[id]?.sectionId||'strength';
 h.defaultVariants.deadlift=['Классическая','Сумо'];h.defaultVariants['clean-and-jerk']=['Полный цикл'];
 h.defaultVariants['barbell-snatch']=['Полный, с пола','Силовой, с пола','Полный, с виса','Силовой, с виса'];h.defaultVariants.clean=[...h.defaultVariants['barbell-snatch']];
 h.defaultVariants['barbell-jerk']=['В ножницы','Толчковый швунг'];h.defaultVariants['kb-press']=['Одной рукой','Двумя гирями'];h.defaultVariants['kb-row']=['Одной рукой','Двумя гирями'];
 h.defaultVariants.jump=['Без дополнительного веса','С дополнительным весом'];h.defaultVariants['kb-swing']=['Двумя руками','Одной рукой'];h.defaultVariants.medball=['Вперёд','Вверх','Ротационный бросок'];
 h.presets.jump=['reps','addedWeightKg'];h.exerciseProfiles.jump.fields=[...h.presets.jump];
 h.formatLabels={sets:'Подходы',continuous:'Равномерная / непрерывная работа',tempo:'Темповая работа',intervals:'Интервалы',sprintIntervals:'Спринтерские интервалы',circuit:'В составе комплекса'};
})();

// Recording profiles determine entry fields; saved exercises keep their own snapshot.
(() => {
 const h=window.Hybrid;
 const types={weighted:'Вес и повторы',bodyweight:'Свой вес',repetitions:'Повторы',hold:'Удержание',carry:'Перенос / перемещение',cardio:'Кардио'};
 const weights={none:'Без веса',total:'Вес целиком',implement:'Вес одного снаряда',added:'Дополнительный вес',plates:'Добавленные блины'};
 const equipmentNames={bodyweight:'Свой вес',barbell:'Штанга',kettlebell:'Гиря',dumbbell:'Гантель',load:'Груз',machine:'Тренажёр',sandbag:'Мешок',other:'Другое'};
 function validate(p){
  if(!p||p.version!==1||!Object.hasOwn(types,p.type)||!Object.hasOwn(weights,p.weight)||!Object.hasOwn(equipmentNames,p.equipment)||!Number.isInteger(p.implements)||p.implements<1||p.implements>10||!['m','km'].includes(p.distanceUnit)||typeof p.distance!=='boolean'||typeof p.time!=='boolean')throw Error('Некорректный профиль записи.');
  const allowed={weighted:['total','implement'],bodyweight:['added'],repetitions:['none','added'],hold:['none','total','implement'],carry:['total','implement','plates'],cardio:['none']};
  if(!allowed[p.type].includes(p.weight)||p.weight!=='implement'&&p.implements!==1||p.type==='carry'&&!p.distance||!['carry','repetitions'].includes(p.type)&&p.time||!['carry','cardio'].includes(p.type)&&p.distance)throw Error('Несовместимые поля профиля записи.');
  return {version:1,type:p.type,weight:p.weight,equipment:p.equipment,implements:p.implements,distanceUnit:p.distanceUnit,distance:p.distance,time:p.time};
 }
 const rules=type=>({weighted:'total',bodyweight:'added',repetitions:'none',hold:'none',carry:'total',cardio:'none'}[type]);
 function create(type='weighted',options={}){return validate({version:1,type,weight:rules(type),equipment:'load',implements:1,distanceUnit:'m',distance:type==='carry'||type==='cardio',time:false,...options})}
 function fields(p){const w=p.weight==='none'?[]:[p.weight==='added'?'addedWeightKg':'weightKg'];return p.type==='weighted'||p.type==='repetitions'?[...w,'reps',...(p.time?['durationSec']:[])]:p.type==='bodyweight'?['reps','addedWeightKg']:p.type==='hold'?[...w,'durationSec']:p.type==='carry'?[...w,'distanceM',...(p.time?['durationSec']:[])]:['durationSec',...(p.distance?['distanceM']:[])]}
 function weightLabel(p){if(p.weight==='added')return 'Доп. вес, кг';if(p.weight==='plates')return 'Вес блинов, кг';if(p.weight==='implement')return p.equipment==='kettlebell'?'Вес одной гири, кг':p.equipment==='dumbbell'?'Вес одной гантели, кг':p.equipment==='plate'?'Вес одного блина, кг':'Вес одного снаряда, кг';return p.equipment==='barbell'?'Вес штанги, кг':p.equipment==='sandbag'?'Вес мешка, кг':'Вес груза, кг'}
 function description(p){return p.weight==='implement'?p.implements+' '+(p.equipment==='kettlebell'?(p.implements===1?'гиря':p.implements<=4?'гири':'гирь'):p.equipment==='dumbbell'?(p.implements===1?'гантель':p.implements<=4?'гантели':'гантелей'):'снаряд(а)'):''}
 const defaults={};
 for(const s of h.sections)for(const [id] of s.exercises){
  const eq=h.equipment[id]||'load';let type='weighted',weight=eq==='kettlebell'?'implement':'total';
  if(s.id==='endurance'||id==='sprint')type='cardio';
  if(['broad-jump','vertical-jump','jump','single-leg-hop','direction-jump','explosive-pushup','pogo-jump','jump-lunge','skips','burpee'].includes(id))type='repetitions';
  if(['pullup','dip','pushup','bodyweight-squat','back-extension'].includes(id))type='bodyweight';
  if(['handstand','loaded-hold','battle-ropes'].includes(id))type='hold';
  if(['farmer','sandbag','sled-push','sled-pull','ruck','overhead-carry','shoulder-carry','front-carry'].includes(id))type='carry';
  if(type==='repetitions')weight=id==='jump'?'added':'none';
  if(type==='bodyweight')weight='added';
  if(type==='cardio')weight='none';
  if(type==='hold')weight=id==='loaded-hold'?'total':'none';
  let equipment=Object.hasOwn(equipmentNames,eq)?eq:'load';
  if(['lunge','stepup','bulgarian-split-squat'].includes(id)){equipment='dumbbell';weight='implement'}
  if(id==='dumbbell-row'){equipment='dumbbell';weight='implement'}
  if(id==='farmer'){equipment='kettlebell';weight='implement'}
  if(id==='sled-push'||id==='sled-pull')weight='plates';
  if(id==='kb-long-cycle')weight='implement';
  defaults[id]=create(type,{weight,equipment,implements:id==='farmer'||id==='kb-long-cycle'?2:1,distance:type==='carry'||type==='cardio'&&!['jump-rope','stair-climber'].includes(id)});
 }
 function resolve(def){return def.recording?validate(def.recording):defaults[def.id]?{...defaults[def.id]}:create(def.bodyweight?'bodyweight':'weighted',{equipment:Object.hasOwn(equipmentNames,def.equipment)?def.equipment:'load',...(!def.bodyweight&&def.equipment==='kettlebell'?{weight:'implement'}:{})})}
 function key(e,r){const p=e.recording;return !p?r.weightBasis||'':p.weight==='implement'?'implement:'+p.implements+':'+p.equipment:p.weight==='plates'?'plates':p.weight==='total'?'total':r.weightBasis||''}
 function basisLabel(key){if(key.startsWith('implement:')){const [,n,eq]=key.split(':');return weightLabel({weight:'implement',equipment:eq})+' · '+n+' снаряд(а)'}return {total:'Вес целиком',plates:'Добавленные блины',perHand:'На руку · старая запись',perImplement:'На снаряд · старая запись','':'Как записано раньше'}[key]||key}
 h.recording={types,weights,equipment:equipmentNames,create,validate,fields,weightLabel,description,defaults,resolve,key,basisLabel};
})();

// The current selection is deliberately smaller than the historical library.
(() => {
  const h = window.Hybrid;
  const addExercise = (id, name, sectionId, referenceId, recording) => {
    const reference = h.exerciseProfiles[referenceId];
    h.sections.find(section => section.id === sectionId).exercises.push([id, name]);
    h.equipment[id] = h.equipment[referenceId];
    h.presets[id] = h.recording.fields(recording);
    h.exerciseTraits[id] = JSON.parse(JSON.stringify(h.exerciseTraits[referenceId]));
    h.exerciseQualities[id] = JSON.parse(JSON.stringify(h.exerciseQualities[referenceId]));
    h.exerciseProfiles[id] = {...JSON.parse(JSON.stringify(reference)), id, name, sectionId, fields: h.presets[id]};
    h.recording.defaults[id] = recording;
  };
  h.sections.splice(3, 0, {id: 'anaerobic', number: '04', title: 'Работоспособность', subtitle: 'Повторные интенсивные усилия.', exercises: []});
  h.sections.find(section => section.id === 'skill').title = 'Взрывная мощность';
  h.sections.find(section => section.id === 'capacity').title = 'Прикладная сила';
  const endurance = h.sections.find(section => section.id === 'endurance');
  endurance.title = 'Аэробная выносливость';
  endurance.number = '05';

  const rotationalSwing = 'kb-rotational-swing';
  addExercise(rotationalSwing, 'Вращательный мах гирей двумя руками', 'anaerobic', 'kb-snatch',
    h.recording.create('weighted', {weight: 'implement', equipment: 'kettlebell', implements: 1}));
  Object.assign(h.traitLabels.patterns, {
    rotation: 'Ротация', antiRotation: 'Антиротация', antiLateralFlexion: 'Антилатеральное сгибание'
  });
  h.exerciseTraits[rotationalSwing] = {area: 'full', patterns: ['rotation'], muscles: ['glutes', 'core', 'shoulders', 'grip']};
  h.exerciseQualities[rotationalSwing] = {primary: ['power'], secondary: ['coordination', 'strengthEndurance']};
  Object.assign(h.exerciseProfiles[rotationalSwing], {
    patterns: h.exerciseTraits[rotationalSwing].patterns,
    muscles: h.exerciseTraits[rotationalSwing].muscles,
    primaryQualities: h.exerciseQualities[rotationalSwing].primary,
    secondaryQualities: h.exerciseQualities[rotationalSwing].secondary
  });
  addExercise('trap-bar-deadlift', 'Тяга трэп-грифа', 'strength', 'deadlift', {...h.recording.defaults.deadlift});
  const muscleUpId = h.muscleUpId = 'custom:44b3a432-e485-4ea8-b599-2f78438b2a8b';
  addExercise(muscleUpId, 'Выход силой', 'skill', 'pullup', {...h.recording.defaults.pullup});
  h.bodyweightIds.push(muscleUpId);
  addExercise('dumbbell-press', 'Жим гантелей стоя', 'strength', 'kb-press', {...h.recording.defaults['kb-press'], equipment: 'dumbbell', implements: 2});
  addExercise('suitcase-carry', 'Перенос в одной руке', 'capacity', 'farmer', {...h.recording.defaults.farmer, implements: 1});
  for (const id of ['suitcase-carry', 'shoulder-carry']) {
    const patterns = [...h.exerciseTraits[id].patterns, 'antiLateralFlexion'];
    h.exerciseTraits[id].patterns = patterns;
    h.exerciseProfiles[id].patterns = patterns;
  }
  addExercise('medball-side-throw', 'Боковой бросок медбола', 'skill', 'medball', {...h.recording.defaults.medball});
  addExercise('uphill-walk', 'Ходьба в гору', 'endurance', 'walk', {...h.recording.defaults.walk});
  addExercise('shuttle-run', 'Челночный бег', 'anaerobic', 'run', {...h.recording.defaults.run});

  const names = {press: 'Армейский жим', medball: 'Бросок медбола вперёд', walk: 'Быстрая ходьба'};
  for (const section of h.sections) {
    for (const exercise of section.exercises) {
      if (names[exercise[0]]) {
        exercise[1] = names[exercise[0]];
        h.exerciseProfiles[exercise[0]].name = exercise[1];
      }
    }
  }
  h.defaultVariants['trap-bar-deadlift'] = ['Высокие ручки', 'Низкие ручки'];
  h.defaultVariants['dumbbell-press'] = ['Двумя гантелями'];
  h.defaultVariants['suitcase-carry'] = ['Правая рука', 'Левая рука'];
  h.defaultVariants.medball = ['Вперёд'];
  h.defaultVariants['medball-side-throw'] = ['Вправо', 'Влево'];
  h.defaultVariants.walk = ['Быстрая ходьба'];

  h.catalogGroups = [
    {id: 'power', title: 'Взрывная мощность', sectionId: 'skill', exerciseIds: ['kb-snatch', 'kb-swing', 'clean', 'barbell-snatch', 'clean-and-jerk', 'barbell-jerk', 'broad-jump', 'vertical-jump', 'medball', 'medball-side-throw']},
    {id: 'strength', title: 'Сила', sectionId: 'strength', exerciseIds: ['deadlift', 'romanian-deadlift', 'squat', 'front-squat', 'stepup', 'lunge', 'dumbbell-row', 'row', 'pullup', 'pushup', 'bench', 'press', 'dumbbell-press']},
    {id: 'applied', title: 'Прикладная сила', sectionId: 'capacity', exerciseIds: ['farmer', 'suitcase-carry', 'sandbag-shoulder', 'sandbag']},
    {id: 'repeated', title: 'Повторные интенсивные усилия', sectionId: 'anaerobic', exerciseIds: ['shuttle-run', 'run']},
    {id: 'aerobic', title: 'Аэробная выносливость', sectionId: 'endurance', exerciseIds: ['walk', 'uphill-walk', 'bike', 'run']}
  ];
  h.equipment['dumbbell-press'] = 'load';
  h.exerciseProfiles['dumbbell-press'].equipment = ['load'];
  h.activeExerciseIds = [...new Set(h.catalogGroups.flatMap(group => group.exerciseIds))];
  const active = new Set(h.activeExerciseIds);
  for (const [id, profile] of Object.entries(h.exerciseProfiles)) {
    profile.status = active.has(id) ? 'main' : 'hidden';
    h.libraryStatus[id] = profile.status;
  }
  h.personalLibrary = Object.fromEntries(h.sections.map(section => [section.id, {
    main: [...new Set(h.catalogGroups.filter(group => group.sectionId === section.id).flatMap(group => group.exerciseIds))], additional: []
  }]));
})();

// Four blocks are used for new sessions. Five-block records retain their original IDs.
(() => {
  const h = window.Hybrid;
  h.legacySections = h.sections.filter(section => section.id === 'anaerobic');
  const capacity = h.sections.find(section => section.id === 'capacity');
  capacity.exercises.push(...h.legacySections.flatMap(section => section.exercises));
  capacity.title = 'Работоспособность';
  capacity.subtitle = 'Переносы, комплексы и повторные усилия.';
  h.sections = h.sections.filter(section => section.id !== 'anaerobic');
  h.sections.find(section => section.id === 'skill').title = 'Мощность';
  const endurance = h.sections.find(section => section.id === 'endurance');
  endurance.title = 'Выносливость';
  endurance.number = '04';
  for (const group of h.catalogGroups) {
    if (group.sectionId === 'anaerobic') group.sectionId = 'capacity';
  }
  h.exerciseProfiles['shuttle-run'].sectionId = 'capacity';
  h.personalLibrary = Object.fromEntries(h.sections.map(section => [section.id, {
    main: [...new Set(h.catalogGroups.filter(group => group.sectionId === section.id).flatMap(group => group.exerciseIds))], additional: []
  }]));
})();

(() => {
  const h = window.Hybrid;
  const oldStrength = h.sections.find(section => section.id === 'strength');
  const anaerobic = h.legacySections.find(section => section.id === 'anaerobic');
  const lowerIds = new Set(['front-squat', 'deadlift', 'zercher-squat', 'romanian-deadlift']);
  const lowerExercises = oldStrength.exercises.filter(([id]) => lowerIds.has(id) || (h.exerciseTraits[id]?.patterns || []).some(pattern => ['squat', 'hinge'].includes(pattern)));
  const lowerSet = new Set(lowerExercises.map(([id]) => id));
  const upperExercises = oldStrength.exercises.filter(([id]) => !lowerSet.has(id));
  const capacity = h.sections.find(section => section.id === 'capacity');
  capacity.exercises = capacity.exercises.filter(([id]) => !anaerobic.exercises.some(([known]) => known === id));
  const burpee = capacity.exercises.find(([id]) => id === 'burpee');
  capacity.exercises = capacity.exercises.filter(([id]) => id !== 'burpee');
  anaerobic.exercises.push(burpee);

  const lu = 'lu-raise';
  upperExercises.push([lu, 'Подъём блинов через стороны (Lu Raises)']);
  h.recording.equipment.plate = 'Блин';
  h.equipment[lu] = 'load';
  h.presets[lu] = ['weightKg', 'reps'];
  h.exerciseTraits[lu] = {area: 'upper', patterns: [], muscles: ['shoulders']};
  h.exerciseQualities[lu] = {primary: ['maxStrength'], secondary: ['strengthEndurance']};
  h.exerciseProfiles[lu] = {...JSON.parse(JSON.stringify(h.exerciseProfiles.press)), id: lu, name: upperExercises.at(-1)[1], sectionId: 'upper', patterns: [], muscles: ['shoulders'], equipment: ['load']};
  h.recording.defaults[lu] = h.recording.create('weighted', {weight: 'implement', equipment: 'plate', implements: 2});
  h.recording.defaults.burpee = h.recording.create('repetitions', {equipment: 'bodyweight', time: true});

  h.sections = [
    {...h.sections.find(section => section.id === 'skill'), number: 'A', title: 'Мощность'},
    {id: 'lower', number: 'B', title: 'Сила ног', subtitle: 'Основное упражнение на нижнюю часть тела.', exercises: lowerExercises},
    {id: 'upper', number: 'C', title: 'Сила верха', subtitle: 'Основное упражнение на верхнюю часть тела.', exercises: upperExercises},
    {...capacity, number: 'D', title: 'Прикладная сила'},
    {...anaerobic, number: 'E', title: 'Работоспособность'},
    {...h.sections.find(section => section.id === 'endurance'), number: 'F', title: 'Выносливость'}
  ];
  h.legacySections = [{...oldStrength, title: 'Сила — старые записи'}];
  h.catalogGroups = [
    {id: 'power', title: 'Основные', sectionId: 'skill', exerciseIds: ['barbell-snatch', 'clean-and-jerk', h.muscleUpId]},
    {id: 'lower-main', title: 'Основные', sectionId: 'lower', exerciseIds: ['front-squat', 'deadlift']},
    {id: 'lower-extra', title: 'Дополнительные', sectionId: 'lower', additional: true, exerciseIds: ['zercher-squat', 'romanian-deadlift', 'trap-bar-deadlift']},
    {id: 'upper-main', title: 'Основные', sectionId: 'upper', exerciseIds: ['press', 'bench', 'pullup']},
    {id: 'upper-extra', title: 'Дополнительные', sectionId: 'upper', additional: true, exerciseIds: ['row', lu]},
    {id: 'applied', title: 'Основные', sectionId: 'capacity', exerciseIds: ['farmer']},
    {id: 'applied-extra', title: 'Дополнительные', sectionId: 'capacity', additional: true, exerciseIds: ['suitcase-carry']},
    {id: 'repeated', title: 'Основные', sectionId: 'anaerobic', exerciseIds: ['burpee']},
    {id: 'repeated-extra', title: 'Дополнительные', sectionId: 'anaerobic', additional: true, exerciseIds: ['kb-rotational-swing']},
    {id: 'aerobic', title: 'Основные', sectionId: 'endurance', exerciseIds: ['run']}
  ];
  h.activeExerciseIds = [...new Set(h.catalogGroups.flatMap(group => group.exerciseIds))];
  for (const [id, profile] of Object.entries(h.exerciseProfiles)) {
    const group = h.catalogGroupsForExercise(id)[0];
    profile.status = group ? (group.additional ? 'additional' : 'main') : 'hidden';
    h.libraryStatus[id] = profile.status;
    if (group) profile.sectionId = group.sectionId;
  }
  h.catalogExerciseIds = (block, catalog = []) => {
    const hidden = new Set(catalog.filter(entry => entry.status === 'hidden').map(entry => entry.id));
    const ids = block ? new Set(h.catalogGroups.filter(group => group.sectionId === block)
      .flatMap(group => group.exerciseIds)) : h.activeExerciseIds;
    return [...ids].filter(id => !hidden.has(id));
  };
  h.personalLibrary = Object.fromEntries(h.sections.map(section => [section.id, {
    main: h.catalogGroups.filter(group => group.sectionId === section.id && !group.additional).flatMap(group => group.exerciseIds),
    additional: h.catalogGroups.filter(group => group.sectionId === section.id && group.additional).flatMap(group => group.exerciseIds)
  }]));
  h.blockForExercise = id => id === h.muscleUpId ? 'upper' : h.catalogGroupsForExercise(id)[0]?.sectionId || (lowerSet.has(id) ? 'lower' : 'upper');
  h.attemptExerciseIds = ['barbell-snatch', 'clean-and-jerk'];
})();
