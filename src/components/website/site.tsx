/* eslint-disable @typescript-eslint/no-explicit-any -- ported unchanged from Julia's site zip */
'use client'
import './website.css'
import {useState as S,useEffect as E,useRef} from 'react'
import {Smartphone,IdCard,ArrowLeft,ClipboardPlus,Handshake,CircleCheckBig,ArrowRight,ArrowUpRight,ChevronDown,Users,MapPin,BriefcaseBusiness,Search,Plus,Minus,LocateFixed,ShoppingBag,Brush,Flower2,Truck,Hammer,Wrench,Zap,Droplet,PaintRoller,Shield,Heart,KeyRound,Ellipsis,Check,Menu,X} from 'lucide-react'
import data from './areas.json'
const areas=data as Record<string,(string|number)[]>
import {categories,toggleService,validServices} from './categories'
const icons=[ShoppingBag,Brush,Flower2,Truck,Hammer,Wrench,Zap,Droplet,PaintRoller,Shield,Heart,KeyRound,Ellipsis]
import Neighbours from './Neighbours'
import {useWebsiteAccount,WebsiteLogin,WebsiteAccountGates,WebsiteHelperId} from './account'
import {useVelio} from '@/lib/velio/store'
import {HELPER_ENTRY_PATH,openWebsiteHelper} from '@/lib/velio/helper-entry-link'
function Timer(){
const [t,T]=S<number|null>(null)
E(()=>{const tick=()=>T(Math.max(0,Math.ceil((Date.parse('2027-02-01T00:00:00+01:00')-Date.now())/1000)));tick();const id=setInterval(tick,1000);return()=>clearInterval(id)},[])
return <div className="timer">{['Dagar','Timmar','Minuter','Sekunder'].map((l,i)=><div key={l}><strong>{t===null?'–':String(Math.floor(t/[86400,3600,60,1][i])%[10000,24,60,60][i]).padStart(2,'0')}</strong>{l}</div>)}</div>}
function Done({job,close,verify}:{job:boolean,close:()=>void,verify:()=>void}){
const [n,N]=S(0);const msg=job?'Ditt uppdrag är sparat!':'Du är föranmäld som hjälpare!'
E(()=>{const id=setTimeout(()=>{const a=setInterval(()=>N(v=>{if(v>=msg.length)clearInterval(a);return v+1}),44)},1350);return()=>clearTimeout(id)},[])
return <div className="done" role="dialog" aria-modal="true"><div className="tick"><Check size={48}/></div><h2>{msg.slice(0,n)}</h2>{n>=msg.length&&<div><p>{job?'Du har förberett ditt uppdrag inför premiären. Det är sparat på ditt VELIO-konto och ännu inte publicerat.':'Din föranmälan är sparad på ditt VELIO-konto. Snart kan du hitta uppdrag nära dig.'} {job?'Fortsätt i VELIO för att publicera det.':'Vill du ta uppdrag? Gör ID-kontrollen här, så är den redan klar i appen.'}</p>{!job&&<button type="button" className="verify" onClick={verify}>ID-kontroll för hjälpare <ArrowUpRight size={17}/></button>}<a className="verify" href={job?"/app/":HELPER_ENTRY_PATH}>Öppna VELIO <ArrowUpRight size={17}/></a><button className="primary" autoFocus onClick={close}>Till startsidan <ArrowRight/></button></div>}</div>}
const empty={category:'',details:'',role:'job',street:'',zip:'',city:'',budget:'offer'}
type Values=typeof empty
function Address({f,edit}:{f:Values,edit:(v:Partial<Values>)=>void}){
const [list,L]=S<any[]>([]),[query,Q]=S(''),[hint,H]=S('')
E(()=>{L([]);H('');if(query.trim().length<4)return
const c=new AbortController(),t=setTimeout(async()=>{
try{H('Söker…')
const r=await fetch('https://photon.komoot.io/api/?countrycode=se&limit=8&q='+encodeURIComponent(query),{signal:c.signal,referrerPolicy:'no-referrer'})
if(!r.ok)throw Error()
const seen=new Set(),a=(await r.json() as any).features.map(({properties:p}:any)=>({street:[p.street||p.name,p.housenumber].filter(Boolean).join(' '),zip:(p.postcode||'').replace(/\D/g,'').slice(0,5),city:p.city||p.locality||p.district||p.county||'',country:p.countrycode})).filter((v:any)=>{const k=JSON.stringify(v);if(v.country!=='SE'||!v.street||seen.has(k))return false;seen.add(k);return true})
if(!c.signal.aborted){L(a);H(a.length?'':'Fyll i adressen manuellt.')}
}catch{if(!c.signal.aborted)H('Adressökningen är inte tillgänglig. Fyll i adressen nedan.')}
},450)
return()=>{c.abort();clearTimeout(t)}},[query])
function select(v:any){edit({street:v.street,zip:v.zip,city:v.city});Q('');L([])}
return <><label>Gatuadress<input required autoComplete="street-address" value={f.street} placeholder="Gata, nummer och ort" maxLength={145} onChange={e=>{edit({street:e.target.value,zip:'',city:''});Q(e.target.value)}} onKeyDown={e=>{if(e.key==='Escape')Q('');if(e.key==='Enter'&&list.length){e.preventDefault();select(list[0])}}}/></label>
{list.length>0&&<div className="suggest">{list.map((v,i)=><button type="button" key={i} onClick={()=>select(v)}><MapPin size={16}/>{v.street}, {v.zip} {v.city}</button>)}</div>}
{hint&&<small role="status">{hint}</small>}
<div className="postal"><label>Postnummer<input required inputMode="numeric" autoComplete="postal-code" placeholder="123 45" value={f.zip} onChange={e=>{const zip=e.target.value.replace(/\D/g,'').slice(0,5);edit({zip,city:f.city||String(areas[zip.slice(0,3)]?.[0]||'').split(',')[0]})}}/></label><label>Ort<input required autoComplete="address-level2" placeholder="Ort" maxLength={120} value={f.city} onChange={e=>edit({city:e.target.value})}/></label></div>
<small>Adressförslag från Photon © OpenStreetMap. Bara ditt postområde visas på kartan.</small></>}
function Steps({finish,role,onLogin,account}:{finish:(job:boolean)=>void,role:string,onLogin:()=>void,account:{name:string}}){
const [f,F]=S({...empty,role}),[step,G]=S(0),[back,R]=S(false),[error,H]=S(''),[busy,B]=S(false),saving=useRef(false),legacy=useRef<Values|null>(null)
const [hasLegacy,L]=S(false)
const job=f.role==='job',edit=(v:Partial<Values>)=>{H('');F(p=>({...p,...v}))}
const selected=f.category?f.category.split('|'):[]
const summary=selected.length>1?selected.length+' tjänster':f.category
const go=(n:number)=>{R(n<step);G(n);H('');requestAnimationFrame(()=>document.getElementById('form')?.scrollIntoView({block:'start',behavior:'smooth'}))}
const loggedIn=useVelio(s=>s.loggedIn)
// Recover a pre-registration that the previous website saved only in this browser.
E(()=>{try{const raw=localStorage.getItem('velio-website-draft');if(!raw)return
const d=JSON.parse(raw)
if(!d||typeof d!=='object'||d.role!==role)return
const str=(v:unknown)=>typeof v==='string'?v:''
if(!validServices(str(d.category),role))return
legacy.current={category:str(d.category),details:str(d.details),role,street:str(d.street),zip:str(d.zip),city:str(d.city),budget:str(d.budget)||'offer'}
L(true)}catch{ /* Ignore an unreadable old draft. */ }},[role])
async function submit(e:React.FormEvent<HTMLFormElement>){
e.preventDefault()
if(step===0)return
if(step===1){if(!f.details.trim())return H('Skriv en kort beskrivning.');return go(2)}
if(step===2){if(!/^\d{5}$/.test(f.zip)||!areas[f.zip.slice(0,3)])return H('Kontrollera ditt svenska postnummer.');if(!f.city.trim()||!f.street.trim())return H('Fyll i hela adressen.');return go(3)}
if(!loggedIn){onLogin();return}
if(saving.current)return
if(!validServices(f.category,f.role)){go(0);return H('Välj tjänst.')}
if(!f.details.trim()){go(1);return H('Skriv en kort beskrivning.')}
if(!/^\d{5}$/.test(f.zip)||!areas[f.zip.slice(0,3)]||!f.city.trim()||!f.street.trim()){go(2);return H('Fyll i hela adressen.')}
saving.current=true;B(true);H('')
try{
const {savePreregistration}=await import('@/lib/velio/preregistration')
await savePreregistration(f)
finish(job)
}catch(e){
const code=(e as {code?:string})?.code
if(code==='signed-out')onLogin()
H(code==='signed-out'?'Logga in först.':'Det gick inte att spara din föranmälan. Försök igen.')
}finally{saving.current=false;B(false)}}
return <form onSubmit={submit}>
<div className="progress">{step>0&&<button type="button" disabled={busy} onClick={()=>go(step-1)}><ArrowLeft size={17}/> Tillbaka</button>}<span>{step?summary:job?'Välj tjänst':'Välj tjänster'} · {step+1} av 4</span></div>
<div className="bar"><div style={{width:25*(step+1)+'%'}}/></div>
<div key={step} className={'slide '+(back?'reverse':'')} aria-live="polite">
{step===0?<><div className="roles">{['Få hjälp med','Bli hjälpare'].map((s,i)=><button type="button" key={i} aria-pressed={i===0?job:!job} onClick={()=>{if((i===0)!==job)edit({...empty,role:i?'help':'job'})}}>{s}</button>)}</div>
<h2>{job?'Vad behöver du hjälp med?':'Vad kan du hjälpa till med?'}</h2>{!job&&<div className="multi-tools"><span>Välj en eller flera tjänster</span>
<button type="button" onClick={()=>edit({category:selected.length===categories.length?'':categories.join('|')})}>{selected.length===categories.length?'Rensa alla':'Välj alla'}</button></div>}
{hasLegacy&&<button type="button" className="primary" onClick={()=>{if(legacy.current){F(legacy.current);L(false);go(3)}}}><ClipboardPlus size={20}/>Fortsätt med tidigare föranmälan<ArrowRight/></button>}
<div className="grid">{categories.map((s,i)=>{
 const chosen=selected.includes(s)
 const Icon=!job&&chosen?Check:icons[i]
 return <button key={s} type="button" aria-pressed={chosen} onClick={()=>{
 if(job){edit({category:s});go(1)}
 else edit({category:toggleService(f.category,s)})
 }}><Icon/>{s}</button>
})}</div>
{!job&&<button type="button" className="primary multi-next" disabled={!selected.length} onClick={()=>go(1)}>
<span aria-live="polite">Fortsätt{selected.length?' ('+selected.length+')':''}</span><ArrowRight/></button>}</>:<div className="fields">
{step===1?<><h2>{job?'Beskriv ditt uppdrag':'Berätta om din erfarenhet'}</h2><textarea required aria-label="Beskrivning" maxLength={900} placeholder={job?'Vad behöver du hjälp med och när?':'Vad är du bra på och när kan du hjälpa till?'} value={f.details} onChange={e=>edit({details:e.target.value})}/>
{job&&<><strong>Hur vill du sätta priset?</strong><div className="price">{['Låt hjälpare ge prisförslag','Ange min budget'].map((v,i)=><button key={v} type="button" aria-pressed={i?f.budget!=='offer':f.budget==='offer'} onClick={()=>edit({budget:i?'':'offer'})}>{v}</button>)}</div>{f.budget!=='offer'&&<label>Budget för hela uppdraget (kr)<input type="number" step="1" min="1" max="9999999" required placeholder="1 500" value={f.budget} onChange={e=>edit({budget:e.target.value})}/></label>}</>}</>:step===2?<><h2>{job?'Var ska jobbet göras?':'Var utgår du från?'}</h2><Address f={f} edit={edit}/></>:<>
<div className="login">
<h2>{loggedIn?'Du är inloggad':'Logga in'}</h2>
{loggedIn?<p className="signed">{account.name?'Inloggad som '+account.name+'.':'Ditt VELIO-konto är klart.'} Tryck på {job?'Spara uppdraget':'Slutför föranmälan'}.</p>:<><p className="signed">Logga in eller skapa ditt VELIO-konto. Samma konto används i appen.</p><button type="button" className="provider" onClick={onLogin}>Logga in eller skapa konto <ArrowRight size={17}/></button></>}
</div></>}
{error&&<div role="alert">{error}</div>}
{(step<3||loggedIn)&&<button className="primary" disabled={busy} type="submit">{busy?'Sparar…':step<3?'Fortsätt':job?'Spara uppdraget':'Slutför föranmälan'}<ArrowRight/></button>}</div>}</div></form>}
export default function Website(){
const [open,O]=S(false),[role,V]=S('job'),[done,D]=S(''),[menu,M]=S(false),[session,J]=S(0)
const stats:any=null;const account=useWebsiteAccount();const [login,SL]=S(false),[idOpen,SI]=S(false)
function reveal(r:string){M(false);V(r);O(true);setTimeout(()=>document.getElementById('form')?.scrollIntoView({block:'start',behavior:'smooth'}),260)}
return <><div className="velio-site"><header><a className="logo" href="/">VELIO</a><nav className={menu?'visible':''} onClick={()=>M(false)}><a href="#sa">Så funkar det</a><a href="#karta">Områdeskarta</a><a href="#om">Om Velio</a>{account.loggedIn&&<><a href="/app/">{account.name?'Hej '+account.name+' · Öppna VELIO':'Öppna VELIO'}</a><button className="menuLogout" onClick={()=>void account.logout()}>Logga ut</button></>}</nav><div className={'account'+(account.loggedIn?' signed':'')}>{account.loggedIn?<><a className="who" href="/app/" aria-label="Öppna VELIO">{account.name?'Hej '+account.name:'Mitt VELIO'} <ArrowUpRight size={15}/></a><button className="logout" onClick={()=>void account.logout()}>Logga ut</button></>:<button className="loginBtn" onClick={()=>SL(true)}>Logga in</button>}</div><button className="top" onClick={()=>openWebsiteHelper()}>Bli hjälpare <ArrowUpRight size={17}/></button><button className="menu" aria-label="Meny" onClick={()=>M(!menu)}>{menu?<X/>:<Menu/>}</button></header>
<main><section className="hero"><div><div className="tag"><i/> Lansering 1 februari 2027</div><h1>Sverige hjälper<br/><em>Sverige.</em></h1><p>Behöver du hjälp hemma eller vill du tjäna extra? Velio kopplar ihop dig med människor i ditt närområde.</p><div className="heroActions"><button type="button" className="choicePrimary" onClick={()=>reveal("job")}>Få hjälp med <ArrowRight size={20}/></button><button type="button" className="choiceSecondary" onClick={()=>reveal("help")}>Bli hjälpare</button></div></div><img src="/website/grannar.webp" alt="Två grannar hjälps åt med en flyttkartong"/></section>
<section className="launch"><h3>Vi lanserar om</h3><Timer/>{stats&&<div className="stats">{[Users,MapPin,BriefcaseBusiness].map((Icon,i)=><span key={i}><Icon/><b>{stats?.[['people','areas','jobs'][i]]??0}</b>{['föranmälda','områden','uppdrag'][i]}</span>)}</div>}
<button className="primary" aria-expanded={open} onClick={()=>open?O(false):reveal('job')}>{open?'Stäng föranmälan':'Föranmäl dig och lägg upp ett uppdrag'} <ChevronDown style={{transform:open?'rotate(180deg)':''}}/></button>
</section>
<div className={'fold '+(open?'open':'')} id="form" inert={!open}><div><Steps key={session+role} role={role} finish={job=>{D(job?'job':'help')}} onLogin={()=>SL(true)} account={account}/></div></div>
<Neighbours join={r=>r==='help'?openWebsiteHelper():reveal(r)}/>
<section id="sa"><h2>Så funkar Velio</h2><div>{[ClipboardPlus,Handshake,CircleCheckBig].map((Icon,i)=><article key={i}><span><Icon size={38} strokeWidth={1.6}/></span><h3>{['Du lägger upp ett uppdrag','En granne tar uppdraget','Jobbet blir gjort'][i]}</h3></article>)}</div></section>
<section id="om"><h2>Ett kvarter i taget.</h2><p>Någon på din gata har en ledig eftermiddag. Du har en bokhylla som behöver monteras. Med Velio kan ni hitta varandra, komma överens om ett pris och få jobbet gjort.</p><button className="top aboutHelper" onClick={()=>openWebsiteHelper()}>Bli hjälpare <ArrowUpRight/></button></section>
<footer><span className="logo">VELIO</span><a href="mailto:contact@velio.nu">contact@velio.nu</a><a href="https://velio.nu/privacy/">Integritet</a><a href="https://velio.nu/terms/">Villkor</a></footer></main>
{done&&<Done job={done==="job"} verify={()=>{D("");SI(true)}} close={()=>{D("");O(false);J(x=>x+1);window.scrollTo(0,0)}}/>}</div><WebsiteLogin open={login} onClose={()=>SL(false)}/><WebsiteAccountGates/><WebsiteHelperId open={idOpen} onClose={()=>SI(false)}/></>}
