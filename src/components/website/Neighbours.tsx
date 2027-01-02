/* eslint-disable @typescript-eslint/no-explicit-any -- Leaflet is loaded as a global script */
'use client'
import {useEffect,useRef,useState} from 'react'
import {Search,Users,Plus,Minus,ArrowRight,LocateFixed,MapPin} from 'lucide-react'
import countyData from './counties.json'
import {paymentsApiBase} from '@/lib/stripe/config'

type Value=number|string
type CountyRow={id:string,name:string,count:Value}
type Stats={total:Value,counties:CountyRow[],unknown:Value}
const counties=countyData as Record<string,{name:string,lat:number,lng:number}>
const ids=Object.keys(counties).sort((a,b)=>counties[a].name.localeCompare(counties[b].name,'sv'))
const display=(v:Value|undefined)=>v===undefined?'–':typeof v==='number'?v.toLocaleString('sv-SE'):v==='hidden'?'Dolt':v
const weight=(v:Value|undefined)=>typeof v==='number'?v:v==='<5'?2:v==='hidden'?5:-1
const position=(k:string)=>[counties[k].lat,counties[k].lng]
const validValue=(v:any)=>((typeof v==='number'&&Number.isFinite(v)&&v>=0)||v==='<5'||v==='hidden')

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
  const counts=new Map((stats?.counties||[]).map(c=>[c.id,c.count]))
  const ordered=[...ids].sort((a,b)=>Number(b===selected)-Number(a===selected)||weight(counts.get(b))-weight(counts.get(a)))
  for(const k of ordered){
   const pos=position(k),p=m.latLngToContainerPoint(pos)
   if(p.x<5||p.x>size.x-5||p.y<14||p.y>size.y-14)continue
   const count=stats?display(counts.get(k)):''
   const label=k
   const context=document.createElement('canvas').getContext('2d')
   let width=Math.round(30+label.length*7.2+count.length*8)
   if(context){
    context.font="580 12px Inter, Arial, sans-serif"
    const labelWidth=context.measureText(label).width
    context.font="700 12px Inter, Arial, sans-serif"
    width=Math.ceil(labelWidth+Math.max(22,context.measureText(count).width+10)+24)
   }
   const left=p.x>size.x*.55
   let x=0,y=p.y,ok=false
   for(const dy of [0,-32,32]){
    for(const side of [left,!left]){
     const cx=side?p.x-width-6:p.x+6,cy=p.y+dy
     if(cx<3||cx+width>size.x-3||cy<16||cy>size.y-24)continue
     if(boxes.some(([a,b,w])=>Math.abs(cy-b)<32&&cx<a+w+5&&cx+width>a-5))continue
     if(cx+width>size.x-56&&cy>size.y-160)continue
     x=cx;y=cy;ok=true;break
    }
    if(ok)break
   }
   if(!ok)continue
   boxes.push([x,y,width])
   const tag=document.createElement('span')
   const active=!!stats&&counts.get(k)!==0
   tag.className='pinTag countyPin'+(active?' active':'')+(k===selected?' selected':'')
   const name=document.createElement('span');name.textContent=label
   tag.appendChild(name)
   if(stats){const value=document.createElement('b');value.textContent=count;tag.appendChild(value)}
   const icon=L.divIcon({className:'velioPin',html:tag,iconSize:[width,29],iconAnchor:[p.x-x,15-(y-p.y)]})
   const title=stats?counties[k].name+' · '+count+' registrerade':counties[k].name
   const marker=L.marker(pos,{icon,keyboard:true,title,zIndexOffset:k===selected?1000:active?500:0}).addTo(pins)
   marker.on('click',()=>select(k))
  }
 }
 function focus(k:string){
  selected=k
  if(!k)home()
  else m.setView(position(k),Math.max(m.getMinZoom(),k==='Norrbotten'||k==='Västerbotten'?5:7),{animate:false})
  paint()
 }
 home();m.on('moveend',()=>paint())
 const ro=new ResizeObserver(()=>{m.invalidateSize();paint()})
 ro.observe(el)
 return {focus,update(s:Stats|null){stats=s;paint()},zoom(d:number){m.setZoom(m.getZoom()+d)},stop(){ro.disconnect();m.remove()}}
}

export default function Neighbours({join,refresh=0}:{join:(role:string)=>void,refresh?:number}){
 const [key,set]=useState(''),[query,Q]=useState(''),[open,O]=useState(false)
 const [stats,setStats]=useState<Stats|null>(null),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0)
 const el=useRef<HTMLDivElement>(null),map=useRef<ReturnType<typeof mapView>|null>(null)
 const latest=useRef(stats)
 function choose(k:string){set(k);Q('');O(false);map.current?.focus(k)}
 useEffect(()=>{
  let alive=true
  const load=()=>{if(!alive||!el.current)return
   map.current=mapView((window as any).L,el.current,choose);map.current.update(latest.current)}
  const script=document.createElement('script')
  if((window as any).L)load()
  else{script.src='/website/leaflet.js';script.onload=load;document.head.appendChild(script)}
  return()=>{alive=false;script.remove();map.current?.stop();map.current=null}
 },[])
 useEffect(()=>{
  const controller=new AbortController()
  setFailed(false)
  fetch(paymentsApiBase()+'/api/support/registration-map',{signal:controller.signal})
   .then(async r=>{
    if(!r.ok)throw new Error('Stats unavailable')
    const d=await r.json()
    if(!d||!validValue(d.total)||!validValue(d.unknown)||!Array.isArray(d.counties)||
       d.counties.some((c:any)=>!c||!counties[c.id]||!validValue(c.count)))throw new Error('Invalid stats')
    setStats(d as Stats)
   })
   .catch(()=>{if(!controller.signal.aborted)setFailed(true)})
  return()=>controller.abort()
 },[attempt,refresh])
 useEffect(()=>{latest.current=stats;map.current?.update(stats)},[stats])
 const counts=new Map((stats?.counties||[]).map(c=>[c.id,c.count]))
 const sorted=[...ids].sort((a,b)=>weight(counts.get(b))-weight(counts.get(a))||counties[a].name.localeCompare(counties[b].name,'sv'))
 const q=query.toLocaleLowerCase('sv').trim()
 const matches=q?sorted.filter(k=>counties[k].name.toLocaleLowerCase('sv').includes(q)):ids
 return <section id="karta" className="neighbours">
 <div className="nearPanel">
  <div className="tag"><i/>Velio nära dig</div>
  <h2>Hur många har gått med?</h2>
  <div className="search" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))O(false)}}>
   <Search size={20}/><input aria-label="Sök län" placeholder="Sök län" value={query} onFocus={()=>O(true)} onChange={e=>{Q(e.target.value);O(true)}} onKeyDown={e=>{if(e.key==='Escape')O(false);if(e.key==='Enter'&&matches.length){choose(matches[0]);e.currentTarget.blur()}}}/>
   {open&&<div className="options">{matches.map(k=><button type="button" key={k} onClick={()=>choose(k)}>{counties[k].name}{stats&&<b>{display(counts.get(k))}</b>}</button>)}{!matches.length&&'Hittade inget län.'}</div>}
  </div>
  <div className="nearSummary" aria-live="polite">
   <div className="nearTitle"><MapPin size={18}/>{key?counties[key].name:'Hela Sverige'}{key&&<button type="button" onClick={()=>choose('')}>Hela Sverige</button>}</div>
   {stats?<div className="nearCounts nearCountyCounts"><div><Users size={21}/><strong>{display(key?counts.get(key):stats.total)}</strong>{key?'Registrerade i länet':'Registrerade totalt'}</div></div>:
    failed?<p>Antalet registrerade kunde inte hämtas. <button type="button" className="nearRetry" onClick={()=>setAttempt(a=>a+1)}>Försök igen</button></p>:
    <p>Hämtar antal registrerade…</p>}
   {stats&&stats.unknown!==0&&!key&&<p>Registrerade utan känt område: {display(stats.unknown)}</p>}
  </div>
  <button type="button" className="nearJoin" onClick={()=>join('help')}>Bli hjälpare <ArrowRight size={17}/></button>
 </div>
 <div className="nearFrame">
  <div ref={el} className="nearMap" aria-label="Karta med antal registrerade per län"/>
  <div className="nearKey"><Users size={15}/>Registrerade per län{stats&&<> · Totalt {display(stats.total)}</>}</div>
  <aside>{[Plus,Minus,LocateFixed].map((Icon,i)=><button type="button" key={i} aria-label={['Zooma in','Zooma ut','Visa Sverige'][i]} onClick={()=>i===2?choose(''):map.current?.zoom(i===0?1:-1)}><Icon size={18}/></button>)}</aside>
  <small>© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Natural Earth · <a href="https://www.geonames.org/">GeoNames</a> <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></small>
 </div>
 {stats&&<div className="nearCountyList" aria-label="Registrerade per län">
  <h3>Registrerade per län</h3>
  <div>{sorted.map(k=><button type="button" key={k} aria-pressed={key===k} onClick={()=>choose(key===k?'':k)}><span>{counties[k].name}</span><b>{display(counts.get(k))}</b></button>)}</div>
 </div>}
 <small className="nearNote">Varje registrerad person räknas en gång, utifrån föranmälan eller sparat område. Antal under 5 visas inte exakt för att skydda våra medlemmar.</small>
 </section>
}
