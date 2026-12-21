'use strict';
(() => {
 const h=Hybrid, clone=x=>JSON.parse(JSON.stringify(x));
 const list=(value,allowed,label)=>{if(!Array.isArray(value)||value.length>100||value.some(x=>typeof x!=='string'||!allowed.includes(x)))throw Error('Некорректное поле: '+label);return [...new Set(value)]};
 function validateProfile(value){
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Некорректный профиль');
  const out={};
  if(value.direction!==undefined){if(value.direction!==''&&!h.directionLabels[value.direction])throw Error('Некорректное направление');out.direction=value.direction}
  if(value.area!==undefined){if(value.area!==''&&!h.traitLabels.areas[value.area])throw Error('Некорректная область');out.area=value.area;out.areas=value.area==='full'?['upper','lower']:value.area?[value.area]:[]}
  for(const [key,allowed] of [['patterns',Object.keys(h.traitLabels.patterns)],['muscles',Object.keys(h.traitLabels.muscles)],['primaryQualities',Object.keys(h.traitLabels.qualities)],['secondaryQualities',Object.keys(h.traitLabels.qualities)],['formats',Object.keys(h.formatLabels)]])if(value[key]!==undefined)out[key]=list(value[key],allowed,key);
  if(out.primaryQualities&&out.secondaryQualities)out.secondaryQualities=out.secondaryQualities.filter(x=>!out.primaryQualities.includes(x));
  return out;
 }
 function profiles(catalog){
  const map=new Map(Object.entries(h.exerciseProfiles).map(([id,p])=>[id,clone(p)]));
  for(const d of catalog){let p=map.get(d.id)||{id:d.id,name:d.name,sectionId:d.sectionId,direction:'',area:'',areas:[],patterns:[],muscles:[],primaryQualities:[],secondaryQualities:[],formats:[],equipment:[],status:'main'};
   p={...p,...(d.profile||{}),name:d.name,fields:d.fields,status:d.status||p.status,excluded:!!d.excluded,favorite:!!d.favorite};
   if(d.equipment!==undefined)p.equipment=d.equipment?[d.equipment]:[];
   p.areas=p.area==='full'?['upper','lower']:p.area?[p.area]:[];map.set(d.id,p);
  }return [...map.values()];
 }

 function analyze(history,all,{start='',end='',last=null}={}){
  const workouts=history.filter(w=>(!start||w.date>=start)&&(!end||w.date<=end)).sort((a,b)=>b.date.localeCompare(a.date)||(b.completedAt||'').localeCompare(a.completedAt||''));if(last)workouts.splice(last);
  const lookup=new Map(all.map(p=>[p.id,p]));
  const out={workouts,patterns:{},primary:{},exercises:{},unknown:0,totalSets:0,patternDetails:new Map()};
  const measured=record=>h.model.keys.some(key=>record[key]!=null&&record[key]!=='');
  for(const workout of workouts){
   const patterns=new Set(),primary=new Set(),exercises=new Set();
   for(const section of workout.sections)for(const exercise of section.exercises){
    const records=exercise.records.filter(record=>h.model.isActual(record)&&
     (measured(record)||record.marked||record.attempts?.successful>0||record.attempts?.failed>0));
    if(!records.length)continue;
    const id=exercise.exerciseId,setCount=records.reduce((n,record)=>n+h.model.setCount(record),0);
    out.totalSets+=setCount;
    exercises.add(id);
    const profile=lookup.get(id);
    if(!profile){out.unknown++;continue}
    for(const key of new Set(profile.patterns)){
     patterns.add(key);
     if(!out.patternDetails.has(key))out.patternDetails.set(key,{lastDate:workout.date,sets:0,exercises:new Map()});
     const detail=out.patternDetails.get(key);
     detail.sets+=setCount;
     if(!detail.exercises.has(id))detail.exercises.set(id,{name:h.exerciseDisplayName(id, exercise.name),sets:0});
     const item=detail.exercises.get(id);
     item.sets+=setCount;
     const record=records.findLast(measured);
     if(!item.sample&&record)item.sample={date:workout.date,exercise,record};
    }
    profile.primaryQualities.forEach(key=>primary.add(key));
    if(!profile.patterns.length&&!profile.primaryQualities.length)out.unknown++;
   }
   for(const [key,seen] of [['patterns',patterns],['primary',primary],['exercises',exercises]]){
    for(const id of seen)out[key][id]=(out[key][id]||0)+1;
   }
  }
  return out;
 }
 h.coach={validateProfile,profiles,analyze};
})();
