/* eslint-disable @typescript-eslint/no-explicit-any -- restored from the original Velio website */
'use client'
import {useEffect,useState} from 'react'
import {Search,Users,HandHeart,BriefcaseBusiness,X,ArrowRight,MapPin} from 'lucide-react'
import {areas,groups,town} from './places'
import {paymentsApiBase} from '@/lib/stripe/config'
type Count={people:number,helpers:number,jobs:number,active?:number}
type Stats=Count & {local:Record<string,Count>,cities:Record<string,Count>}
const names=Object.keys(groups).sort((a,b)=>a.localeCompare(b,'sv'))
const cities=['Stockholm','Göteborg','Malmö','Kiruna','Umeå','Östersund','Luleå','Sundsvall','Karlstad','Visby','Örebro','Västerås','Uppsala','Linköping','Jönköping','Gävle']
const keys=Object.keys(areas)
const title=(k:string)=>areas[k]?k+' · '+town(k):k||'Hela Sverige'

export default function RestoredNeighbours({join,refresh=0}:{join:(role:string)=>void,refresh?:number}){
 const [key,set]=useState(''),[query,Q]=useState(''),[open,O]=useState(false)
 const [stats,setStats]=useState<Stats|null>(null)
 useEffect(()=>{
  const controller=new AbortController()
  fetch(paymentsApiBase()+'/api/support/registration-map?v=restored-1&legacy=1',{signal:controller.signal,cache:'no-store'})
   .then(async r=>{
    if(!r.ok)throw new Error('Stats unavailable')
    const d=await r.json()
    const s=d?.neighbours
    if(s&&typeof s.people==='number'&&typeof s.helpers==='number'&&typeof s.jobs==='number'&&s.local&&s.cities)setStats(s)
   }).catch(()=>{})
  return()=>controller.abort()
 },[refresh])
 function choose(k:string){set(k);Q('');O(false)}
 const q=query.toLowerCase().trim().replace(/\s/g,'')
 const matches=q?[...names.filter(n=>n.toLowerCase().replace(/\s/g,'').startsWith(q)),...keys.filter(k=>k.startsWith(q.slice(0,3))||String(areas[k][0]).toLowerCase().replace(/\s/g,'').includes(q))]:cities
 const info=key?(areas[key]?stats?.local[key]:stats?.cities[key]):stats
 const active=(key?(areas[key]?[key]:groups[key]):keys).filter(k=>stats?.local[k]?.active).length
 return <>
 <div className="nearPanel restoredPanel">
 <div className="tag"><i/>Velio nära dig</div>
 <h2>{stats?'Hur många har gått med?':'Var bor du?'}</h2>
 <div className="search" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))O(false)}}>
 <Search size={20}/><input aria-label="Sök ort eller postnummer" placeholder="Sök ort eller postnummer" value={query} onFocus={()=>O(true)} onChange={e=>{Q(e.target.value);O(true)}} onKeyDown={e=>{if(e.key==='Escape')O(false);if(e.key==='Enter'&&matches.length){choose(matches[0]);e.currentTarget.blur()}}}/>
 {query&&<button aria-label="Rensa sökning" onClick={()=>Q('')}><X size={18}/></button>}
 {open&&<div className="options">{matches.slice(0,15).map(k=><button key={k} onClick={()=>choose(k)}>{title(k)} {stats&&<b>{(areas[k]?stats.local[k]:stats.cities[k])?.people||0}</b>}</button>)}{!matches.length&&'Prova ett postnummer.'}</div>}
 </div>
 <div className="nearSummary" aria-live="polite">
 <div className="nearTitle"><MapPin size={18}/>{title(key)}{key&&<button onClick={()=>choose('')}>Hela Sverige</button>}</div>
 {stats&&<div className="nearCounts">{[Users,HandHeart,BriefcaseBusiness].map((Icon,i)=><div key={i}><Icon size={21}/><strong>{stats?([info?.people,info?.helpers,info?.jobs][i]||0).toLocaleString('sv-SE'):'–'}</strong>{['Föranmälda','Hjälpare','Uppdrag'][i]}</div>)}</div>}
 {stats&&<p>{!info?.people?(key?'Bli först i ditt område.':'Bli först med att gå med i Velio.'):active?(areas[key]?'Här finns både hjälpare och uppdrag.':(active===1?"1 aktivt postområde":active+" aktiva postområden")+' med både hjälpare och uppdrag.'):'Här behövs fler grannar för att matcha hjälpare och uppdrag.'}</p>}
 </div>
 <button className="nearJoin" onClick={()=>join('help')}>Bli hjälpare <ArrowRight size={17}/></button>
 </div>
 </>
}
