import data from './areas.json'
export const areas=data as Record<string,(string|number)[]>
export const town=(k:string)=>String(areas[k][0]).split(', ')[0]
export const groups:Record<string,string[]>={}
for(const k of Object.keys(areas)) (groups[town(k)]??=[]).push(k)
