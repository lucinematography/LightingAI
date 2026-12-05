(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('./core.cjs'));else root.LightingAISceneRenderAdapter=factory(root.LightingAIScenePlannerCore);})(typeof globalThis==='object'?globalThis:this,function(core){
'use strict';
const SCHEMA='lightingai-render-snapshot/2',axis='X_RIGHT_Y_BACK_Z_UP',MATRIX={A:[5000,80,50],B:[3200,70,35],C:[6500,80,20],D:[5000,90,10]},hex=/^[a-f0-9]{64}$/;
const clone=x=>JSON.parse(core.canonicalJson(x)),hash=x=>core.sha256(core.canonicalJson(x)),round=x=>x===null?null:Math.round(x*1e12)/1e12;
function freeze(x){if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x)}return x}
function number(x,min,max,nullable=false){if(nullable&&x===null)return;if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)throw Error('INVALID_NUMBER');}
function vec(x,nullable=false){if(!Array.isArray(x)||x.length!==3)throw Error('INVALID_VECTOR');x.forEach(v=>number(v,-10000,10000,nullable));return x}
const toEngine=p=>(vec(p),[p[0],p[2],-p[1]]),fromEngine=p=>(vec(p),[p[0],-p[2],p[1]]);
function direction(az,el){if(az===null||el===null)return [null,null,null];const a=az*Math.PI/180,e=el*Math.PI/180;return [Math.cos(e)*Math.cos(a),Math.cos(e)*Math.sin(a),Math.sin(e)]}
function target(position,az,el,distance){const d=direction(az,el);return position.map((v,i)=>v===null||d[i]===null||distance===null?null:round(v+d[i]*distance))}
function knownPosition(o,w,d,z){return [w===null?null:round(o.x*w/100),d===null?null:round(o.y*d/100),z==null?null:z]}
function parameterPayload(v){return {version:1,id:v.id,baseSceneId:v.baseSceneId,baseRevisionId:v.baseRevisionId,basePlanHash:v.basePlanHash,presetVersion:v.presetVersion,keyId:v.keyId,fillId:v.fillId,lights:v.lights}}
function createSnapshot(context,config,variant='A'){
 core.canonicalJson(config);if(context?.schema!=='lightingai-studio-scene-context/1'||!context.plan.current)throw Error('SCENE_CONTEXT_REQUIRED');
 const r=context.plan.current;core.verifyRevision(r);if(context.plan.revisionId!==r.revisionId||context.plan.planHash!==r.planHash)throw Error('STALE_CONTEXT');
 number(config.exposure,.35,2.5);number(config.whiteBalanceK,2500,10000);number(config.aspect,.2,5);if(!hex.test(config.assetManifestHash)||config.rendererVersion!=='three-r187-r5/1'||!['MOBILE','HIGH'].includes(config.profile))throw Error('INVALID_RENDER_CONFIG');
 const p=r.plan,sp=p.spatialScene||{},layout=p.spatialLayout||{},w=p.geometry.widthM??null,d=p.geometry.depthM??null,h=layout.roomHeightM??null;
 [w,d,h].forEach(v=>number(v,.1,100,true));
 const key=p.lights.find(l=>l.role==='key'),fill=p.lights.find(l=>l.role==='fill');let v;
 if(variant==='MANUAL'){v={version:1,id:'MANUAL',baseSceneId:r.sceneId,baseRevisionId:r.revisionId,basePlanHash:r.planHash,presetVersion:'R45-MANUAL/1',keyId:key?.id||null,fillId:fill?.id||null,lights:p.lights.map(l=>({id:l.id,fixtureId:l.fixtureId,kelvin:l.kelvin,intensityPct:l.intensityPct}))};v.parameterHash=hash(parameterPayload(v));v.variantId='variant-MANUAL-'+v.parameterHash;}
 else{if(!MATRIX[variant])throw Error('UNKNOWN_VARIANT');v=core.createLightingVariants(r,{approved:true,presetVersion:'R3-USER-APPROVED-2026-12-04',keyId:key?.id,fillId:fill?.id}).variants.find(x=>x.id===variant);core.validateLightingVariant(r,v);}
 const lights=p.lights.map(l=>{
  const b=config.assetBindings.find(b=>b.id===l.id&&b.fixtureId===l.fixtureId);if(!b)throw Error('BLOCKED_ASSET_BINDING');
  const values=v.lights.find(x=>x.id===l.id),dir=(layout.lightDirections||[]).find(x=>x.lightId===l.id),az=dir?.azimuthDeg??null,el=l.verticalTiltDeg??null,dist=l.distanceM??null,position=knownPosition(l,w,d,l.heightM??null),aim=target(position,az,el,dist),offset=b.emitterOffsetM;
  number(offset,0,1,true);const dv=direction(az,el),emitter=position.map((x,i)=>x===null||dv[i]===null||offset===null?null:round(x+dv[i]*offset));
  if(b.rangeK&&values.kelvin!==null&&(values.kelvin<b.rangeK[0]||values.kelvin>b.rangeK[1]))throw Error('BLOCKED_CCT');
  return {id:l.id,role:l.role,fixtureId:l.fixtureId,name:l.fixtureName,assetId:b.assetId,modifierId:l.modifier||null,position,emitterPosition:emitter,target:aim,emitterOffsetM:offset,azimuthDeg:az,elevationDeg:el,distanceM:dist,reachM:null,beamAngleDeg:dir?.spreadDeg??null,cct:values.kelvin,intensityPct:values.intensityPct,rangeK:b.rangeK,visualGain:b.visualGain,positionStatus:'ESTIMATED',geometryStatus:sp.lightGeometry?.find(x=>x.lightId===l.id)?.state||'UNKNOWN',photometricStatus:'NOT_VALIDATED'};
 });
 const actors=p.actors.map(a=>{const g=sp.actors?.find(x=>x.actorId===a.id),presentation=config.actorPresentation.find(x=>x.id===a.id);return {id:a.id,position:knownPosition(a,w,d,g?.baseZ??null),height:g?.bodyHeightM??null,azimuthDeg:g?.azimuthDeg??null,posture:g?.posture||'unknown',status:g?.state||'UNKNOWN',presentation:presentation||null}});
 const cg=sp.camera||{},cp=knownPosition(p.camera,w,d,layout.cameraHeightM??null),horizontal=cg.horizontalFovDeg??null,fov=horizontal===null?null:round(2*Math.atan(Math.tan(horizontal*Math.PI/360)/config.aspect)*180/Math.PI),camera={id:'CAM',position:cp,target:target(cp,cg.azimuthDeg??null,cg.elevationDeg??null,config.cameraTargetDistanceM??null),fovVerticalDeg:fov,aspect:config.aspect,parameters:clone(p.cameraSettings||{}),focalLengthMm:null,sensorWidthMm:null,status:cg.state||'UNKNOWN'};
 const furniture=(sp.furniture||[]).map(f=>({id:f.id,position:[f.x,f.y,f.z],size:[f.widthM,f.depthM,f.heightM],azimuthDeg:f.azimuthDeg,status:f.state}));
 const snap={schema:SCHEMA,contractVersion:2,workspaceId:context.workspace.id,planSceneId:r.sceneId,revisionId:r.revisionId,planHash:r.planHash,lightPlotRevisionId:r.lightPlotRevisionId,axis,units:'m',geometry:{walls:clone(sp.walls||[]),openings:clone(sp.openings||[])},room:{width:w,depth:d,height:h,status:sp.room?.state||'UNKNOWN',dimensionStatus:{width:w===null?'UNKNOWN':p.geometry.measured?'CONFIRMED':'ESTIMATED',depth:d===null?'UNKNOWN':p.geometry.measured?'CONFIRMED':'ESTIMATED',height:h===null?'UNKNOWN':'ESTIMATED'},presentation:clone(config.roomPresentation)},actors,camera,lights,furniture,renderSettings:{exposure:config.exposure,whiteBalanceK:config.whiteBalanceK,profile:config.profile,aspect:config.aspect,toneMapping:'R431-local-ACES-approximation',physicalPhotometry:false,...(config.lookVersion?{lookVersion:config.lookVersion}:{})},assetManifestHash:config.assetManifestHash,rendererVersion:config.rendererVersion,assetModelVersion:'r431-glb-unmodified',variantId:v.variantId,variantLabel:variant,parameterHash:v.parameterHash,variantParameters:parameterPayload(v),sourcePhotoHash:null,physicalPhotometry:false};
 snap.renderable=lights.every(l=>l.assetId&&l.emitterOffsetM!==null)&&[w,d,h,fov,...cp,...camera.target,...lights.flatMap(l=>[...l.position,...l.target,l.cct,l.intensityPct,l.beamAngleDeg]),...actors.flatMap(a=>[...a.position,a.height])].every(x=>typeof x==='number'&&Number.isFinite(x));snap.snapshotHash=hash(snap);validateSnapshot(snap);return freeze(snap);
}
function validateSnapshot(s){
 if(s?.schema!==SCHEMA||s.contractVersion!==2||s.axis!==axis||s.units!=='m'||s.physicalPhotometry!==false||!hex.test(s.snapshotHash)||!hex.test(s.planHash)||!hex.test(s.assetManifestHash)||s.rendererVersion!=='three-r187-r5/1')throw Error('INVALID_SNAPSHOT');
 if(s.renderSettings.lookVersion!==undefined&&s.renderSettings.lookVersion!=='R6-PBR/1')throw Error('UNKNOWN_LOOK_VERSION');
 const copy=clone(s);delete copy.snapshotHash;if(hash(copy)!==s.snapshotHash)throw Error('SNAPSHOT_SHA_MISMATCH');
 if(s.variantParameters.baseRevisionId!==s.revisionId||s.variantParameters.basePlanHash!==s.planHash||s.variantParameters.baseSceneId!==s.planSceneId||hash(s.variantParameters)!==s.parameterHash||s.variantId!=='variant-'+s.variantLabel+'-'+s.parameterHash)throw Error('PARAMETER_BINDING_MISMATCH');
 for(const l of s.lights){vec(l.position,true);vec(l.target,true);vec(l.emitterPosition,true);const v=s.variantParameters.lights.find(x=>x.id===l.id);if(!v||v.fixtureId!==l.fixtureId||v.kelvin!==l.cct||v.intensityPct!==l.intensityPct)throw Error('LIGHT_PARAMETER_MISMATCH');}
 if(MATRIX[s.variantLabel]){const k=s.lights.find(x=>x.id===s.variantParameters.keyId),f=s.lights.find(x=>x.id===s.variantParameters.fillId),v=MATRIX[s.variantLabel];if(!k||!f||k.cct!==v[0]||f.cct!==v[0]||k.intensityPct!==v[1]||f.intensityPct!==v[2])throw Error('APPROVED_PRESET_MISMATCH');}
 return true;
}
function toScene(s){validateSnapshot(s);if(!s.renderable)throw Error('UNRENDERABLE_UNKNOWN_METRICS');return {schema:'lightingai-spatial-render/1',synthetic:false,units:'m',axis,room:{width:s.room.width,depth:s.room.depth,height:s.room.height,...clone(s.room.presentation)},furniture:s.furniture.map(f=>({id:f.id,position:f.position.slice(),size:f.size.slice()})),actors:s.actors.map(a=>({id:a.id,position:a.position.slice(),height:a.height,kind:a.presentation?.kind||'synthetic-adult',turnDeg:a.presentation?.turnDeg||0})),camera:{id:'CAM',position:s.camera.position.slice(),target:s.camera.target.slice(),fov:s.camera.fovVerticalDeg,illustrativeModel:true},lights:s.lights.map(l=>({id:l.id,role:l.role,fixtureId:l.fixtureId,name:l.name,position:l.position.slice(),target:l.target.slice(),cct:l.cct,percent:l.intensityPct,rangeK:l.rangeK,angleDeg:l.beamAngleDeg,visualGain:l.visualGain,modifier:l.modifierId||'',illustrativeModel:true,emitterOffsetM:l.emitterOffsetM})),referenceExposure:s.renderSettings.exposure,referenceWhiteBalanceK:s.renderSettings.whiteBalanceK,snapshotHash:s.snapshotHash,revisionId:s.revisionId,variantId:s.variantId,parameterHash:s.parameterHash};}
function appendRevision(plan,parent){const r={schemaVersion:1,sceneId:parent.sceneId,parentRevisionId:parent.revisionId,sequence:parent.sequence+1,nextLightId:parent.nextLightId,plan,planHash:core.planHash(plan)};r.revisionId='rev-'+hash({schemaVersion:r.schemaVersion,sceneId:r.sceneId,parentRevisionId:r.parentRevisionId,sequence:r.sequence,nextLightId:r.nextLightId,planHash:r.planHash});r.lightPlotRevisionId='plot-'+r.revisionId.slice(4);core.verifyRevision(r);return r;}
function editWorkspace(workspace,config,edit){
 const w=clone(workspace),parent=w.revisions.at(-1);core.restoreRevisions(w.revisions);core.canonicalJson(edit);const p=clone(parent.plan),dims=[p.geometry.widthM,p.geometry.depthM,p.spatialLayout?.roomHeightM];if(dims.some(v=>!Number.isFinite(v)))throw Error('UNKNOWN_ROOM_DIMENSIONS');
 const before=core.canonicalJson(p),g=p.spatialScene;if(!g)throw Error('UNKNOWN_SPATIAL_GEOMETRY');
 let item;
 if(edit.kind==='actor'){item=p.actors.find(a=>a.id===edit.id);if(!item)throw Error('UNKNOWN_ACTOR');}
 else if(edit.kind==='light'){item=p.lights.find(l=>l.id===edit.id);if(!item)throw Error('UNKNOWN_LIGHT');}
 else if(edit.kind==='camera')item=p.camera;else throw Error('UNKNOWN_EDIT_KIND');
 if(edit.position){vec(edit.position);edit.position.forEach((v,i)=>number(v,0,dims[i]));const [x,y,z]=edit.position;number(x/dims[0]*100,5,95);number(y/dims[1]*100,5,95);item.x=round(x/dims[0]*100);item.y=round(y/dims[1]*100);if(edit.kind==='actor')g.actors.find(a=>a.actorId===edit.id).baseZ=z;else if(edit.kind==='camera')p.spatialLayout.cameraHeightM=z;else item.heightM=z;}
 if(edit.cct!==undefined){if(edit.kind!=='light')throw Error('CCT_REQUIRES_LIGHT');number(edit.cct,1000,20000);const b=config.assetBindings.find(b=>b.id===edit.id);if(!b?.rangeK||edit.cct<b.rangeK[0]||edit.cct>b.rangeK[1])throw Error('BLOCKED_CCT');item.kelvin=edit.cct;}
 if(edit.intensityPct!==undefined){if(edit.kind!=='light')throw Error('INTENSITY_REQUIRES_LIGHT');number(edit.intensityPct,0,100);item.intensityPct=edit.intensityPct;}
 if(core.canonicalJson(p)===before)throw Error('NO_CHANGE');p.source='local';p.summary='Synthetic R4.5 local edit; not a new AI analysis';p.rationale='';
 // Reuse the existing revision payload and strict validation; no second scene database.
 const child=appendRevision(p,parent);w.revisions.push(child);core.restoreRevisions(w.revisions);return freeze(w);
}
return {SCHEMA,createSnapshot,validateSnapshot,toScene,toEngine,fromEngine,editWorkspace,hash,freeze};
});
