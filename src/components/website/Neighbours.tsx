'use client'
import {useEffect,useRef,useState} from 'react'
import {Search,ArrowRight} from 'lucide-react'
import countyData from './counties.json'
import geometry from './sweden-county-shapes.json'
import {paymentsApiBase} from '@/lib/stripe/config'

type CountyRow={id:string,name:string,count:number}
type Stats={total:number,counties:CountyRow[],unknown:number}
const counties=countyData as Record<string,{name:string,lat:number,lng:number}>
const shapes=geometry.counties as Record<string,{path:string,x:number,y:number,radius:number}>
const ids=Object.keys(counties).sort((a,b)=>counties[a].name.localeCompare(counties[b].name,'sv'))
const display=(v:number|undefined)=>v===undefined?'–':v.toLocaleString('sv-SE')
const validValue=(v:unknown)=>typeof v==='number'&&Number.isInteger(v)&&v>=0
const west=new Set(['Jämtland','Dalarna','Värmland','Örebro','Västra Götaland','Jönköping','Halland','Kronoberg','Skåne'])
const palette=['#ddd5c4','#afc9ae','#83aa8c','#477e61','#194f3e']

const selectedDot=(_id:string)=>2.5

function shade(count:number,max:number){
 if(count<=0)return 0
 if(max<=1)return 3
 const ratio=count/max
 return ratio<=.25?1:ratio<=.5?2:ratio<.85?3:4
}

type Callout={id:string,left:boolean,x:number,y:number,labelX:number,labelY:number,width:number}

export default function Neighbours({join,refresh=0}:{join:(role:string)=>void,refresh?:number}){
 const [key,set]=useState(''),[query,Q]=useState(''),[hover,H]=useState('')
 const [stats,setStats]=useState<Stats|null>(null),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0)
 const stage=useRef<HTMLDivElement>(null)
 const [width,setWidth]=useState(0)
 useEffect(()=>{
  const el=stage.current
  if(!el)return
  const measure=()=>setWidth(Math.round(el.getBoundingClientRect().width))
  measure()
  const observer=new ResizeObserver(measure)
  observer.observe(el)
  return()=>observer.disconnect()
 },[])
 useEffect(()=>{
  const controller=new AbortController()
  setFailed(false)
  fetch(paymentsApiBase()+'/api/support/registration-map?v=exact-2',{signal:controller.signal,cache:'no-store'})
   .then(async r=>{
    if(!r.ok)throw new Error('Stats unavailable')
    const d=await r.json()
    if(!d||!validValue(d.total)||!validValue(d.unknown)||!Array.isArray(d.counties)||
       d.counties.some((c:CountyRow)=>!c||!counties[c.id]||!validValue(c.count)))throw new Error('Invalid stats')
    setStats(d as Stats)
   })
   .catch(()=>{if(!controller.signal.aborted)setFailed(true)})
  return()=>controller.abort()
 },[attempt,refresh])

 const counts=new Map((stats?.counties||[]).map(c=>[c.id,c.count]))
 const count=(k:string)=>counts.get(k)||0
 const max=Math.max(0,...(stats?.counties||[]).map(c=>c.count))
 const choose=(k:string)=>set(current=>current===k?'':k)
 const sorted=[...ids].sort((a,b)=>count(b)-count(a)||counties[a].name.localeCompare(counties[b].name,'sv'))
 const q=query.trim().toLocaleLowerCase('sv')
 const matches=q?sorted.filter(k=>counties[k].name.toLocaleLowerCase('sv').includes(q)):sorted

 const mobile=width>0&&width<560
 const w=width||760
 const mapHeight=mobile?Math.min(570,Math.max(440,w*1.55)):720
 const h=mapHeight+32
 const scale=mapHeight/760
 const mapWidth=geometry.mapWidth*scale
 const mapLeft=(w-mapWidth)/2
 const tx=mapLeft-geometry.mapLeft*scale
 const ty=16-24*scale
 const point=(k:string)=>({x:tx+shapes[k].x*scale,y:ty+shapes[k].y*scale})

 // Counties with registrations get a callout; the selected county is always named.
 const labeled=ids.filter(k=>stats&&(count(k)>0||k===key))
 const callouts:Callout[]=[]
 for(const left of [true,false]){
  const group=labeled.filter(k=>west.has(k)===left).sort((a,b)=>shapes[a].y-shapes[b].y)
  const gap=mobile?58:32
  const placed=group.map(k=>({id:k,y:Math.max(30,Math.min(h-30,point(k).y))}))
  for(let i=1;i<placed.length;i++)placed[i].y=Math.max(placed[i].y,placed[i-1].y+gap)
  if(placed.length){
   placed[placed.length-1].y=Math.min(placed[placed.length-1].y,h-30)
   for(let i=placed.length-2;i>=0;i--)placed[i].y=Math.min(placed[i].y,placed[i+1].y-gap)
  }
  for(const item of placed){
   const k=item.id,p=point(k)
   const side=Math.max(76,(w-mapWidth)/2)
   const labelWidth=mobile?Math.min(132,Math.max(76,side+18)):Math.min(180,Math.max(110,side-18))
   const labelX=left
    ?(mobile?2:Math.max(2,mapLeft-labelWidth-28))
    :(mobile?w-labelWidth-2:Math.min(w-labelWidth-2,mapLeft+mapWidth+28))
   callouts.push({id:k,left,x:p.x,y:p.y,labelX,labelY:item.y,width:labelWidth})
  }
 }

 // Name the large northern counties directly on the map when no callout covers them.
 const internal=['Norrbotten','Västerbotten','Jämtland','Västernorrland','Dalarna','Västra Götaland'].filter(k=>!labeled.includes(k)&&count(k)===0)

 return <section id="karta" className="neighbours swedenSection">
  <div className="swHeader">
   <div className="tag"><i/>Velio nära dig</div>
   <h2>Hur många har gått med?</h2>
   <div className="swTotal nearSummary" aria-live="polite">
    {stats?<>
     <strong>{display(stats.total)}</strong>
     <span>{stats.total===1?'registrerad person i Sverige':'registrerade personer i Sverige'}</span>
    </>:failed?
     <p>Antalet registrerade kunde inte hämtas. <button type="button" className="swLink" onClick={()=>setAttempt(a=>a+1)}>Försök igen</button></p>:
     <p>Hämtar antal registrerade…</p>}
   </div>
  </div>

  <div className="swCanvas" ref={stage} style={{height:h}}>
   {width>0&&<>
    <svg className="swSvg" width={w} height={h} viewBox={'0 0 '+w+' '+h} aria-label="Karta över Sverige med registrerade personer per län">
     <g transform={'translate('+tx+' '+ty+') scale('+scale+')'}>
      {ids.map(k=>{
       const level=shade(count(k),max)
       const title=counties[k].name+(stats?' · '+display(count(k))+' registrerade':'')
       return <path key={k} d={shapes[k].path} className={'swCounty'+(key===k?' selected':'')+(hover===k?' hovered':'')}
        fill={palette[level]} fillRule="evenodd" vectorEffect="non-scaling-stroke"
        role="button" tabIndex={0} aria-label={title} aria-pressed={key===k}
        onClick={()=>choose(k)} onMouseEnter={()=>H(k)} onMouseLeave={()=>H('')}
        onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(k)}}}>
        <title>{title}</title>
       </path>
      })}
      {key&&shapes[key]&&<path d={shapes[key].path} className="swOutline" fill="none" vectorEffect="non-scaling-stroke" pointerEvents="none"/>}
     </g>
     {internal.map(k=>{
      const p=point(k)
      const r=shapes[k].radius*scale
      const fits=k.length*(mobile?3:3.5)<=r*1.8
      if(!fits)return null
      return <text key={k} x={p.x} y={p.y} textAnchor="middle" dominantBaseline="middle" className="swInternal" pointerEvents="none">{k}</text>
     })}
     {callouts.map(c=>{
      const end=c.left?c.labelX+c.width:c.labelX
      // Use the visible label edge; the HTML label is aligned toward the map.
      const labelEnd=c.left?c.labelX+c.width:c.labelX
      return <path key={c.id} className={'swLeader'+(count(c.id)>0?' active':'')} d={'M'+c.x+' '+c.y+' L'+((c.left?Math.max(end,Math.min(c.x-8,mapLeft+mapWidth*.12)):Math.min(labelEnd,Math.max(c.x+8,mapLeft+mapWidth*.88))))+' '+c.labelY+' L'+labelEnd+' '+c.labelY} pointerEvents="none"/>
     })}
     {callouts.filter(c=>count(c.id)===0).map(c=><circle key={'dot-'+c.id} cx={c.x} cy={c.y} r={selectedDot(c.id)} className={'swDot'+(key===c.id?' active':'')} pointerEvents="none"/>)}
     {callouts.filter(c=>count(c.id)>0).map(c=>{
      const n=count(c.id),txt=display(n)
      const radius=mobile?15:17
      const bw=Math.max(radius*2,txt.length*(mobile?9:10)+14)
      return <g key={'badge-'+c.id} className="swBadge" onClick={()=>choose(c.id)} aria-hidden="true">
       <rect x={c.x-bw/2} y={c.y-radius} width={bw} height={radius*2} rx={radius}/>
       <text x={c.x} y={c.y+1} textAnchor="middle" dominantBaseline="central">{txt}</text>
      </g>
     })}
    </svg>
    {callouts.map(c=><button type="button" key={c.id} className={'swCallout '+(c.left?'left':'right')+(count(c.id)>0?' active':'')}
      style={{left:c.labelX,top:c.labelY,width:c.width}} onClick={()=>choose(c.id)}
      aria-label={counties[c.id].name+' · '+display(count(c.id))+' registrerade'}>
      <span>{c.id}</span>
    </button>)}
   </>}
  </div>

  <div className="swLegend" aria-label="Färgskala: fler registrerade ger mörkare färg">
   <span>0</span>
   {palette.map((color,i)=><i key={color} style={{background:color,marginRight:i===0?8:0}}/>)}
   <span>Fler registrerade</span>
  </div>
  <div className="swDetail" aria-live="polite">
   {key?<><span><b>{counties[key].name}</b> · {stats?display(count(key))+' registrerade':'–'}</span><button type="button" className="swLink" onClick={()=>set('')}>Visa hela Sverige</button></>:
    <span>{hover&&stats?<><b>{counties[hover].name}</b> · {display(count(hover))} registrerade</>:'Välj ett län på kartan eller i listan.'}</span>}
  </div>
  {stats&&<p className="swUnknown">Registrerade utan känt område: <b>{display(stats.unknown)}</b></p>}

  <div className="swList">
   <div className="swListHead">
    <h3>Registrerade per län</h3>
    <label className="swSearch"><Search size={18}/><input aria-label="Sök län" placeholder="Sök län" value={query} onChange={e=>Q(e.target.value)}/></label>
   </div>
   <div className="swGrid" aria-label="Registrerade per län">
    {matches.map(k=><button type="button" key={k} aria-pressed={key===k} onClick={()=>choose(k)}>
     <span className="swCountyName"><span className="swFull">{counties[k].name}</span><span className="swShort">{k}</span></span><b className={count(k)>0?'active':''}>{stats?display(count(k)):'–'}</b>
    </button>)}
    {!matches.length&&<p>Inget län matchar din sökning.</p>}
   </div>
  </div>
  <button type="button" className="nearJoin swJoin" onClick={()=>join('help')}>Bli hjälpare <ArrowRight size={18}/></button>
  <small className="swNote">Varje registrerad person räknas en gång, utifrån föranmälan eller sparat område. <span>Länsgränser: <a href="https://github.com/okfse/sweden-geojson">sweden-geojson</a> · Ortsdata: <a href="https://www.geonames.org/">GeoNames</a> <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></span></small>
 </section>
}
