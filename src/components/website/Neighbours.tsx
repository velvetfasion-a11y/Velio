/* eslint-disable @typescript-eslint/no-explicit-any -- ported unchanged from Julia's site zip */
'use client'
import {useEffect,useRef,useState} from 'react'
import {Search,Users,HandHeart,BriefcaseBusiness,Plus,Minus,X,ArrowRight,LocateFixed,MapPin} from 'lucide-react'
import {areas,groups,town} from './places'
type Count={people:number,helpers:number,jobs:number,active?:number}
type Stats=Count & {local:Record<string,Count>,cities:Record<string,Count>}
const names=Object.keys(groups).sort((a,b)=>a.localeCompare(b,'sv'))
const cities=['Stockholm','Göteborg','Malmö','Kiruna','Umeå','Östersund','Luleå','Sundsvall','Karlstad','Visby','Örebro','Västerås','Uppsala','Linköping','Jönköping','Gävle']
const keys=Object.keys(areas)
const city=(k:string)=>areas[k]?town(k):k
const title=(k:string)=>areas[k]?k+' · '+town(k):k||'Hela Sverige'
function position(k:string){
 const rows=areas[k]?[k]:groups[k]
 return [2,1].map(i=>rows.reduce((s,id)=>s+Number(areas[id][i]),0)/rows.length)
}
function mapView(L:any,el:HTMLElement,select:(k:string)=>void){
 const m=L.map(el,{attributionControl:false,zoomControl:false,zoomSnap:.1,minZoom:2,maxZoom:17,scrollWheelZoom:false,zoomAnimation:false,maxBounds:[[44,-12],[77,47]],maxBoundsViscosity:1})
 L.imageOverlay('/website/norden.svg',[[44,-12],[77,47]],{interactive:false}).addTo(m)
 const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19})
 const pins=L.layerGroup().addTo(m)
 let selected='',stats:Stats|null=null
 function home(){
 m.setMinZoom(2)
 m.fitBounds([[55.1,10],[69.35,24]],{padding:[16,24],animate:false})
 m.setMinZoom(m.getZoom())
 }
 function paint(){
 const zoom=m.getZoom()
 if(zoom>=7){if(!m.hasLayer(tiles))tiles.addTo(m)}
 else if(m.hasLayer(tiles))tiles.remove()
 pins.clearLayers()
 const size=m.getSize(),boxes:number[][]=[]
 const bySize=names.filter(n=>!!stats?.cities[n]).sort((a,b)=>(stats?.cities[b]?.people||0)-(stats?.cities[a]?.people||0))
 const visible=zoom<5.6?[...bySize,...cities]:[...bySize,...cities,...names]
 const candidates=new Set([selected,...visible].filter(Boolean))
 for(const k of candidates){
 const pos=position(k),p=m.latLngToContainerPoint(pos)
 if(p.x<5||p.x>size.x-5||p.y<14||p.y>size.y-14)continue
 const n=areas[k]?stats?.local[k]:stats?.cities[k]
 const count=stats?n?.people||0:null
 const label=areas[k]?k:city(k)
 const width=Math.min(158,Math.round((stats?52:34)+label.length*7+String(count??'').length*6))
 const left=zoom<5.6?['Göteborg','Östersund','Karlstad','Kiruna','Örebro','Jönköping'].includes(k):p.x>size.x/2
 let x=0,ok=false
 for(const side of [left,!left]){
 x=side?p.x-width-12:p.x+12
 if(x<3||x+width>size.x-3||boxes.some(([a,b,w])=>Math.abs(p.y-b)<38&&x<a+w+10&&x+width>a-10))continue
 if(x+width>size.x-56&&p.y>size.y-160)continue
 ok=true;break
 }
 if(!ok)continue
 boxes.push([x,p.y,width])
 const tag=document.createElement('span')
 tag.className='pinTag'+(k===selected?' selected':'')+(x<p.x?' west':'')
 const name=document.createElement('span');name.textContent=label
 tag.appendChild(name)
 if(count!==null){const value=document.createElement('b');value.textContent=String(count);tag.appendChild(value)}
 const icon=L.divIcon({className:'velioPin',html:tag,iconSize:[width,31],iconAnchor:[p.x-x,15]})
 const marker=L.marker(pos,{icon,keyboard:true,title:count!==null?label+' · '+count+' föranmälda':label,riseOnHover:true}).addTo(pins)
 marker.on('click',()=>select(k))
 }
 }
 function focus(k:string){
 selected=k
 if(!k)home()
 else m.setView(position(k),areas[k]?12:9,{animate:false})
 paint()
 }
 home();m.on('moveend',()=>{if(selected&&m.getZoom()<=m.getMinZoom()+.05){selected='';select('');return}paint()})
 const ro=new ResizeObserver(()=>{m.invalidateSize();if(!selected&&m.getZoom()<=m.getMinZoom()+.1)home();paint()})
 ro.observe(el)
 return {focus,update(s:Stats|null){stats=s;paint()},zoom(d:number){m.setZoom(m.getZoom()+d)},stop(){ro.disconnect();m.remove()}}
}
export default function Neighbours({stats,join}:{stats:Stats|null,join:(role:string)=>void}){
 const [key,set]=useState(''),[query,Q]=useState(''),[open,O]=useState(false)
 const el=useRef<HTMLDivElement>(null),map=useRef<ReturnType<typeof mapView>|null>(null)
 const latest=useRef(stats),chosen=useRef(key)
 function choose(k:string){set(k);chosen.current=k;Q('');O(false);map.current?.focus(k)}
 useEffect(()=>{
 let alive=true
 const load=()=>{if(!alive||!el.current)return
 map.current=mapView((window as any).L,el.current,choose);map.current.update(latest.current);map.current.focus(chosen.current)}
 const script=document.createElement('script')
 if((window as any).L)load()
 else {script.src='/website/leaflet.js';script.onload=load;document.head.appendChild(script)}
 return()=>{alive=false;script.remove();map.current?.stop()}
 },[])
 useEffect(()=>{latest.current=stats;map.current?.update(stats)},[stats])
 const q=query.toLowerCase().trim().replace(/\s/g,'')
 const matches=q?[...names.filter(n=>n.toLowerCase().replace(/\s/g,'').startsWith(q)),...keys.filter(k=>k.startsWith(q.slice(0,3))||String(areas[k][0]).toLowerCase().replace(/\s/g,'').includes(q))]:cities
 const info=key?(areas[key]?stats?.local[key]:stats?.cities[key]):stats
 const active=(key?(areas[key]?[key]:groups[key]):keys).filter(k=>stats?.local[k]?.active).length
 return <section id="karta" className="neighbours">
 <div className="nearPanel">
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
 <div className="nearFrame">
 <div ref={el} className="nearMap" aria-label="Karta med antal föranmälda per ort"/>
 {stats&&<div className="nearKey"><Users size={15}/>Föranmälda</div>}
 <aside>{[Plus,Minus,LocateFixed].map((Icon,i)=><button key={i} aria-label={['Zooma in','Zooma ut','Visa Sverige'][i]} onClick={()=>i===2?choose(''):map.current?.zoom(i===0?1:-1)}><Icon size={18}/></button>)}</aside>
 <small>© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Natural Earth · <a href="https://www.geonames.org/">GeoNames</a> <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></small>
 </div>
 <small className="nearNote">{stats?'Varje person räknas en gång per område. ':''}Ortsnamnen bygger på postnumrets tre första siffror och är ungefärliga.</small>
 </section>
}
