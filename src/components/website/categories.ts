export const categories='Handla och hjälp|Städning|Trädgård & utemiljö|Flytt & transport|Montering & småfix|Reparationer|El & installation|VVS & värme|Renovering & bygg|Säkerhet|Barn, omsorg & djur|Tillsyn & ankomst|Annat'.split('|')
export function toggleService(value:string, service:string) {
 const selected=new Set(value.split('|'))
 if(selected.has(service)) selected.delete(service)
 else selected.add(service)
 return categories.filter(item=>selected.has(item)).join('|')
}
export function validServices(value:string,role:string){
 const selected=value.split('|')
 return (role==='help'||selected.length===1) && new Set(selected).size===selected.length && selected.every(item=>categories.includes(item))
}
