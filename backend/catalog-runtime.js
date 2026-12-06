import { EQUIPMENT_CATALOG } from './equipment-approved-catalog.js';
export function buildRuntimeCatalog(){
  const {fixtures,accessories,kits}=structuredClone(EQUIPMENT_CATALOG);
  const fixtureIds=new Set(fixtures.map(f=>f.id)),seen=new Set(),duplicateAccessoryIds=[],missingAccessoryFixtureIds=[];
  for(const accessory of accessories){
    if(seen.has(accessory.id))duplicateAccessoryIds.push(accessory.id);
    seen.add(accessory.id);
    for(const id of accessory.compatibleWith||[])if(!fixtureIds.has(id))missingAccessoryFixtureIds.push({accessoryId:accessory.id,fixtureId:id});
  }
  return {fixtures,accessories,kits,integrity:{duplicateAccessoryIds,missingAccessoryFixtureIds}};
}
