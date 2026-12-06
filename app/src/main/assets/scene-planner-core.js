(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LightingAIScenePlannerCore = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  var VERSION = 3;
  var MAX_LIGHTS = 16;
  function cameraInput(data) {
    data=data&&typeof data==='object'?data:{};
    return {
      fps:num(data.fps,1,120,null),
      shutterAngle:num(data.shutterAngle,11.25,360,null),
      aperture:num(data.aperture,0.7,32,null),
      iso:num(data.iso,50,25600,null),
      whiteBalanceK:num(data.whiteBalanceK,1700,20000,null),
      ndStops:num(data.ndStops,0,12,null),
      focalLengthMm:num(data.focalLengthMm,8,300,null)
    };
  }
  function shutterSeconds(settings){
    return settings.shutterAngle / (360 * settings.fps);
  }
  function exposureDeltaStops(settings,base){
    if(!settings||!base)return null;
    var a=shutterSeconds(settings),b=shutterSeconds(base);
    if(!a||!b||!settings.iso||!base.iso||!settings.aperture||!base.aperture)return null;
    var multiplier=(settings.iso/base.iso)*(a/b)*Math.pow(base.aperture/settings.aperture,2)*
      Math.pow(2,base.ndStops-settings.ndStops);
    return Number(Math.log2(multiplier).toFixed(2));
  }
  function cameraPlan(raw,input) {
    var baseIn=raw&&typeof raw==='object'?raw:{};
    var baseUser=cameraInput(baseIn);
    var base={
      fps:baseUser.fps||24,
      shutterAngle:baseUser.shutterAngle||180,
      aperture:baseUser.aperture||2.8,
      iso:baseUser.iso||800,
      whiteBalanceK:baseUser.whiteBalanceK||4300,
      ndStops:baseUser.ndStops==null?0:baseUser.ndStops,
      focalLengthMm:baseUser.focalLengthMm
    };
    var override=input&&input.cameraOverrides?input.cameraOverrides:{};
    var settings={};
    Object.keys(base).forEach(function(k) {
      settings[k]=override[k]==null?base[k]:override[k];
    });
    settings.shutterSeconds=Number(shutterSeconds(settings).toFixed(6));
    settings.exposureDeltaStops=exposureDeltaStops(settings,base);
    settings.apertureSource=override.aperture==null?'ai-estimate':'dop-override';
    settings.isoSource=override.iso==null?'ai-estimate':'dop-override';
    settings.provenance='NEIZMERENA PREPORUKA: bez pouzdanog svetlomera ekspozicija i osvetljenost nisu potvrđene';
    settings.referenceCamera=base;
    return settings;
  }
  function nightLook(value) { return value === 'Night' || value === 'Day for Night'; }
  function detectedNight(value) { return /noc|noć|noćna|noći|night|moonlight|mesečin|mese[cč]in|mesec|pono[cć]/i.test(String(value || '')); }
  function chooseLook(value, description, capture) {
    var look = str(value || 'Cinematic', 80);
    if (look === 'Cinematic' && detectedNight(description)) return capture === 'day' ? 'Day for Night' : 'Night';
    return look;
  }
  function confidence(value) { return ['low','medium','high'].indexOf(value)>=0 ? value : 'unknown'; }
  function coverage(value) {
    if (!Array.isArray(value)) return [];
    return value.slice(0,16).map(Number).filter(function(n){return Number.isInteger(n)&&n>=0&&n<=15;})
      .filter(function(n,i,arr){return arr.indexOf(n)===i;});
  }
  var ROLES = ['key', 'fill', 'backlight', 'ambient', 'background', 'practical', 'top', 'side'];
  function str(value, limit) { return String(value == null ? '' : value).trim().slice(0, limit || 400); }
  function num(value, min, max, fallback) {
    var n = Number(value);
    return value !== '' && value != null && Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  }
  // Measured-room input must never be clipped into a plausible measurement.
  // This is user-declared measurement, not independent depth-camera calibration.
  function roomDimension(value) {
    if(typeof value!=='number' && typeof value!=='string')return null;
    if(typeof value==='string' && !/^(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)$/.test(value.trim()))return null;
    var n=Number(value);
    return Number.isFinite(n) && n>=0.5 && n<=100 ? n : null;
  }
  function measuredFixtureDistance(value) {
    if(typeof value!=='number' && typeof value!=='string')return null;
    if(typeof value==='string' && !/^(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)$/.test(value.trim()))return null;
    var d=Number(value);
    return Number.isFinite(d)&&d>=0.1&&d<=100?d:null;
  }
  // Accept only user-entered incident meter values. Never round or clip a measurement.
  function incidentLux(value) {
    if(typeof value!=='number' && typeof value!=='string')return null;
    if(typeof value==='string' && !/^(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)$/.test(value.trim()))return null;
    var lux=Number(value);
    return Number.isFinite(lux)&&lux>=0&&lux<=1000000&&
      Math.round(lux*1000)/1000===lux?lux:null;
  }
  // V2 records are user-declared instrument observations, not certified calibration data.
  // A user transcribes waveform percentage IRE from a camera/monitor.
  // This is signal level, never linear lux, scene EV or sensor exposure.
  function waveformIre(value) {
    if(typeof value!=='number'&&typeof value!=='string')return null;
    if(typeof value==='string'&&!/^(?:[0-9]+(?:[.][0-9])?|[.][0-9])$/.test(value.trim()))return null;
    var n=Number(value);
    return Number.isFinite(n)&&n>=0&&n<=109&&Math.round(n*10)/10===n?n:null;
  }
  // This digest is only a revision-local binding to user-declared signal
  // context, never proof of the waveform chain, LUT or camera calibration.
  function cameraWaveformSignalContextHash(evidence) {
    return sha256(canonicalJson({
      cameraModel:evidence.cameraModel,recordingProfile:evidence.recordingProfile,
      waveformSource:evidence.waveformSource,signalPath:evidence.signalPath,
      signalCodeRange:evidence.signalCodeRange,
      observedTransferLabel:evidence.observedTransferLabel,
      monitoringTransformId:evidence.monitoringTransformId,
      cameraSettingsHash:evidence.cameraSettingsHash
    }));
  }
  function meterText(value,max) {
    if(typeof value!=='string')return null;
    var result=value.trim();
    if(result.length<2||result.length>max||/[<>\x00-\x1f\x7f]/.test(result))return null;
    return result;
  }
  function meterOrientation(value) {
    return value==='RECEPTOR_TOWARD_FIXTURE'||value==='RECEPTOR_TOWARD_CAMERA'?value:null;
  }
  function meterLocalTime(value) {
    if(value===''||value===null||value===undefined)return '';
    if(typeof value!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/.test(value))return null;
    var y=Number(value.slice(0,4)),m=Number(value.slice(5,7)),d=Number(value.slice(8,10));
    var hh=Number(value.slice(11,13)),mm=Number(value.slice(14,16));
    if(y<1970||y>2100||m<1||m>12||d<1||d>31||hh>23||mm>59)return null;
    var date=new Date(Date.UTC(y,m-1,d,hh,mm));
    return date.getUTCFullYear()===y&&date.getUTCMonth()===m-1&&date.getUTCDate()===d&&
      date.getUTCHours()===hh&&date.getUTCMinutes()===mm?value:null;
  }
  // A declared numeric UTC offset disambiguates local wall-clock meter readings
  // even across a daylight-saving transition; it is not independent time verification.
  function measuredUtcOffset(value) {
    if(typeof value!=='string'||!/^[+-](?:0[0-9]|1[0-4]):(?:00|15|30|45)$/.test(value))return null;
    var hour=Number(value.slice(1,3)),minute=Number(value.slice(4,6));
    var total=(hour*60+minute)*(value[0]==='-'?-1:1);
    return total>=-720&&total<=840?total:null;
  }
  function meterUtcMinute(localTime,offsetMinutes) {
    return Date.parse(localTime+':00Z')/60000-offsetMinutes;
  }
  // A fingerprint of the PLANNED setup, not proof of physical rig/level accuracy.
  function sceneMeterSetupFingerprint(plan) {
    return sha256(canonicalJson({
      plannedLights:(plan.lights||[]).filter(function(l){return l.available;}).map(function(l){
        return {id:l.id,fixtureId:l.fixtureId,role:l.role,x:l.x,y:l.y,
          heightM:l.heightM,distanceM:l.distanceM,intensityPct:l.intensityPct,
          kelvin:l.kelvin,modifier:l.modifier,beamAngleDeg:l.beamAngleDeg};
      }),
      attestedDistances:(plan.distanceMeasurements||[]).map(function(d){
        return {lightId:d.lightId,fixtureId:d.fixtureId,distanceM:d.distanceM};
      }),
      attestedOptics:(plan.opticConfirmations||[]).map(function(o){
        return {lightId:o.lightId,fixtureId:o.fixtureId,opticId:o.opticId};
      })
    }));
  }
  function key(value) { return str(value, 250).toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function mode(value) { return value === 'own' ? 'own' : 'best'; }
  function equipment(items) {
    if (!Array.isArray(items)) return [];
    return items.slice(0, 150).filter(function (item) {
      return item && typeof item === 'object' && !item.accessoryId && !item.kitId && !item.gelId && item.equipmentType !== 'gel' &&
        !item.sapa && !item.grip && item.kind !== 'accessory' && item.kind !== 'kit' &&
        (item.name || item.fixtureId);
    }).map(function (item) {
      return {
        id: str(item.id || item.fixtureId, 150),
        fixtureId: str(item.fixtureId || '', 150),
        name: str(item.name || item.fixtureId, 180),
        qty: Math.round(num(item.qty, 1, 99, 1)),
        powerDrawW: num(item.powerDrawW, 1, 100000, null),
        cctK: item.cctK && typeof item.cctK === 'object' ? {
          min: num(item.cctK.min, 1000, 20000, null),
          max: num(item.cctK.max, 1000, 20000, null)
        } : null
      };
    });
  }
  function filterPurpose(e) {
    if(!e)return 'unspecified';
    if(['camera','lighting','unspecified'].indexOf(e.filterUse)>=0)return e.filterUse;
    return /^gel-(rosco|lee-filters)-/.test(String(e.gelId||e.id||''))?'lighting':'unspecified';
  }
  function isFilter(e){return !!(e&&(e.gelId||e.equipmentType==='gel'||e.filterUse));}
  function filterInventory(input,purpose){
    var field=purpose==='camera'?'cameraFilters':'unassignedFilters',items=(Array.isArray(input[field])?input[field]:[]).concat((Array.isArray(input.equipment)?input.equipment:[]).filter(function(e){return isFilter(e)&&filterPurpose(e)===purpose;})),seen=Object.create(null);
    return items.filter(function(e){return e&&typeof e==='object';}).map(function(e){return {id:str(e.gelId||e.id,150),name:str(e.name,180),manufacturer:str(e.manufacturer,80),code:str(e.code,60),series:str(e.series||e.line,80)};}).filter(function(e){if(!e.name||seen[e.id+'|'+e.name])return false;seen[e.id+'|'+e.name]=true;return true;}).slice(0,50);
  }
  function modifiers(items) {
    return (Array.isArray(items) ? items : []).filter(function (e) {
      return e && (e.accessoryId || e.kind === 'accessory' || e.gelId || e.equipmentType === 'gel') && (!isFilter(e)||filterPurpose(e)==='lighting');
    }).map(function (e) { return str(e.name, 180); }).filter(Boolean);
  }
  function request(input) {
    input = input && typeof input === 'object' ? input : {};
    var width=roomDimension(input.roomWidthM),depth=roomDimension(input.roomDepthM);
    var result = {
      mode: mode(input.mode),
      description: str(input.description, 3000),
      look: chooseLook(input.look,input.description,input.captureLighting),
      captureLighting: ['day','night','unknown'].indexOf(input.captureLighting)>=0 ? input.captureLighting : 'unknown',
      sceneLocation: str(input.sceneLocation, 160),
      sceneLatitude: num(input.sceneLatitude, -90, 90, null),
      sceneLongitude: num(input.sceneLongitude, -180, 180, null),
      sceneTimeZone: str(input.sceneTimeZone, 80),
      sceneLocalDateTime: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(input.sceneLocalDateTime||'')) ?
        str(input.sceneLocalDateTime, 20) : '',
      sceneCoordsVerified: input.sceneCoordsVerified === true,
      roomWidthM: width,
      roomDepthM: depth,
      equipment: equipment(input.equipment),
      modifiers: Array.isArray(input.modifiers) ? input.modifiers.map(function(x){return str(x,180);}).filter(Boolean) : modifiers(input.equipment),
      scenePhoto: str(input.scenePhoto, 12000000),
      videoFrames: (Array.isArray(input.videoFrames) ? input.videoFrames : []).slice(0, 6).filter(function(f){
        return f && typeof f === 'object';
      }).map(function(f){
        return {timeSec:num(f.timeSec,0,3600,0),image:str(f.image,3500000)};
      }).filter(function(f){return !!f.image;}),
      dimensionsMeasured: input.dimensionsMeasured === true && width!==null && depth!==null,
      shotCamera: str(input.shotCamera || '', 400),
      dopRequest: str(input.dopRequest || '', 1500),
      cameraOverrides: cameraInput(input.cameraOverrides),
      previousPlan: input.previousPlan && typeof input.previousPlan==='object' ?
        {summary:str(input.previousPlan.summary,800),
          nextLightId:num(input.previousPlan.nextLightId,1,1000000000,null),
          rationale:str(input.previousPlan.rationale,1000),
          lights:(Array.isArray(input.previousPlan.lights)?input.previousPlan.lights:[]).slice(0,MAX_LIGHTS)
            .map(function(l){return {
              id:str(l.id,12),fixtureId:str(l.fixtureId,150),fixtureName:str(l.fixtureName,180),
              role:str(l.role,30),x:num(l.x,5,95,50),y:num(l.y,5,95,50),
              intensityPct:num(l.intensityPct,0,100,null),kelvin:num(l.kelvin,1000,20000,null)
            };})} : null,
      language: input.language === 'en' ? 'en' : 'sr'
    };
    var camera=filterInventory(input,'camera'),unassigned=filterInventory(input,'unspecified'),excluded=camera.concat(unassigned).map(function(e){return e.name;});
    result.modifiers=result.modifiers.filter(function(name){return excluded.indexOf(name)<0;});
    if(camera.length)result.cameraFilters=camera;
    if(unassigned.length)result.unassignedFilters=unassigned;
    return result;
  }
  function uniqueStrings(items, limit) {
    var seen = Object.create(null), out = [];
    (Array.isArray(items) ? items : []).forEach(function (item) {
      var value = str(item, 350);
      if (value && !seen[value] && out.length < (limit || 15)) { seen[value] = true; out.push(value); }
    });
    return out;
  }
  function light(raw, index, matched, own, req, warnings) {
    raw = raw && typeof raw === 'object' ? raw : {};
    var role = str(raw.role, 40).toLowerCase();
    if (ROLES.indexOf(role) < 0) role = ROLES[index % ROLES.length];
    var cct = num(raw.kelvin, 1000, 20000, null);
    if (own && matched && matched.cctK && cct !== null &&
        matched.cctK.min !== null && matched.cctK.max !== null) {
      if (cct < matched.cctK.min || cct > matched.cctK.max) {
        cct = Math.min(matched.cctK.max, Math.max(matched.cctK.min, cct));
        warnings.push('Kelvin je ograničen na prijavljeni CCT raspon izabrane lampe.');
      }
    }
    var mod = str(raw.modifier, 180);
    if (own && mod && !req.modifiers.some(function (m) { return key(m) === key(mod); })) {
      warnings.push('Nepostojeći ili nepotvrđen modifikator je uklonjen: ' + mod);
      mod = '';
    }
    return {
      id: 'L' + (index + 1),
      role: role,
      fixtureId: own ? matched.fixtureId || matched.id : str(raw.fixtureId, 150),
      fixtureName: own ? matched.name : str(raw.fixtureName || raw.fixture, 180) || 'Neodređen predlog izvora',
      available: own,
      x: num(raw.x, 5, 95, [24, 76, 18, 80][index % 4]),
      y: num(raw.y, 5, 95, [32, 28, 65, 68][index % 4]),
      heightM: num(raw.heightM, 0.1, 25, null),
      distanceM: num(raw.distanceM, 0.1, 100, null),
      angleDeg: num(raw.angleDeg, 0, 360, null),
      intensityPct: num(raw.intensityPct, 0, 100, null),
      kelvin: cct,
      color: str(raw.color, 80),
      modifier: mod,
      verticalTiltDeg: num(raw.verticalTiltDeg,-90,90,null),
      beamAngleDeg: num(raw.beamAngleDeg,5,180,null),
      coverageStages: coverage(raw.coverageStages),
      positionNote: str(raw.positionNote,350),
      powerDrawW: own && matched ? matched.powerDrawW : null,
      power: 'Proveriti izvor napajanja na setu',
      why: str(raw.why || raw.notes, 500),
      estimated: true
    };
  }
  function sanitizePhotometricBasis(raw, req, emitted, knowledge) {
    if(!raw || raw.status!=='MANUFACTURER_REFERENCE_NOT_SCENE_MEASUREMENT' ||
      !Array.isArray(raw.entries))return null;
    var measured=!!(req.roomWidthM && req.roomDepthM && req.dimensionsMeasured);
    // Independently fixed published values: reject plausible but fabricated manufacturer lux.
    var official={
      'aputure-ls-60d':{url:'https://aputure.com/EN-US/products/ls-60d',
        lux:[54300,7602,2715,9014,1096,402]},
      'aputure-ls-60x':{url:'https://aputure.com/en-US/products/ls-60x',
        lux:[33480,4241,1451,5803,703,268]},
      'aputure-ls-300d-ii':{url:'https://aputure.com/en-US/products/ls-300d-ii',
        requireOptic:true,ids:['HYPER_REFLECTOR_55:55:1','HYPER_REFLECTOR_55:55:3','HYPER_REFLECTOR_55:55:5'],
        lux:[45000,3500,1200]},
      'aputure-ls-1200d-pro':{url:'https://aputure.com/en-US/products/ls-1200d-pro',
        requireOptic:true,
        ids:['BM1215_NARROW:15:3','BM1215_NARROW:15:5','BM1215_NARROW:15:7','BM1215_NARROW:15:9',
          'BM1230_MEDIUM:30:3','BM1230_MEDIUM:30:5','BM1230_MEDIUM:30:7','BM1230_MEDIUM:30:9',
          'BM1245_WIDE:45:3','BM1245_WIDE:45:5','BM1245_WIDE:45:7','BM1245_WIDE:45:9'],
        lux:[83100,28340,15200,8580,22400,8200,4660,2880,13010,4800,2706,1775]}
    };
    var ids=knowledge && Array.isArray(knowledge.cards) ?
      knowledge.cards.map(function(c){return str(c&&c.id,40);}) : [];
    var supportedBookIds=['PHY-005','EQ-001','EQ-002','EXP-001','META-002'];
    var seen=Object.create(null);
    var entries=raw.entries.slice(0,8).map(function(e){
      if(!e||typeof e!=='object')return null;
      var id=str(e.lightId,12),fixtureId=str(e.fixtureId,150),url=str(e.sourceUrl,240);
      var light=emitted.find(function(l){return l.id===id && l.fixtureId===fixtureId && l.available;});
      var reference=Object.prototype.hasOwnProperty.call(official,fixtureId)?official[fixtureId]:null;
      if(!light||seen[id]||!reference||url!==reference.url||e.sourceType!=='MANUFACTURER_PUBLISHED_REFERENCE'||
        e.cctK!==5600||e.outputPct!==100||!Array.isArray(e.samples)||e.samples.length!==reference.lux.length||
        !!e.requiresAttestedOptic!==!!reference.requireOptic)return null;
      var samples=e.samples.map(function(s){
        if(!s||![15,30,45,55].includes(s.beamAngleDeg)||![1,3,5,7,9].includes(s.distanceM)||
          !Number.isSafeInteger(s.lux)||s.lux<1||s.lux>1000000)return null;
        return {opticId:s.opticId==null?null:str(s.opticId,50),beamAngleDeg:s.beamAngleDeg,distanceM:s.distanceM,lux:s.lux};
      });
      if(samples.some(function(s){return s===null;}))return null;
      var sampleIds=samples.map(function(s){return (s.opticId?s.opticId+':':'')+s.beamAngleDeg+':'+s.distanceM;});
      if((new Set(sampleIds)).size!==reference.lux.length)return null;
      var expectedIds=reference.ids||['15:1','15:3','15:5','45:1','45:3','45:5'];
      if(sampleIds.some(function(x,i){return x!==expectedIds[i]||samples[i].lux!==reference.lux[i];}))return null;
      seen[id]=true;
      var k=5600;
      return {lightId:id,fixtureId:fixtureId,sourceUrl:url,
        sourceType:'MANUFACTURER_PUBLISHED_REFERENCE',cctK:k,outputPct:100,
        requiresAttestedOptic:!!reference.requireOptic,samples:samples,
        configurationMatchesReference:!reference.requireOptic && light.intensityPct===100 && light.kelvin===k &&
          (light.beamAngleDeg===15||light.beamAngleDeg===45) && !light.modifier,
        estimatedXMetres:measured?Number((req.roomWidthM*light.x/100).toFixed(2)):null,
        estimatedYMetres:measured?Number((req.roomDepthM*light.y/100).toFixed(2)):null,
        bookCardIds:(Array.isArray(e.bookCardIds)?e.bookCardIds:[]).slice(0,5).map(function(x){return str(x,40);})
          .filter(function(x){return ids.indexOf(x)>=0 && supportedBookIds.indexOf(x)>=0;}),
        measuredDistanceM:null,onSetLux:null};
    }).filter(Boolean);
    return {status:'MANUFACTURER_REFERENCE_NOT_SCENE_MEASUREMENT',
      geometry:{widthM:req.roomWidthM,depthM:req.roomDepthM,
        userMarkedMeasured:measured,plotPositionsEstimated:true},entries:entries};
  }
  function sanitizePlan(raw, input, source) {
    var req = request(input), own = req.mode === 'own';
    raw = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    var warnings = uniqueStrings(raw.limitations, 20), emitted = [], used = Object.create(null);
    var policy=lightingRestrictions(req), candidates = Array.isArray(raw.lights) ? raw.lights.slice(0, MAX_LIGHTS) : [];
    if(source==='ai')assertLightingRestrictions(raw,req);
    if(source!=='ai')candidates=candidates.filter(function(item){return !restrictedLight(item,policy);});
    if(policy.all||policy.zones.length){warnings.unshift('Izričita zabrana dodatnog svetla: '+(policy.all?'cela scena':policy.zones.map(function(i){return ['prednji plan','srednji plan','zadnji plan'][i];}).join(', '))+'. Ako postojeće svetlo nije dovoljno, kadar možda nije ostvariv bez promene uslova; proveriti kamerom i svetlomerom.');}
    candidates.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      var match = null;
      if (own) {
        match = req.equipment.find(function (eq) {
          return (item.fixtureId && (eq.fixtureId === item.fixtureId || eq.id === item.fixtureId)) ||
            (item.fixtureName && key(item.fixtureName) && key(eq.name) === key(item.fixtureName));
        });
        if (!match) {
          warnings.push('Iz plana je uklonjena lampa koja nije u inventaru: ' +
            str(item.fixtureName || item.fixtureId || 'nepoznata', 100));
          return;
        }
        var id = match.fixtureId || match.id || key(match.name);
        if ((used[id] || 0) >= match.qty) {
          warnings.push('Plan je ograničen dostupnom količinom: ' + match.name);
          return;
        }
        used[id] = (used[id] || 0) + 1;
      }
      var entry=light(item, emitted.length, match, own, req, warnings);
      var previous=req.previousPlan ? req.previousPlan.lights : [];
      var matches=previous.filter(function(p){
        return p.fixtureId===entry.fixtureId && (entry.fixtureId || p.fixtureName===entry.fixtureName) &&
          (item.id ? p.id===item.id : p.role===entry.role);
      });
      var identity=matches.length===1 ? matches[0].id : null;
      if(identity && emitted.some(function(l){return l.id===identity;})) identity=null;
      var next=Math.max(req.previousPlan&&req.previousPlan.nextLightId||1,
        previous.reduce(function(n,l){return Math.max(n,Number(l.id.slice(1))+1||1);},1));
      while(emitted.some(function(l){return l.id==='L'+next;}))next++;
      entry.id=identity||'L'+next;
      emitted.push(entry);
    });
    if (own && !req.equipment.length) warnings.push('Nema rasvetnih tela u izabranom inventaru.');
    if (own && req.equipment.length && !emitted.length) warnings.push('Nijedan predloženi izvor nije potvrđen u inventaru.');
    if (!req.roomWidthM || !req.roomDepthM) {
      warnings.push('Dimenzije prostorije nisu navedene: 2D raspored je samo orijentacioni.');
    }
    warnings.push('Položaji, visine, uglovi i intenziteti su procene, ne fotometrijska merenja.');
    if (!req.dimensionsMeasured) warnings.push('Dimenzije nisu označene kao stvarno izmerene.');
    var analysis=raw.sceneAnalysis && typeof raw.sceneAnalysis==='object' ? raw.sceneAnalysis : {};
    var localContext=source==='local'&&raw.localPlanning?validateLocalPlanning(raw.localPlanning):null;
    var rawActors = Array.isArray(raw.actors) ? raw.actors.slice(0, 6) : [];
    var actors = rawActors.map(function(a, i) {
      if (!a || typeof a !== 'object') return null;
      var path=(Array.isArray(a.path)?a.path:[]).slice(0,16).map(function(pt,j){
        var t=req.videoFrames[j] ? req.videoFrames[j].timeSec : null;
        return {x:num(pt&&pt.x,5,95,50),y:num(pt&&pt.y,5,95,50),
          timeSec:num(pt&&pt.timeSec,0,3600,t)};
      });
      var actor={id:'A'+(i+1),label:str(a.label || 'Glumac',80),
        x:num(a.x,5,95,path.length?path[0].x:50),
        y:num(a.y,5,95,path.length?path[0].y:51),
        path:path,confidence:confidence(a.confidence),estimated:true,
        positionStatus:localContext?(a.positionStatus==='USER_DECLARED_NOT_MEASURED'?'USER_DECLARED_NOT_MEASURED':'NOT_SUPPLIED'):undefined,
        pathSource:localContext&&a.pathSource==='USER_DECLARED_NOT_TRACKED'?'USER_DECLARED_NOT_TRACKED':undefined};
      if(!localContext){delete actor.positionStatus;delete actor.pathSource;}else if(actor.pathSource===undefined)actor.pathSource='UNKNOWN';return actor;
    }).filter(Boolean);
    if (!actors.length && !localContext) {
      actors=[{id:'A1',label:'Glumac',x:50,y:51,path:[],confidence:'unknown',estimated:true}];
      warnings.push('Kretanje nije rekonstruisano; ne prikazujemo izmišljenu putanju.');
    }
    if (!own) warnings.push('Predložene lampe nisu potvrđene kao deo korisnikovog inventara.');
    var stages=actors.length ? actors[0].path.length : 0, unlit=[];
    if(stages && emitted.length) {
      for(var i=0;i<stages;i++) {
        if(!emitted.some(function(l){return (l.role==='key'||l.role==='ambient')&&l.coverageStages.indexOf(i)>=0;})) unlit.push(i+1);
      }
      if(unlit.length) warnings.push('Nije potvrđeno osvetljenje duž cele putanje, tačke: '+unlit.join(', ')+'.');
    }
    if(nightLook(req.look) && req.captureLighting==='day')
      warnings.push('Dan za noć zahteva kontrolu dnevnog ambijenta, neba i odsjaja; digitalni preview nije zamena za fizičku rasvetu.');
    if(req.videoFrames.length && (analysis.cameraMotion==='moving'||analysis.cameraMotion==='unknown'))
      warnings.push('Kamera se kreće ili njen pokret nije poznat: raspored iz videa nije metrička 3D rekonstrukcija.');
    var nightNotes=uniqueStrings(raw.dayForNightNotes,12);
    if(nightLook(req.look)&&req.captureLighting==='day'&&!nightNotes.length)
      nightNotes.push('Fizički kontrolisati direktno dnevno svetlo, ne dozvoliti preeksponirano nebo i uskladiti kadrove.');

    var result={
      version: VERSION,
      mode: req.mode,
      source: source === 'ai' ? 'ai' : 'local',
      summary: str(raw.summary, 900) || 'Početni koncept osvetljenja na osnovu opisa scene.',
      rationale: source!=='ai'&&(policy.all||policy.zones.length)?'Zabranjeni novi izvori nisu predloženi. Postojeći ambijent nije dodatna lampa; njegova dovoljnost nije izmerena.':str(raw.rationale, 1500) || 'Glavni izvor definiše lice, kontra odvaja subjekat od pozadine.',
      limitations: uniqueStrings(warnings, 30),
      safetyNotes: uniqueStrings(raw.safetyNotes, 12).concat([
        'Proveriti opterećenje, napajanje, rigging i bezbedne kablovske trase pre postavljanja.'
      ]),
      look: req.look,
      description: req.description,
      dopRequest:req.dopRequest,
      shotCamera:req.shotCamera,
      cameraSettings:cameraPlan(raw.cameraSettings,req),
      exposureNotes:uniqueStrings(raw.exposureNotes,8).concat([
        'Blenda, ISO, ND i jačina lampi su preporuke bez svetlomerne potvrde; test kadrom i merenjem proveriti ekspoziciju.',
        'Izmena ISO ili blende ne menja automatski stvarnu svetlost na setu.'
      ]),
      captureLighting: req.captureLighting,
      location: {
        name: req.sceneLocation,
        latitude: req.sceneLatitude,
        longitude: req.sceneLongitude,
        timeZone: req.sceneTimeZone,
        localDateTime: req.sceneLocalDateTime,
        coordinatesVerified: req.sceneCoordsVerified,
        locationIsApproximate: !req.sceneCoordsVerified
      },
      sceneAnalysis:{
        cameraMotion:['static','moving','unknown'].indexOf(analysis.cameraMotion)>=0?analysis.cameraMotion:'unknown',
        blockingConfidence:confidence(analysis.blockingConfidence),
        observedLighting:['day','night','mixed','unknown'].indexOf(analysis.observedLighting)>=0?analysis.observedLighting:'unknown',
        evidence:str(analysis.evidence,500),
        referencePoints:(Array.isArray(analysis.referencePoints)?analysis.referencePoints:[]).slice(0,10)
          .map(function(a){return {label:str(a&&a.label,80),x:num(a&&a.x,5,95,50),y:num(a&&a.y,5,95,50),estimated:true};})
      },
      knowledgeBasis: source === 'ai' && raw.knowledgeBasis &&
        raw.knowledgeBasis.status === 'CURATED_BOOK_PRINCIPLES_NOT_FULL_TEXT_OR_INDEPENDENTLY_PAGE_VERIFIED' &&
        Array.isArray(raw.knowledgeBasis.cards) ? {
          status:'CURATED_BOOK_PRINCIPLES_NOT_FULL_TEXT_OR_INDEPENDENTLY_PAGE_VERIFIED',
          cards:raw.knowledgeBasis.cards.slice(0,8).map(function(c){
            return {id:str(c&&c.id,40),title:str(c&&c.title,180),
              principle:str(c&&c.principle,1200),application:str(c&&c.application,1200),
              validation:str(c&&c.validation,1200),limitations:str(c&&c.limitations,1200),
              references:(Array.isArray(c&&c.references)?c.references:[]).slice(0,4).map(function(r){
                return {source:str(r&&r.source,40),title:str(r&&r.title,240),edition:str(r&&r.edition,120),author:str(r&&r.author,120),
                  pdfPage:num(r&&r.pdfPage,1,5000,null),printedPage:num(r&&r.printedPage,0,5000,null),
                  verification:str(r&&r.verification,120)};
              })};
          })
        } : null,
      photometricBasis:source==='ai'?sanitizePhotometricBasis(raw.photometricBasis,req,emitted,raw.knowledgeBasis):null,
      dayForNightNotes:nightNotes,
      unknownCoverageStages:unlit,
      geometry: {widthM: req.roomWidthM, depthM: req.roomDepthM,
        measured: !!(req.roomWidthM && req.roomDepthM && req.dimensionsMeasured),
        userProvided: !!(req.roomWidthM && req.roomDepthM)},
      camera: {x: 50, y: 89, label: 'Kamera', estimated: true},
      actors: actors,
      lights: emitted
    };
    if(localContext){result.localPlanning=localContext;result.camera.positionStatus=raw.camera&&raw.camera.positionStatus==='USER_DECLARED_NOT_MEASURED'?'USER_DECLARED_NOT_MEASURED':'NOT_SUPPLIED';if(result.camera.positionStatus==='USER_DECLARED_NOT_MEASURED'){result.camera.x=num(raw.camera.x,5,95,50);result.camera.y=num(raw.camera.y,5,95,89);}}
    return result;
  }
  // Explicit user labels only. No pixel/depth analysis and no persisted schema extension.
  function describedFrameZones(description) {
    var pattern=/((?:PREDNJI|SREDNJI|ZADNJI|ПРЕДЊИ|СРЕДЊИ|ЗАДЊИ)\s+(?:PLAN|ПЛАН)|FOREGROUND|MIDDLE\s*GROUND|MIDGROUND|BACKGROUND)\s*:/gi;
    var matches=[],match;
    while((match=pattern.exec(description)))matches.push({start:match.index,end:pattern.lastIndex,label:match[1]});
    if(!matches.length)return null;
    var zones=[{name:'PREDNJI PLAN',entries:[]},{name:'SREDNJI PLAN',entries:[]},{name:'ZADNJI PLAN',entries:[]}];
    matches.forEach(function(m,i){var index=mentionedLightingZones(m.label)[0];zones[index].entries.push(description.slice(m.end,i+1<matches.length?matches[i+1].start:description.length).trim());});
    return zones;
  }
  // Read-only lighting intent within an already parsed zone, not a second zone parser.
  // These lexical statements are user instructions, never proof of physical darkness.
  function frameZoneDarkness(zone){
    if(zone.entries.length!==1)return {scope:'none',quote:'',source:'user-description'};
    var original=zone.entries[0],semantic=intentDarkness(zone);
    var letters={'а':'a','б':'b','в':'v','г':'g','д':'d','ђ':'dj','е':'e','ж':'z','з':'z','и':'i','ј':'j','к':'k','л':'l','љ':'lj','м':'m','н':'n','њ':'nj','о':'o','п':'p','р':'r','с':'s','т':'t','ћ':'c','у':'u','ф':'f','х':'h','ц':'c','ч':'c','џ':'dz','ш':'s','š':'s','č':'c','ć':'c','ž':'z','đ':'dj'};
    var clauses=original.split(/[.!?\n;]/);
    for(var i=0;i<clauses.length;i++){
      var quote=clauses[i].trim(),text=quote.toLowerCase().replace(/[а-яђјљњћџščćžđ]/g,function(c){return letters[c]||c;});
      // Negated decisions cannot establish a dark part or a wholly dark zone.
      if(/\b(?:ne|nije|nisu)\s+(?:(?:treba|sme|zelim|ostaje|ostaju|ostaviti|bude|biti)\s+){0,3}(?:tam|neosvet)/.test(text))continue;
      var partial=/\b(?:unutrasnjost|unutarnjost|dubina|unutrasnji deo|unutarnji deo)\s+(?:sume|pozadine|zone)\b[^.!?;]{0,70}\b(?:tam[a-z]*|neosvetljen[a-z]*)/.test(text);
      if(partial)return {scope:'interior',quote:quote,source:'user-description'};
    }
    for(var j=0;j<clauses.length;j++){
      var q=clauses[j].trim(),t=q.toLowerCase().replace(/[а-яђјљњћџščćžđ]/g,function(c){return letters[c]||c;});
      if(/\b(?:ne|nije|nisu)\s+(?:(?:treba|sme|zelim|ostaje|ostaju|ostaviti|bude|biti)\s+){0,3}(?:tam|neosvet)/.test(t))continue;
      if(/\b(?:(?:cela|cijela|citava)\s+)?(?:suma|pozadina|zona)\s+(?:namerno\s+)?(?:ostaje|ostane|ostaju|treba da ostane)\s+(?:potpuno\s+)?(?:tam[a-z]*|neosvetljen[a-z]*)/.test(t))
        return {scope:'whole-zone',quote:q,source:'user-description'};
    }
    if(semantic!=='none')return {scope:semantic,quote:original,source:'user-description'};
    return {scope:'none',quote:'',source:'user-description'};
  }

  function frameZoneDisposition(zone){
    var content=zone.entries.length===1?zone.entries[0]:'';
      if(zone.entries.length>1){return 'ambiguous';}
      if(!content||/^(?:\?|[-–—]|nepoznato|nije poznato|nema (?:dovoljno )?(?:podataka|informacija)|непознато|није познато|нема (?:довољно )?(?:података|информација))(?:\s+(?:o|о)\s+[^.!?]+)?\s*[.!?]*$/i.test(content)){
        return 'unknown';
      }
      var darkness=frameZoneDarkness(zone);
      if(darkness.scope==='interior')return 'partial-dark';
      if(darkness.scope==='whole-zone')return 'dark';
      if(negativeDarkInstruction(content))return 'described';
      if(/(?:namerno|namjerno|намерно)\s+(?:neosvetljen\w*|tam\w*|неосветљен[а-я]*|там[а-я]*)|(?:ostavi\w*|остави[а-я]*)[^.!?\n]{0,45}(?:tam\w*|neosvetljen\w*|там[а-я]*|неосветљен[а-я]*)/i.test(content)){
        return 'dark';
      }
    return 'described';
  }
  function readFrameZones(description){
    if(typeof description!=='string')throw new Error('Scene description must be text');
    var zones=describedFrameZones(request({description:description}).description)||[];
    return freezeJson(zones.filter(function(zone){return zone.entries.length>0;}).map(function(zone){
      return {name:zone.name,entries:zone.entries.slice(),disposition:frameZoneDisposition(zone),darkness:frameZoneDarkness(zone)};
    }));
  }
  function validateLocalPlanning(value){
    if(!value||value.version!==1||value.evidenceType!=='USER_DECLARED_NOT_MEASURED'||
       !Number.isInteger(value.actorCount)||value.actorCount<0||value.actorCount>6||
       typeof value.actorCountKnown!=='boolean'||typeof value.existingOnly!=='boolean'||typeof value.forbidNew!=='boolean'||
       ['static','moving','unknown'].indexOf(value.cameraMotion)<0||typeof value.cameraBrief!=='string'||value.cameraBrief.length>400)
      throw new Error('Invalid user-declared local context');
    ['controls','checks','constraints','unresolved'].forEach(function(k){if(!Array.isArray(value[k])||value[k].length>32||value[k].some(function(x){return typeof x!=='string'||x.length>600;}))throw new Error('Invalid local planning note');});
    if(!Array.isArray(value.existingSources)||value.existingSources.length>8||value.existingSources.some(function(x){return !x||['window','sun','practical','ambient'].indexOf(x.kind)<0||typeof x.label!=='string'||x.label.length>180||x.evidenceType!=='USER_DECLARED_NOT_MEASURED';}))throw new Error('Invalid declared source');
    return JSON.parse(JSON.stringify(value));
  }
  // User-declared intent is not an observation, measurement or reconstructed geometry.
  function intentText(value){
    var letters={'а':'a','б':'b','в':'v','г':'g','д':'d','ђ':'dj','е':'e','ж':'z','з':'z','и':'i','ј':'j','к':'k','л':'l','љ':'lj','м':'m','н':'n','њ':'nj','о':'o','п':'p','р':'r','с':'s','т':'t','ћ':'c','у':'u','ф':'f','х':'h','ц':'c','ч':'c','џ':'dz','ш':'s','đ':'dj'};
    return String(value||'').toLowerCase().replace(/[а-яђјљњћџđ]/g,function(c){return letters[c]||c;}).normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  }
  function intentClauses(value){return intentText(value).split(/[.!?;\n]+/).map(function(s){return s.trim();}).filter(Boolean);}
  function deniedRole(text,role){
    var words=role==='fill'?'fill|dopunsk':role==='backlight'?'kontr|backlight|rim':role==='top'?'top light|gornj':role==='side'?'bocn|side light':role;
    return intentClauses(text).some(function(c){
      if(role==='fill'&&/negative\s+fill|negativn\w*\s+(?:dopun|fill)/.test(c))c=c.replace(/negative\s+fill|negativn\w*\s+(?:dopun\w*|fill)/g,'');
      return new RegExp('(?:\\b(?:without|no|do not add|dont add)\\b|\\bbez\\b|\\bne\\s+(?:dodav\\w*|dodat\\w*|treba|uvod\\w*|zelim|sme)|nije\\s+potreb\\w*)[^,;.!?]{0,55}\\b(?:'+words+')').test(c);
    });
  }
  function sufficientExisting(text){
    return intentClauses(text).some(function(c){return /existing|window|sunlight|ambient|postojec|prozor|sunce|ambijent|practical|prakticn|stona lampa|veliki (?:difuzni )?izvor/.test(c)&&
      /sufficient|enough|only existing|no additional|without additional|dovolj(?:an|na|no|ni|ne)|samo postojec|bez dodatn|bez nov/.test(c)&&!/(?:nije|nisu|nedovolj)\s*(?:dovolj|izvor)/.test(c);});
  }

  // Hard user instructions apply only to newly generated plans, never stored revisions.
  function emitterBan(value){
    var t=intentText(value);
    if(/\b(?:nije|nisu)\s+zabranjen\w*|\bnot\s+(?:forbidden|prohibited)/.test(t))return false;
    var noun='(?:lights?|lighting|lamps?|fixtures?|emitters?|illumination|svetl\\w*|svjetl\\w*|osvetl\\w*|rasvet\\w*|lamp\\w*|emiter\\w*|izvor\\w*)';
    var qualifier='(?:(?:additional|extra|new|any|more|dodatn\\w*|nov\\w*|ikakv\\w*|nikakv\\w*|nijed\\w*)\\s+){0,4}';
    var only=/\bonly\s+existing\s+(?:lights?|lighting|lamps?|sources?)|\bsamo\s+postojec\w*\s+(?:svetl\w*|osvetl\w*|rasvet\w*|izvor\w*)/.test(t)&&!/\bne\s+korist\w*\s+samo|\bnot\s+only/.test(t);
    return only||new RegExp('(?:\\b(?:no|do not add|don.t add|never add|do not use|do not install|do not introduce)\\s+|\\bwithout\\s+(?:(?:adding|introducing|using)\\s+)?|\\b(?:bez|nema)\\s+|\\b(?:ne|nemoj|nemojte)\\s+(?:(?:sme|treba|zelim)\\s+(?:da\\s+)?)?(?:se\\s+)?(?:dod\\w*|uvod\\w*|postav\\w*|korist\\w*)\\s+(?:se\\s+)?|\\b(?:zabranjen\\w*|zabranjujem|zabrana)\\s+(?:je\\s+)?(?:dodav\\w*\\s+)?)(?:'+qualifier+')'+noun).test(t)||
      new RegExp('\\b'+qualifier+noun+'\\s+(?:(?:nije|nisu)\\s+(?:dozvoljen\\w*|dopusten\\w*)|is\\s+not\\s+allowed|are\\s+not\\s+allowed)').test(t)||
      /\b(?:ne|nemoj|nemojte)\s+osvetl\w*[^.!?;]{0,60}\bdodatn\w*/.test(t);
  }
  function mentionedLightingZones(value){
    var t=intentText(value),out=[];
    [/prednj\w*\s+plan\w*|\bforeground\b/,/srednj\w*\s+plan\w*|\bmiddle\s*ground\b|\bmidground\b/,/zadnj\w*\s+plan\w*|\bbackground\b/].forEach(function(re,i){if(re.test(t)||( /\bplan\w*/.test(t)&&new RegExp(['prednj','srednj','zadnj'][i]+'\\w*').test(t)))out.push(i);});
    return out;
  }
  function lightingRestrictions(input){
    var req=request(input),policy={all:false,zones:[]};
    [req.description,req.dopRequest,req.shotCamera].forEach(function(value){
      var t=intentText(value),re=/(prednji plan|srednji plan|zadnji plan|foreground|middle\s*ground|midground|background)\s*:/g,hits=[],m;
      while((m=re.exec(t)))hits.push({start:m.index,end:re.lastIndex,zone:mentionedLightingZones(m[1])[0]});
      var parts=[{text:t.slice(0,hits.length?hits[0].start:t.length),zone:null}];
      hits.forEach(function(h,i){parts.push({text:t.slice(h.end,i+1<hits.length?hits[i+1].start:t.length),zone:h.zone});});
      parts.forEach(function(part){part.text.split(/[.!?;\n]+|,?\s+(?:but|ali|while|dok)\s+/).forEach(function(clause){
        if(!emitterBan(clause))return;
        var zones=mentionedLightingZones(clause),whole=/cela?\s+scen|celoj\s+scen|celu\s+scen|ceo\s+kadar|celom\s+kadru|svim\s+plan|sva\s+tri\s+plana|(?:entire|whole)\s+(?:scene|frame)|all\s+(?:zones|planes)|anywhere/.test(clause);
        if(whole||(!zones.length&&part.zone===null))policy.all=true;
        else (zones.length?zones:[part.zone]).forEach(function(i){if(policy.zones.indexOf(i)<0)policy.zones.push(i);});
      });});
    });policy.zones.sort();return policy;
  }
  function restrictedLight(item,policy){
    if(policy.all)return true;if(!policy.zones.length)return false;
    var zones=mentionedLightingZones(String(item&&item.why||'')+' '+String(item&&item.positionNote||''));
    // Coordinates and role names cannot prove which depth plane a source illuminates.
    return !zones.length||zones.some(function(i){return policy.zones.indexOf(i)>=0;});
  }
  function hasHardLightingRestrictions(input){var p=lightingRestrictions(input);return p.all||p.zones.length>0;}
  function assertLightingRestrictions(plan,input){
    var policy=lightingRestrictions(input);if(!policy.all&&!policy.zones.length)return true;
    if((plan.lights||[]).some(function(l){return restrictedLight(l,policy);}))
      throw new Error('Plan krši zabranu dodatnog svetla ili ne navodi pouzdano plan kom izvor pripada. Prethodni plan je sačuvan.');
    [plan.summary,plan.rationale].concat(plan.limitations||[],plan.exposureNotes||[],plan.dayForNightNotes||[]).forEach(function(value){
      intentClauses(value).forEach(function(clause){
        var positive=/\b(?:add|place|install|introduce|dodaj(?:te)?|dodati|dodava(?:ti|jte)|postavi(?:ti|te)?|uvesti|uvodi(?:ti|te)?)\b/.test(clause)&&/\b(?:light\w*|lamp\w*|emitter\w*|svetl\w*|osvetl\w*|rasvet\w*|izvor\w*|hmi|led)\b/.test(clause);
        var negated=/\b(?:no|not|without|never|ne|nemoj\w*|bez|zabranjen\w*)\b/.test(clause);
        if(positive&&!negated&&restrictedLight({why:clause},policy))throw new Error('Tekst AI plana predlaže zabranjeno dodatno svetlo. Prethodni plan je sačuvan.');
      });
    });return true;
  }

  function noNewEmitters(text){return emitterBan(text);}
  function negativeDarkInstruction(value){return /(?:\bne|\bnemoj)\s+(?:(?:treba|sme|zelim)\s+(?:da\s+)?)?(?:ostav\w*|ostaj\w*|ostan\w*)[^.!?;]{0,55}\b(?:tam\w*|neosvetl\w*)/.test(intentText(value));}
  function intentDarkness(zone){
    var original=zone.entries[0]||'',clauses=intentClauses(original);
    if(negativeDarkInstruction(original))return 'none';
    if(/(?:keep|leave|remain|intentionally)[^.!?;]{0,35}dark/.test(intentText(original))&&!/shadow side/.test(intentText(original)))return 'whole-zone';
    for(var i=0;i<clauses.length;i++){
      var c=clauses[i];if(/(?:ne|nije|nisu)\s+(?:treba\s+da\s+|sme\s+da\s+)?(?:ostan\w*\s+)?(?:tam|neosvet)/.test(c))continue;
      if(/unutrasnj|unutarnj|dubina/.test(c)&&/(?:tam|neosvetljen)/.test(c))return 'interior';
    }
    for(var j=0;j<clauses.length;j++){
      var t=clauses[j];if(/(?:ne|nije|nisu)\s+(?:treba\s+da\s+|sme\s+da\s+)?(?:ostan\w*\s+)?(?:tam|neosvet)/.test(t))continue;
      // A shadow side is not an instruction to black out the complete acting area.
      if(/strana|polovina|deo lica|sjena|senka/.test(t))continue;
      if(/(?:namerno|namjerno|ostaj\w*|ostan\w*|ostavi\w*)[^.!?;]{0,40}(?:tam\w*|neosvetljen\w*)/.test(t)||
        /(?:tam\w*|neosvetljen\w*)[^.!?;]{0,30}(?:ostaj\w*|ostan\w*)/.test(t))return 'whole-zone';
    }
    return 'none';
  }
  function declaredLocalContext(req,zones){
    var text=intentText(req.description),cameraText=intentText(req.shotCamera),head=text.split(/(?:(?:prednji|srednji|zadnji)\s+plan|foreground|middle\s*ground|midground|background)\s*:/)[0]+' '+intentText(req.dopRequest);
    var actors=0,explicitNone=/bez glumaca|bez ljudi|nema (?:glumaca|ljudi)|no actors|no people/.test(text);
    if(!explicitNone){
      if(/dva glum|dve glum|dvoje|two actors|two people/.test(text))actors=2;
      else if(/tri glum|troje|three actors/.test(text))actors=3;
      else if(/cetiri glum|cetvoro|four actors/.test(text))actors=4;
      else if(/glum|radni[kc]|covek|zena|muskar|devoj|mladic|actor|person|performer/.test(text))actors=1;
      if(actors===1&&/glumic/.test(text)&&/kolega|kolegu|kolegin/.test(text))actors=2;
    }
    var motion=/dolly|tracking|kamera[^.!?]{0,55}(?:voz|krece|pokret)|moving camera/.test(cameraText+' '+head)?'moving':
      /static|kamera[^.!?]{0,30}miruje/.test(cameraText+' '+head)?'static':'unknown';
    var context={version:1,evidenceType:'USER_DECLARED_NOT_MEASURED',existingOnly:sufficientExisting(head)&&lightingRestrictions(req).zones.length===0,
      forbidNew:lightingRestrictions(req).all,actorCount:actors,actorCountKnown:actors>0||explicitNone,cameraMotion:motion,
      cameraBrief:req.shotCamera,existingSources:[],controls:[],checks:[],constraints:[],unresolved:[]};
    if(motion==='unknown')context.unresolved.push('Pokret kamere nije izričito zadat; potvrditi da li je kadar statičan pre zaključivanja pokrivenosti.');
    if(!context.actorCountKnown)context.unresolved.push('Broj i položaji subjekata nisu zadati; ne tumačiti prazan raspored kao potvrdu praznog seta.');
    if(!req.equipment.length)context.unresolved.push('Modeli, optika, modifikatori i svetlosni učinak nisu potvrđeni inventarom; izabrati i proveriti pre realizacije.');
    if(context.forbidNew)context.constraints.push('Bez novih emitera prema opisu.');
    var filters=req.modifiers.filter(function(m){return /CTO|CTB|gel|filter|diffusion|difuz|plusgreen|minusgreen|ND \d/i.test(m);});
    if(filters.length)context.controls.push('Odabrani filteri / modifikatori iz inventara (dodeliti odgovarajućem izvoru; nisu novi emiteri): '+filters.join('; ').slice(0,500));
    if(/negative\s+fill|negativn\w*\s+(?:dopun|fill)|crni tekstil|crne karte/.test(text))context.controls.push('Negative fill / crne površine: pasivna kontrola, nije novi emiter.');
    if(/stakl|metal|sjajn|refleks|odsjaj|asfalt/.test(text))context.controls.push('Refleksije: proveriti iz ugla kamere; pomerati postojeći izvor, zastavice i pasivne površine pre dodavanja emitera.');
    var kinds=[['window',/prozor|window/,'Prozor'],['sun',/sunce|sunlight/,'Sunce'],['practical',/ston\w* lamp|prakticn\w* (?:izvor|svetlo)|practical|ulicn\w* (?:svetilj|rasvet)/,'Scenski / postojeći praktični izvor']];
    kinds.forEach(function(k){if(k[1].test(text)){var label=k[2];if(k[0]==='practical'){label=/ston\w* lamp/.test(text)?'Stona lampa iz opisa':/ulicn/.test(text)?'Ulična rasveta iz opisa':label;var color=text.match(/(?:lampa|svetiljk\w*|rasvet\w*)[^.!?;]{0,32}(\d{4,5})\s*k/);if(color)label+=' ('+color[1]+' K, korisnički navod)';}context.existingSources.push({kind:k[0],label:label,evidenceType:'USER_DECLARED_NOT_MEASURED'});}});
    if(!context.existingSources.length&&/postojec.*izvor|postojec.*svetlo|postojec.*ambijent/.test(text))context.existingSources.push({kind:'ambient',label:'Postojeći izvor / ambijent iz opisa',evidenceType:'USER_DECLARED_NOT_MEASURED'});
    context.checks.push('Proveriti ekspoziciju kamerom i svetlomerom; deklarisana dovoljnost izvora nije potvrđeno merenje.');
    if(context.existingSources.some(function(e){return e.kind==='window'||e.kind==='sun';}))context.checks.push('Proveriti pravac, promenu dnevnog svetla i clipping prozora; uskladiti raspored kadrova sa promenom sunca.');
    if(context.existingSources.some(function(e){return e.kind==='practical';}))context.checks.push('Proveriti stvarni doprinos i treperenje praktičnog izvora, CCT/WB odnos i kontinuitet boje.');
    if(actors>1)context.checks.push('Proveriti modelovanje svakog lica i sve kontra-smerove kamere; zajednički izvor može služiti više uloga.');
    if(motion==='moving'||/hoda|se krece|hodaju|prelazi|kretanje glum|putanj/.test(text))context.checks.push('Proći početak, prelazne tačke i kraj cele putanje; proveriti ekspoziciju, boju, senke, refleksije i skrivanje stativa/kablova kroz svaki ugao.');
    if(/rack.?focus|fokus/.test(cameraText))context.checks.push('Proveriti hijerarhiju pažnje pri promeni fokusa; ne menjati intenzitete automatski bez DoP odluke.');
    return context;
  }
  function declaredCoordinates(value,req){
    var points=[],re=/x\s*=\s*(\d+(?:[.,]\d+)?)\s*m?\s*[/,]\s*y\s*=\s*(\d+(?:[.,]\d+)?)\s*m?/gi,m;
    if(!req.roomWidthM||!req.roomDepthM)return points;
    while((m=re.exec(value))){var x=Number(m[1].replace(',','.')),y=Number(m[2].replace(',','.'));
      if(x>=0&&x<=req.roomWidthM&&y>=0&&y<=req.roomDepthM)points.push({x:Math.max(5,Math.min(95,x/req.roomWidthM*100)),y:Math.max(5,Math.min(95,y/req.roomDepthM*100)),timeSec:null});}
    return points.slice(0,16);
  }
  function localFrameZonePlan(req,zones) {
    var own=req.mode==='own',specs=[],notes=[],context=declaredLocalContext(req,zones),head=req.description.split(/(?:(?:PREDNJI|SREDNJI|ZADNJI|ПРЕДЊИ|СРЕДЊИ|ЗАДЊИ)\s+(?:PLAN|ПЛАН)|FOREGROUND|MIDDLE\s*GROUND|MIDGROUND|BACKGROUND)\s*:/i)[0]+' '+req.dopRequest;
    zones.forEach(function(zone,index){
      var content=zone.entries.length===1?zone.entries[0]:'',t=intentText(content),all=head+' '+content,prefix=zone.name+': ',disposition=frameZoneDisposition(zone),dark=intentDarkness(zone);
      if(disposition==='ambiguous'||disposition==='unknown'||!content){zone.status=disposition==='ambiguous'?'oznaka je ponovljena; razjasniti opis, bez automatskog predloga':'nedovoljno informacija; dopuniti korisnički opis';return;}
      if(dark==='whole-zone'||disposition==='dark'){zone.status='namerno ostaje taman prema opisu korisnika; bez dodatnog izvora';context.constraints.push(prefix+'Namerno taman plan, bez novog emitera.');return;}
      var existing=sufficientExisting(content)||context.existingOnly,blocked=context.forbidNew||lightingRestrictions(req).zones.indexOf(mentionedLightingZones(zone.name)[0])>=0;
      if(!existing&&/postojec|prozor|prakticn|practical|ulicn/.test(t)&&!/glum|radni[kc]|proizvod|person|actor/.test(t)&&!/(?:dodati|pojacati|novi izvor|add light)/.test(t)){zone.status='postojeci motiv / izvor prema opisu; proveriti doprinos pre dodavanja lampe';return;}
      if(existing||blocked){zone.status=existing?'postojeci izvor / ambijent prema opisu; bez dodatne lampe, proveriti kamerom':'bez nove lampe prema zahtevu; proveriti čitljivost postojećim svetlom';return;}
      zone.partialDark=dark==='interior'||disposition==='partial-dark';
      var subject=/glum|radni[kc]|osob|covek|zena|muskar|devoj|mladic|ljudi|dvoje|proizvod|bocic|predmet rad|actor|person|people|product|performer|subject|kolega/.test(t);
      var hard=/tvrd|hard light/.test(intentText(all)),soft=/mek|difuz|soft light/.test(intentText(all)),side=/bocn\w* (?:izvor|svetlo)|side light/.test(intentText(all));
      var primary=zone.partialDark?'backlight':subject?(side?'side':'key'):'background';
      var colorMatch=intentText(all).match(/(?:lampa|izvor|svetiljk\w*|rasvet\w*)[^.!?;]{0,35}?\b(\d{4,5})\s*k\b|\b(\d{4,5})\s*k\b[^.!?;]{0,22}(?:postojec|motiv)/),kelvin=colorMatch?Number(colorMatch[1]||colorMatch[2]):null;
      var modifier=hard?'':soft?'Difuzija, samo ako je dostupna':'';
      function add(role,x,y,why,target){
        specs.push({zone:index,priority:subject?0:2,role:role,x:x,y:Math.max(8,Math.min(92,y+(zones.length===3?(1-index)*18:0))),heightM:null,angleDeg:null,verticalTiltDeg:null,
          intensityPct:null,kelvin:kelvin,modifier:modifier,coverageStages:[],fixtureName:'Konceptualni '+role+' izvor (model i dostupnost nisu potvrđeni)',
          positionNote:prefix+'Orijentaciona 2D ideja; ugao, visina, distanca i fizička pozicija nisu potvrđeni.',
          why:prefix+why+(target?' Cilj: '+target+'.':'')+' Potvrditi na setu; procena nije merenje.'});
      }
      var reason=zone.partialDark?'Odvojiti opisanu siluetu ili ivicu uz očuvanje tamne unutrašnjosti; proveriti spill.':subject?'Oblikovati konkretan subjekt i radnju; smer uskladiti sa motivacijom i svakim uglom kamere.':'Selektivno oblikovati opisane objekte i teksturu samo ako postojeće svetlo nije dovoljno.';
      if(/stakl|metal|sjajn|refleks|odsjaj|asfalt/.test(t))reason+=' Proveriti odsjaje; zastavice, mreže i difuzija su kontrola, ne dodatni izvori.';
      var dialogue=subject&&context.actorCount>=2&&/dvoje|dva glum|dve glum|dva lica|oba lica|glumaca/.test(t)&&!zone.partialDark;
      add(primary,subject?24:78,subject?55:24,reason,dialogue?'oba lica uz proveru zajedničke motivacije':'');
      if(dialogue&&!own)add('key',76,48,'Uslovna zajednička / ukrštena postavka za drugo lice; proveriti oba kontra-smera, motivaciju i odnos senki.','drugo lice');
      function requested(pattern,role){return pattern.test(t)&&!deniedRole(all,role)&&!/(?:samo ako|tek ako|ako je potreb|po potrebi)[^.!?;]{0,55}(?:fill|dopun)|(?:fill|dopun)[^.!?;]{0,55}(?:samo ako|tek ako|ako je potreb|po potrebi)/.test(t);}
      var noNegativeFill=t.replace(/negative\s+fill|negativn\w*\s+(?:dopun\w*|fill)/g,'');
      if(subject&&/(?:\bfill\b|dopunsk)/.test(noNegativeFill)&&requested(/(?:\bfill\b|dopunsk)/,'fill')){add('fill',76,70,'Dopunski izvor je izričito tražen; potvrditi potreban nivo senki. Pasivni bounce je alternativa ako je primarni izvor dovoljan.');specs[specs.length-1].priority=3;}
      if(primary!=='backlight'&&requested(/\bkontr(?:a|u|e|om|i)?\b|\bkontrasvetl\w*|backlight|\brim\b/,'backlight'))add('backlight',76,18,'Izričito traženo odvajanje subjekta; ne osvetljavati namerno tamnu unutrašnjost.');
      if(requested(/top light|gornje svetlo|odozgo/,'top'))add('top',50,35,'Tražen gornji izvor; proveriti visinu, nosivost i bezbedan rigging.');
      if(primary!=='side'&&requested(/bocn\w* svetlo|side light/,'side'))add('side',12,45,'Traženo bočno oblikovanje; proveriti sve putanje i kontra-smerove.');
      zone.status='proposed';
    });
    specs.sort(function(a,b){return a.priority-b.priority||a.zone-b.zone;});
    var choices=[];if(own)req.equipment.forEach(function(item){for(var i=0;i<item.qty&&choices.length<specs.length&&choices.length<MAX_LIGHTS;i++)choices.push(item);});
    var globalText=intentText(head),oneOnly=/\b(?:jedan|jedini|jednim|one|single)\b[^.!?]{0,35}(?:izvor|emiter|svetlo|light)/.test(globalText),limit=oneOnly?1:MAX_LIGHTS;
    var lights=specs.slice(0,Math.min(limit,own?choices.length:MAX_LIGHTS)).map(function(spec,i){var light=Object.assign({},spec);delete light.zone;delete light.priority;
      if(own){light.fixtureId=choices[i].fixtureId||choices[i].id;light.fixtureName=choices[i].name;if(light.kelvin===null&&choices[i].cctK&&choices[i].cctK.min===choices[i].cctK.max)light.kelvin=choices[i].cctK.min;light.modifier=spec.modifier?(req.modifiers.find(function(m){return /difuz|diffus|softbox/i.test(m);})||''):'';}
      return light;});
    var plan=sanitizePlan({summary:'Lokalni uslovni koncept prema radnji, motivaciji i ograničenjima iz korisničkog opisa.',
      sceneAnalysis:{cameraMotion:context.cameraMotion,blockingConfidence:'unknown',observedLighting:'unknown',evidence:'Korisnički navodi, ne analiza foto/video-piksela ili fizička potvrda.'},
      limitations:['Lokalni koncept po pravilima, nije AI analiza niti fizička provera scene.','Svi položaji, visine, uglovi, procenti i Kelvini su procene; nepoznate vrednosti ostaju prazne.','Raspored je polazna ideja; smerovi, nivoi i izvodljivost zahtevaju DoP odluku i proveru na setu. Za moguće motive fizičko postojanje nije potvrđeno.'],lights:lights,actors:[]},req,'local');
    // Do not fabricate an actor in a product shot. Unknown positions remain listed off the plot.
    plan.actors=[];var whole=req.description,points=declaredCoordinates(whole,req),actorMoving=/hoda|se krece|krecu|prelazi|putanj/.test(intentText(whole));
    for(var a=0;a<context.actorCount;a++){
      var pt=points[a],path=context.actorCount===1&&actorMoving&&points.length>=2?points:[];
      plan.actors.push({id:'A'+(a+1),label:'Subjekt '+(a+1)+' — korisnički navod',x:pt?pt.x:50,y:pt?pt.y:51,path:path,confidence:'unknown',estimated:true,
        positionStatus:pt?'USER_DECLARED_NOT_MEASURED':'NOT_SUPPLIED',pathSource:path.length?'USER_DECLARED_NOT_TRACKED':'UNKNOWN'});
    }
    var cameraPoints=declaredCoordinates(req.shotCamera,req);plan.camera.positionStatus=cameraPoints.length?'USER_DECLARED_NOT_MEASURED':'NOT_SUPPLIED';
    if(cameraPoints.length){plan.camera.x=cameraPoints[0].x;plan.camera.y=cameraPoints[0].y;}
    context.checks.forEach(function(c){plan.limitations.push(c);});
    zones.forEach(function(zone){if(zone.status==='proposed'){var count=plan.lights.filter(function(l){return l.why.indexOf(zone.name+': ')===0;}).length,wanted=specs.filter(function(s){return zones[s.zone]===zone;}).length;zone.status=count?'obrađeno, predloženo izvora: '+count:'nema raspoloživog izvora; celina nije pokrivena rasvetom';if(count<wanted)plan.limitations.push(zone.name+': nedovoljno raspoložive opreme / ograničenje novih izvora; nedostaje izvora: '+(wanted-count)+'.');}
      if(zone.partialDark){zone.status+='; unutrašnjost ostaje tamna; predlog samo za ivice/siluetu, proveriti spill';plan.limitations.push(zone.name+': Predlog za siluetu nije potvrda odsustva spill-a; tamnu unutrašnjost proveriti na setu.');}notes.push(zone.name+': '+zone.status+'.');});
    plan.rationale='PROSTORNE CELINE — IZVOR: OPIS KORISNIKA. '+notes.join(' ')+' Uloge svetla nisu nazivi planova. Postojeći izvori i pasivna kontrola nisu novi emiteri.';
    plan.localPlanning=context;return plan;
  }
  function localPlan(input){var req=request(input),zones=describedFrameZones(req.description);return localFrameZonePlan(req,zones||[{name:'KADAR',entries:[req.description]}]);}
  function canUseExistingLightOnly(input){var p=localPlan(input);return p.lights.length===0&&p.localPlanning.existingSources.length>0&&(p.localPlanning.existingOnly||sufficientExisting(request(input).description));}

  // Canonical JSON v1: sorted object keys, ordered arrays, finite JSON values only.
  // No Web Crypto, secure context, Node imports or asynchronous platform dependency.
  function canonicalJson(value) {
    var stack=[];
    function encode(v) {
      if(v===null || typeof v==='string' || typeof v==='boolean')return JSON.stringify(v);
      if(typeof v==='number' && Number.isFinite(v))return JSON.stringify(v);
      if(!v || typeof v!=='object')throw new Error('Non-JSON revision data');
      if(stack.indexOf(v)>=0)throw new Error('Cyclic revision data');
      stack.push(v);
      var result;
      if(Array.isArray(v)) {
        var entries=[];
        for(var i=0;i<v.length;i++)entries.push(encode(v[i]));
        result='['+entries.join(',')+']';
      } else {
        if(Object.prototype.toString.call(v)!=='[object Object]')throw new Error('Non-JSON object');
        result='{'+Object.keys(v).sort().map(function(k){return JSON.stringify(k)+':'+encode(v[k]);}).join(',')+'}';
      }
      stack.pop();return result;
    }
    return encode(value);
  }
  function sha256(value) {
    var bytes=[],i,c;
    for(i=0;i<value.length;i++) {
      c=value.charCodeAt(i);
      if(c>=0xd800 && c<=0xdbff && i+1<value.length && value.charCodeAt(i+1)>=0xdc00 && value.charCodeAt(i+1)<=0xdfff)
        c=0x10000+((c-0xd800)<<10)+(value.charCodeAt(++i)-0xdc00);
      else if(c>=0xd800 && c<=0xdfff)c=0xfffd;
      if(c<128)bytes.push(c);
      else if(c<2048)bytes.push(192|(c>>6),128|(c&63));
      else if(c<65536)bytes.push(224|(c>>12),128|((c>>6)&63),128|(c&63));
      else bytes.push(240|(c>>18),128|((c>>12)&63),128|((c>>6)&63),128|(c&63));
    }
    var h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var k=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    var bitLength=bytes.length*8;
    bytes.push(128);while(bytes.length%64!==56)bytes.push(0);
    var hi=Math.floor(bitLength/4294967296),lo=bitLength>>>0;
    for(i=3;i>=0;i--)bytes.push((hi>>>(i*8))&255);
    for(i=3;i>=0;i--)bytes.push((lo>>>(i*8))&255);
    function rotate(x,n){return (x>>>n)|(x<<(32-n));}
    for(var offset=0;offset<bytes.length;offset+=64) {
      var w=[];
      for(i=0;i<16;i++)w[i]=(bytes[offset+4*i]<<24)|(bytes[offset+4*i+1]<<16)|(bytes[offset+4*i+2]<<8)|bytes[offset+4*i+3];
      for(i=16;i<64;i++) {
        var s0=rotate(w[i-15],7)^rotate(w[i-15],18)^(w[i-15]>>>3);
        var s1=rotate(w[i-2],17)^rotate(w[i-2],19)^(w[i-2]>>>10);
        w[i]=(w[i-16]+s0+w[i-7]+s1)|0;
      }
      var a=h[0],b=h[1],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7],cc=h[2];
      for(i=0;i<64;i++) {
        var t1=(hh+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+k[i]+w[i])|0;
        var t2=((rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&cc)^(b&cc)))|0;
        hh=g;g=f;f=e;e=(d+t1)|0;d=cc;cc=b;b=a;a=(t1+t2)|0;
      }
      [a,b,cc,d,e,f,g,hh].forEach(function(v,j){h[j]=(h[j]+v)|0;});
    }
    return h.map(function(n){return ('00000000'+(n>>>0).toString(16)).slice(-8);}).join('');
  }
  function freezeJson(value) {
    if(value && typeof value==='object') {
      Object.keys(value).forEach(function(k){freezeJson(value[k]);});Object.freeze(value);
    }
    return value;
  }
  function planHash(plan){return sha256(canonicalJson(plan));}
  function provenance(plan, req) {
    var camera={};
    Object.keys(req.cameraOverrides).forEach(function(k){
      camera[k]=req.cameraOverrides[k]==null?'estimated':'dop-specified';
    });
    return {lightSettings:'estimated',cameraSettings:camera,
      geometry:plan.geometry.measured?'confirmed-by-user':'estimated',
      location:plan.location.coordinatesVerified && plan.location.latitude!==null && plan.location.longitude!==null?'confirmed-by-user':'estimated',
      inventory:plan.mode==='own'?'user-declared':'unconfirmed',
      exposure:'unconfirmed',blocking:'estimated'};
  }
  function revisionPayload(revision) {
    return {schemaVersion:revision.schemaVersion,sceneId:revision.sceneId,
      parentRevisionId:revision.parentRevisionId,sequence:revision.sequence,
      nextLightId:revision.nextLightId,planHash:revision.planHash};
  }
  function verifyRevision(revision) {
    if(!revision || revision.schemaVersion!==1 || !/^[A-Za-z0-9_-]{1,100}$/.test(revision.sceneId) ||
      !Number.isInteger(revision.sequence) || revision.sequence<1 ||
      !Number.isInteger(revision.nextLightId) || revision.nextLightId<1 ||
      (revision.sequence===1 ? revision.parentRevisionId!==null : !/^rev-[a-f0-9]{64}$/.test(revision.parentRevisionId)))
      throw new Error('Invalid revision metadata');
    var plan=revision.plan;
    if(!plan || plan.version!==VERSION || !Array.isArray(plan.lights) || !plan.cameraSettings || !plan.dataStatus)
      throw new Error('Invalid validated plan');
    function range(value,min,max,nullable) {
      if(nullable && value===null)return;
      if(typeof value!=='number' || !Number.isFinite(value) || value<min || value>max)
        throw new Error('Invalid validated numeric data');
    }
    if(plan.lights.length>MAX_LIGHTS || !Array.isArray(plan.actors) || !plan.geometry || !plan.location ||
      typeof plan.dopRequest!=='string' || ['ai','local'].indexOf(plan.source)<0 || ['own','best'].indexOf(plan.mode)<0 ||
      plan.dataStatus.lightSettings!=='estimated' || plan.dataStatus.exposure!=='unconfirmed')
      throw new Error('Invalid validated plan data');
    // A DoP manual revision is a creative plan edit, not a physical observation.
    // Older AI/local plans do not carry this optional last-edit provenance.
    if(plan.localPlanning!==undefined){validateLocalPlanning(plan.localPlanning);if(plan.source!=='local'||plan.actors.length!==plan.localPlanning.actorCount)throw new Error('Local context does not match declared subjects');plan.actors.forEach(function(a){if(['NOT_SUPPLIED','USER_DECLARED_NOT_MEASURED'].indexOf(a.positionStatus)<0||['UNKNOWN','USER_DECLARED_NOT_TRACKED'].indexOf(a.pathSource)<0)throw new Error('Invalid declared position provenance');range(a.x,5,95);range(a.y,5,95);});}
    var dopEdit=plan.dopLocalVariant;
    if(dopEdit!==undefined){
      var allowedLightFields=['x','y','heightM','distanceM','intensityPct','kelvin'];
      var allowedCameraFields=['fps','shutterAngle','aperture','iso','whiteBalanceK','ndStops'];
      if(!dopEdit||typeof dopEdit!=='object'||Array.isArray(dopEdit)||
        dopEdit.contract!=='lightingai-dop-local-variant/1'||
        dopEdit.source!=='DOP_CONFIRMED_PLANNED_EDIT_NOT_PHYSICALLY_VERIFIED'||
        dopEdit.userConfirmed!==true||
        dopEdit.physicalFixtureCommandsPerformed!==false||
        dopEdit.meterEvidenceVerified!==false||
        dopEdit.cameraExposureVerified!==false||
        dopEdit.videoRelightGenerated!==false||
        meterText(dopEdit.reason,500)!==dopEdit.reason||
        plan.dopRequest!==dopEdit.reason||
        !Array.isArray(dopEdit.changedLights)||dopEdit.changedLights.length>MAX_LIGHTS||
        !Array.isArray(dopEdit.changedCameraFields)||dopEdit.changedCameraFields.length>6||
        (dopEdit.bookCardIds!==undefined&&(!Array.isArray(dopEdit.bookCardIds)||dopEdit.bookCardIds.length>8))||
        plan.dataStatus.dopLocalVariant!=='user-specified-plan-only-not-measured')
        throw new Error('Invalid DoP planned-variant provenance');
      var dopSeen=Object.create(null);
      dopEdit.changedLights.forEach(function(item){
        if(!item||typeof item!=='object'||Array.isArray(item)||dopSeen[item.lightId]||
          !plan.lights.some(function(l){return l.id===item.lightId;})||
          !Array.isArray(item.fields)||!item.fields.length||
          item.fields.length>allowedLightFields.length||
          item.fields.some(function(k,i){return allowedLightFields.indexOf(k)<0||
            item.fields.indexOf(k)!==i;}))
          throw new Error('Invalid DoP changed-light provenance');
        dopSeen[item.lightId]=true;
      });
      if(dopEdit.changedCameraFields.some(function(k,i){
        return allowedCameraFields.indexOf(k)<0||
          dopEdit.changedCameraFields.indexOf(k)!==i;
      }))throw new Error('Invalid DoP changed-camera provenance');
      if(!dopEdit.changedLights.length&&!dopEdit.changedCameraFields.length)
        throw new Error('DoP provenance without a planned change');
      var attachedCards=plan.knowledgeBasis&&Array.isArray(plan.knowledgeBasis.cards)?
        plan.knowledgeBasis.cards:[];
      if((dopEdit.bookCardIds||[]).some(function(k,i){
        return typeof k!=='string'||dopEdit.bookCardIds.indexOf(k)!==i||
          !attachedCards.some(function(card){return card.id===k;});
      }))throw new Error('DoP provenance cannot invent book sources');
    }else if(plan.dataStatus.dopLocalVariant!==undefined){
      throw new Error('Orphaned DoP planned-variant provenance');
    }
    if(plan.spatialScene!==undefined)validateSpatialScene(plan.spatialScene,plan);
    var cameraRanges={fps:[1,120],shutterAngle:[11.25,360],aperture:[0.7,32],iso:[50,25600],
      whiteBalanceK:[1700,20000],ndStops:[0,12],focalLengthMm:[8,300]};
    if(plan.spatialLayout!==undefined){
      var spatial=plan.spatialLayout;
      if(!spatial||spatial.version!==1||spatial.axis!=='X_RIGHT_Y_BACK_Z_UP'||
         spatial.status!=='USER_PLANNED_NOT_MEASURED'||!Array.isArray(spatial.lightDirections)||spatial.lightDirections.length>MAX_LIGHTS)
        throw new Error('Invalid spatial layout contract');
      range(spatial.cameraHeightM,0.1,25,true);if(spatial.roomHeightM!==undefined)range(spatial.roomHeightM,0.5,25,true);var directionIds=[];
      spatial.lightDirections.forEach(function(d){var light=d&&plan.lights.find(function(l){return l.id===d.lightId;});if(!light||directionIds.indexOf(d.lightId)>=0||light.angleDeg!==d.azimuthDeg||light.beamAngleDeg!==d.spreadDeg)throw new Error('Invalid spatial light identity or settings');directionIds.push(d.lightId);range(d.azimuthDeg,0,360);range(d.spreadDeg,5,180,true);});
    }
    if(plan.inventoryReplacement!==undefined){var replacement=plan.inventoryReplacement;
      if(!replacement||replacement.version!==1||replacement.confirmed!==true||replacement.status!=='USER_PLANNED_NOT_MEASURED'||
         !meterText(replacement.reason,500)||!/^L[1-9]\d{0,8}$/.test(replacement.oldLightId)||
         plan.lights.some(function(l){return l.id===replacement.oldLightId;})||
         !plan.lights.some(function(l){return l.id===replacement.newLightId&&l.fixtureId===replacement.fixtureId&&l.available===true;}))
        throw new Error('Invalid inventory replacement provenance');
    }
    if(plan.sceneSpatialVariant!==undefined){var spatialEdit=plan.sceneSpatialVariant;if(!plan.spatialLayout||!spatialEdit||spatialEdit.version!==1||spatialEdit.confirmed!==true||spatialEdit.status!=='USER_PLANNED_NOT_MEASURED'||!meterText(spatialEdit.reason,500))throw new Error('Invalid spatial revision provenance');}
    [plan.inventoryReplacement,plan.sceneSpatialVariant].forEach(function(edit){if(edit&&edit.baseSequence!==undefined&&(!Number.isInteger(edit.baseSequence)||edit.baseSequence<1||edit.baseSequence>=revision.sequence))throw new Error('Invalid local edit origin');});
    Object.keys(cameraRanges).forEach(function(k){range(plan.cameraSettings[k],cameraRanges[k][0],cameraRanges[k][1],k==='focalLengthMm');});
    range(plan.geometry.widthM,0.5,100,true);range(plan.geometry.depthM,0.5,100,true);
    var ids=Object.create(null);
    plan.lights.forEach(function(l){
      if(!/^L[1-9]\d{0,8}$/.test(l.id) || ids[l.id] || Number(l.id.slice(1))>=revision.nextLightId)
        throw new Error('Invalid light identity');
      ids[l.id]=true;
      if(ROLES.indexOf(l.role)<0 || l.estimated!==true || typeof l.fixtureId!=='string' || typeof l.fixtureName!=='string' ||
        !Array.isArray(l.coverageStages) || l.coverageStages.some(function(n){return !Number.isInteger(n)||n<0||n>15;}))
        throw new Error('Invalid validated light data');
      range(l.x,5,95);range(l.y,5,95);range(l.heightM,0.1,25,true);range(l.distanceM,0.1,100,true);
      range(l.angleDeg,0,360,true);range(l.intensityPct,0,100,true);range(l.kelvin,1000,20000,true);
      range(l.verticalTiltDeg,-90,90,true);range(l.beamAngleDeg,5,180,true);range(l.powerDrawW,1,100000,true);
      if(l.declaredCctRange){range(l.declaredCctRange.min,1000,20000);range(l.declaredCctRange.max,1000,20000);if(l.declaredCctRange.min>l.declaredCctRange.max||l.declaredCctRange.status!=='INVENTORY_DECLARED')throw new Error('Invalid inventory CCT limits');}
    });
    // On-set user reports are not AI estimates and never constitute a lux-meter measurement.
    var readings=plan.distanceMeasurements===undefined?[]:plan.distanceMeasurements;
    if(!Array.isArray(readings)||readings.length>MAX_LIGHTS)throw new Error('Invalid fixture distance evidence');
    var readingIds=Object.create(null);
    readings.forEach(function(m){
      if(!m || typeof m!=='object' || typeof m.lightId!=='string' || readingIds[m.lightId] ||
        plan.mode!=='own' || m.source!=='USER_REPORTED_ON_SET_NOT_INDEPENDENTLY_VERIFIED' ||
        m.target!=='SUBJECT_AT_MEASUREMENT_POINT' || m.userAttested!==true ||
        measuredFixtureDistance(m.distanceM)!==m.distanceM)
        throw new Error('Invalid fixture distance evidence');
      var light=plan.lights.find(function(l){return l.id===m.lightId;});
      if(!light||!light.available||!light.fixtureId||m.fixtureId!==light.fixtureId)
        throw new Error('Fixture distance must refer to an owned light in this revision');
      readingIds[m.lightId]=m;
    });
    if(readings.length&&plan.dataStatus.distanceMeasurements!=='user-reported-not-independently-verified')
      throw new Error('Unlabeled fixture distance measurement');
    // User-reported physical incident meter reading, never a manufacturer's lux figure.
    var incidentReports=plan.incidentLuxReadings===undefined?[]:plan.incidentLuxReadings;
    if(!Array.isArray(incidentReports)||incidentReports.length>MAX_LIGHTS)
      throw new Error('Invalid on-set incident lux evidence');
    var incidentIds=Object.create(null);
    incidentReports.forEach(function(m){
      if(!m||typeof m!=='object'||typeof m.lightId!=='string'||incidentIds[m.lightId]||
        plan.mode!=='own'||m.source!=='USER_REPORTED_INCIDENT_LUX_NOT_INDEPENDENTLY_VERIFIED'||
        m.unit!=='lx'||m.meterType!=='INCIDENT_LUX_METER'||
        m.target!=='SUBJECT_AT_MEASUREMENT_POINT'||
        m.measurementScope!=='FIXTURE_ISOLATED_OTHER_SOURCES_CONTROLLED'||
        m.userAttested!==true||m.fixtureIsolated!==true||
        typeof m.lux!=='number'||incidentLux(m.lux)!==m.lux)
        throw new Error('Invalid on-set incident lux evidence');
      if(m.protocolVersion!==undefined){
        // Archived V2 readings remain valid, but local wall-clock times are not
        // absolute instants. V3 records bind user-reported meter ID and UTC offset.
        if((m.protocolVersion!==2&&m.protocolVersion!==3)||
          meterText(m.meterModel,120)!==m.meterModel||
          meterText(m.measurementPoint,100)!==m.measurementPoint||
          meterOrientation(m.receptorOrientation)!==m.receptorOrientation||
          meterLocalTime(m.measuredAtLocal)!==m.measuredAtLocal||
          m.calibrationStatus!=='NOT_INDEPENDENTLY_VERIFIED')
          throw new Error('Invalid incident meter context or calibration provenance');
        if(m.protocolVersion===3){
          if(meterText(m.meterIdentifier,80)!==m.meterIdentifier||!m.measuredAtLocal||
            typeof m.utcOffsetMinutes!=='number'||!Number.isInteger(m.utcOffsetMinutes)||
            m.utcOffsetMinutes< -720||m.utcOffsetMinutes>840||
            m.utcOffsetMinutes%15!==0)
            throw new Error('Invalid incident meter identity or UTC offset');
        }else if(m.meterIdentifier!==undefined||m.utcOffsetMinutes!==undefined){
          throw new Error('V2 reading cannot claim V3 meter identity or UTC offset');
        }
      }else if(m.meterModel!==undefined||m.measurementPoint!==undefined||
        m.receptorOrientation!==undefined||m.measuredAtLocal!==undefined||
        m.calibrationStatus!==undefined||m.meterIdentifier!==undefined||
        m.utcOffsetMinutes!==undefined){
        throw new Error('Unversioned incident meter metadata');
      }
      var light=plan.lights.find(function(l){return l.id===m.lightId;});
      var distance=readingIds[m.lightId];
      if(!light||!light.available||!light.fixtureId||m.fixtureId!==light.fixtureId||
        !distance||distance.fixtureId!==m.fixtureId||
        m.distanceMAtMeasurement!==distance.distanceM)
        throw new Error('On-set incident lux evidence requires matching measured distance');
      incidentIds[m.lightId]=m;
    });
    if(incidentReports.length &&
      plan.dataStatus.incidentLuxReadings!=='user-reported-not-independently-verified')
      throw new Error('Unlabeled on-set incident meter values');
    // A user-reported ALL-SOURCES-ON incident meter observation is neither
    // the sum of isolated contributions nor a measured camera exposure.
    var sceneMeter=plan.sceneIncidentLuxReading;
    if(sceneMeter!==undefined){
      var availableSceneLights=plan.lights.filter(function(l){return l.available;});
      if(!sceneMeter||typeof sceneMeter!=='object'||Array.isArray(sceneMeter)||
        plan.mode!=='own'||!availableSceneLights.length||
        sceneMeter.protocolVersion!==1||
        sceneMeter.source!=='USER_REPORTED_COMBINED_SCENE_INCIDENT_LUX_NOT_INDEPENDENTLY_VERIFIED'||
        sceneMeter.unit!=='lx'||sceneMeter.meterType!=='INCIDENT_LUX_METER'||
        sceneMeter.target!=='SUBJECT_AT_MEASUREMENT_POINT'||
        sceneMeter.measurementScope!=='ALL_PLANNED_AVAILABLE_SOURCES_ACTIVE_AMBIENT_INCLUDED'||
        sceneMeter.receptorOrientation!=='RECEPTOR_TOWARD_CAMERA'||
        sceneMeter.userAttested!==true||sceneMeter.allSourcesActiveConfirmed!==true||
        sceneMeter.calibrationStatus!=='NOT_INDEPENDENTLY_VERIFIED'||
        typeof sceneMeter.lux!=='number'||incidentLux(sceneMeter.lux)!==sceneMeter.lux||
        meterText(sceneMeter.meterModel,120)!==sceneMeter.meterModel||
        meterText(sceneMeter.meterIdentifier,80)!==sceneMeter.meterIdentifier||
        meterText(sceneMeter.measurementPoint,100)!==sceneMeter.measurementPoint||
        meterLocalTime(sceneMeter.measuredAtLocal)!==sceneMeter.measuredAtLocal||
        !sceneMeter.measuredAtLocal||
        typeof sceneMeter.utcOffsetMinutes!=='number'||
        !Number.isInteger(sceneMeter.utcOffsetMinutes)||
        sceneMeter.utcOffsetMinutes< -720||sceneMeter.utcOffsetMinutes>840||
        sceneMeter.utcOffsetMinutes%15!==0||
        sceneMeter.fixtureCount!==availableSceneLights.length||
        sceneMeter.setupFingerprint!==sceneMeterSetupFingerprint(plan)||
        plan.dataStatus.sceneIncidentLuxReading!=='user-reported-not-independently-verified')
        throw new Error('Invalid or stale combined-scene incident meter evidence');
    }else if(plan.dataStatus.sceneIncidentLuxReading!==undefined){
      throw new Error('Orphaned combined-scene incident meter status');
    }
    // Human-transcribed gray-card waveform evidence is bound to an extant
    // whole-scene meter reading and camera settings, NOT independently calibrated.
    var waveform=plan.cameraGrayCardWaveformReading;
    if(waveform!==undefined){
      if(!sceneMeter||!waveform||typeof waveform!=='object'||Array.isArray(waveform)||
        plan.mode!=='own'||![1,2].includes(waveform.protocolVersion)||
        waveform.source!=='USER_REPORTED_GRAY_CARD_WAVEFORM_NOT_INDEPENDENTLY_VERIFIED'||
        waveform.subject!=='USER_DECLARED_NEUTRAL_GRAY_CARD_AT_SCENE_MEASUREMENT_POINT'||
        waveform.unit!=='IRE'||waveform.userAttested!==true||
        waveform.grayCardPlacedConfirmed!==true||
        waveform.cameraSettingsMatchedConfirmed!==true||
        waveform.allSourcesActiveConfirmed!==true||
        waveform.calibrationStatus!=='NOT_INDEPENDENTLY_VERIFIED'||
        typeof waveform.waveformIre!=='number'||
        waveformIre(waveform.waveformIre)!==waveform.waveformIre||
        ['CAMERA_INTERNAL','EXTERNAL_MONITOR'].indexOf(waveform.waveformSource)<0||
        ['RECORDING_SIGNAL','DISPLAY_LUT_SIGNAL','UNKNOWN'].indexOf(waveform.signalPath)<0||
        meterText(waveform.cameraModel,120)!==waveform.cameraModel||
        meterText(waveform.recordingProfile,120)!==waveform.recordingProfile||
        meterText(waveform.grayCardIdentifier,100)!==waveform.grayCardIdentifier||
        waveform.measurementPoint!==sceneMeter.measurementPoint||
        meterLocalTime(waveform.measuredAtLocal)!==waveform.measuredAtLocal||
        !waveform.measuredAtLocal||
        typeof waveform.utcOffsetMinutes!=='number'||
        !Number.isInteger(waveform.utcOffsetMinutes)||
        waveform.utcOffsetMinutes< -720||waveform.utcOffsetMinutes>840||
        waveform.utcOffsetMinutes%15!==0||
        waveform.sceneReadingHash!==sha256(canonicalJson(sceneMeter))||
        waveform.cameraSettingsHash!==sha256(canonicalJson(plan.cameraSettings))||
        plan.dataStatus.cameraGrayCardWaveformReading!=='user-reported-not-independently-verified')
        throw new Error('Invalid or stale user-reported camera gray-card waveform evidence');
      var waveformHasReference=waveform.userReferenceIre!==null;
      if((waveformHasReference&&(
          typeof waveform.userReferenceIre!=='number'||
          waveformIre(waveform.userReferenceIre)!==waveform.userReferenceIre||
          meterText(waveform.referenceBasis,180)!==waveform.referenceBasis||
          waveform.signalPath==='UNKNOWN'))||
        (!waveformHasReference&&waveform.referenceBasis!==null))
        throw new Error('Invalid user-specified waveform reference');
      // V1 is immutable historical evidence, not silently upgraded to a V2
      // reference with verified signal levels or LUT provenance.
      var v2OnlyFields=['signalCodeRange','observedTransferLabel',
        'monitoringTransformId','signalContextHash','referenceContextConfirmed',
        'referenceContextHash'];
      if(waveform.protocolVersion===1){
        if(v2OnlyFields.some(function(k){return waveform[k]!==undefined;}))
          throw new Error('V1 camera waveform cannot assert V2 signal context');
      }else{
        if(['FULL_DATA','VIDEO_LEGAL','UNKNOWN'].indexOf(waveform.signalCodeRange)<0||
          meterText(waveform.observedTransferLabel,120)!==waveform.observedTransferLabel||
          (waveform.signalPath==='DISPLAY_LUT_SIGNAL'?
            waveform.monitoringTransformId!==null&&
              meterText(waveform.monitoringTransformId,120)!==waveform.monitoringTransformId:
            waveform.monitoringTransformId!==null)||
          waveform.signalContextHash!==cameraWaveformSignalContextHash(waveform))
          throw new Error('Invalid V2 camera waveform signal context or fingerprint');
        if(waveformHasReference){
          if(waveform.referenceContextConfirmed!==true||
            waveform.signalPath==='UNKNOWN'||waveform.signalCodeRange==='UNKNOWN'||
            (waveform.signalPath==='DISPLAY_LUT_SIGNAL'&&!waveform.monitoringTransformId)||
            waveform.referenceContextHash!==waveform.signalContextHash)
            throw new Error('V2 waveform reference requires matching user-attested signal context');
        }else if(waveform.referenceContextConfirmed!==false||
          waveform.referenceContextHash!==null){
          throw new Error('V2 waveform cannot claim a missing reference');
        }
      }
      var cameraMeterSpan=Math.abs(meterUtcMinute(waveform.measuredAtLocal,waveform.utcOffsetMinutes)-
        meterUtcMinute(sceneMeter.measuredAtLocal,sceneMeter.utcOffsetMinutes));
      if(!Number.isFinite(cameraMeterSpan)||cameraMeterSpan>15)
        throw new Error('Waveform and whole-scene meter readings are not in the same 15-minute session');
    }else if(plan.dataStatus.cameraGrayCardWaveformReading!==undefined){
      throw new Error('Orphaned camera waveform evidence status');
    }
    // Only an explicitly attested mounted optic can unlock a published reference.
    var attestations=plan.opticConfirmations===undefined?[]:plan.opticConfirmations;
    if(!Array.isArray(attestations)||attestations.length>MAX_LIGHTS)
      throw new Error('Invalid mounted optic evidence');
    var opticsByLight=Object.create(null);
    attestations.forEach(function(a){
      if(!a||typeof a!=='object'||!/^L[1-9][0-9]{0,8}$/.test(a.lightId)||
        opticsByLight[a.lightId]||plan.mode!=='own'||
        a.source!=='USER_REPORTED_MOUNTED_OPTIC_NOT_INDEPENDENTLY_VERIFIED'||
        a.userAttested!==true||typeof a.opticId!=='string'||a.opticId.length>60)
        throw new Error('Invalid mounted optic evidence');
      var light=plan.lights.find(function(l){return l.id===a.lightId;});
      var basis=plan.photometricBasis&&Array.isArray(plan.photometricBasis.entries)?
        plan.photometricBasis.entries.find(function(e){return e.lightId===a.lightId;}):null;
      if(!light||!light.available||light.fixtureId!==a.fixtureId||!basis||
        !basis.requiresAttestedOptic||basis.fixtureId!==a.fixtureId||
        !Array.isArray(basis.samples)||!basis.samples.some(function(sample){return sample.opticId===a.opticId;}))
        throw new Error('Mounted optic is not a verified profile option for this light');
      opticsByLight[a.lightId]=a;
    });
    if(attestations.length&&plan.dataStatus.mountedOptics!=='user-reported-not-independently-verified')
      throw new Error('Unlabeled on-set optic confirmation');
    if(plan.photometricBasis && Array.isArray(plan.photometricBasis.entries)){
      plan.photometricBasis.entries.forEach(function(e){
        if(!e||e.onSetLux!==null)throw new Error('Invalid on-set photometric claim');
        var reading=readingIds[e.lightId];
        var verifiedOptic=opticsByLight[e.lightId];
        var lightForOptic=plan.lights.find(function(l){return l.id===e.lightId;});
        if(e.requiresAttestedOptic){
          var selectedOptic=verifiedOptic&&verifiedOptic.fixtureId===e.fixtureId?verifiedOptic.opticId:null;
          if((e.attestedOpticId||null)!==selectedOptic||!lightForOptic)
            throw new Error('Missing or mismatched physical optic confirmation');
          var opticSamples=(Array.isArray(e.samples)?e.samples:[]).filter(function(s){
            return selectedOptic!==null&&s.opticId===selectedOptic;
          });
          var expectedMatch=!!(selectedOptic&&opticSamples.length&&lightForOptic.available&&
            lightForOptic.intensityPct===100&&lightForOptic.kelvin===e.cctK&&
            !lightForOptic.modifier&&opticSamples[0].beamAngleDeg===lightForOptic.beamAngleDeg);
          if(e.configurationMatchesReference!==expectedMatch)
            throw new Error('Optic reference configuration is not supported');
        }
        if(e.measuredDistanceM!==null && (!reading || reading.fixtureId!==e.fixtureId ||
          reading.distanceM!==e.measuredDistanceM))
          throw new Error('Fixture distance source mismatch');
        if(reading&&reading.fixtureId===e.fixtureId&&e.measuredDistanceM!==reading.distanceM)
          throw new Error('Fixture distance binding missing');
        var selected=e.publishedReferenceAtMeasuredDistance;
        if(selected!=null){
          var light=plan.lights.find(function(l){return l.id===e.lightId;});
          var sample=(Array.isArray(e.samples)?e.samples:[]).find(function(s){
            return light&&s.distanceM===e.measuredDistanceM&&s.beamAngleDeg===light.beamAngleDeg;
          });
          if(!reading||!light||e.configurationMatchesReference!==true||!sample||
            selected.lux!==sample.lux||selected.distanceM!==sample.distanceM||
            selected.beamAngleDeg!==sample.beamAngleDeg||
            (e.requiresAttestedOptic && (!verifiedOptic||selected.opticId!==verifiedOptic.opticId||
              sample.opticId!==verifiedOptic.opticId))||
            selected.status!=='MANUFACTURER_REFERENCE_NOT_ON_SET_MEASUREMENT')
            throw new Error('Invalid manufacturer sample at reported distance');
        }
      });
    }
    if(planHash(plan)!==revision.planHash || revision.revisionId!=='rev-'+sha256(canonicalJson(revisionPayload(revision))) ||
      revision.lightPlotRevisionId!=='plot-'+revision.revisionId.slice(4))throw new Error('Revision integrity mismatch');
    return true;
  }
  function createRevision(raw, input, source, parent, sceneId) {
    if(parent)verifyRevision(parent);
    sceneId=sceneId || (parent&&parent.sceneId);
    if(!/^[A-Za-z0-9_-]{1,100}$/.test(sceneId||'') || (parent&&parent.sceneId!==sceneId))throw new Error('Invalid scene identity');
    var req=request(input);
    req.previousPlan=parent ? Object.assign({},parent.plan,{nextLightId:parent.nextLightId}) : null;
    var plan=sanitizePlan(raw,req,source);
    plan.dataStatus=provenance(plan,req);
    var next=plan.lights.reduce(function(n,l){return Math.max(n,Number(l.id.slice(1))+1);},parent?parent.nextLightId:1);
    var revision={schemaVersion:1,sceneId:sceneId,parentRevisionId:parent?parent.revisionId:null,
      sequence:parent?parent.sequence+1:1,nextLightId:next,plan:plan,planHash:planHash(plan)};
    revision.revisionId='rev-'+sha256(canonicalJson(revisionPayload(revision)));
    revision.lightPlotRevisionId='plot-'+revision.revisionId.slice(4);
    verifyRevision(revision);
    return freezeJson(revision);
  }
  // Strict DoP-specified PLANNED numerical parameters. No clipping or inference.
  function dopNumber(value,min,max){
    if(typeof value!=='string'&&typeof value!=='number')return null;
    if(typeof value==='string'&&!/^(?:[0-9]+(?:[.][0-9]+)?|[.][0-9]+)$/.test(value.trim()))
      return null;
    var n=Number(value);
    return Number.isFinite(n)&&n>=min&&n<=max?n:null;
  }
  function invalidateChangedRigEvidence(plan){
    if(plan.spatialScene)plan.spatialScene.photometry=[];
    plan.incidentLuxReadings=[];plan.distanceMeasurements=[];plan.opticConfirmations=[];
    ['incidentLuxReadings','distanceMeasurements','opticConfirmations','sceneIncidentLuxReading','cameraGrayCardWaveformReading','photometricBasis'].forEach(function(k){delete plan.dataStatus[k];if(['sceneIncidentLuxReading','cameraGrayCardWaveformReading','photometricBasis'].indexOf(k)>=0)delete plan[k];});
    delete plan.dopLocalVariant;delete plan.dataStatus.dopLocalVariant;
  }
  function finishPlannedRevision(parent,plan,next){
    var revision={schemaVersion:1,sceneId:parent.sceneId,parentRevisionId:parent.revisionId,sequence:parent.sequence+1,nextLightId:next||parent.nextLightId,plan:plan,planHash:planHash(plan)};
    revision.revisionId='rev-'+sha256(canonicalJson(revisionPayload(revision)));revision.lightPlotRevisionId='plot-'+revision.revisionId.slice(4);verifyRevision(revision);return freezeJson(revision);
  }
  function createInventoryReplacementRevision(parent,report,items){
    verifyRevision(parent);
    if(!report||report.confirmed!==true||Object.keys(report).some(function(k){return ['confirmed','reason','lightId','inventoryId'].indexOf(k)<0;})||!meterText(report.reason,500))throw new Error('Confirmed replacement reason required');
    var inventoryRows=equipment(items),matches=inventoryRows.filter(function(e){return e.id===report.inventoryId;});
    if(matches.length!==1)throw new Error('Unique inventory fixture required');var selected=matches[0];
    if(!selected.fixtureId)throw new Error('Catalog fixture identity required');
    var plan=JSON.parse(canonicalJson(parent.plan)),light=plan.lights.find(function(l){return l.id===report.lightId;});if(!light)throw new Error('Unknown light');
    if(light.fixtureId===selected.fixtureId&&light.available)throw new Error('No fixture change');
    if(plan.lights.filter(function(l){return l.id!==report.lightId&&l.available&&l.fixtureId===selected.fixtureId;}).length>=selected.qty)throw new Error('Inventory quantity exceeded');
    invalidateChangedRigEvidence(plan);delete plan.sceneSpatialVariant;
    if(plan.spatialScene){plan.spatialScene.lightGeometry=plan.spatialScene.lightGeometry.filter(function(x){return x.lightId!==light.id;});plan.spatialScene.photometry=plan.spatialScene.photometry.filter(function(x){return x.lightId!==light.id;});}
    var oldId=light.id;light.id='L'+parent.nextLightId;light.fixtureId=selected.fixtureId;light.fixtureName=selected.name;light.available=true;light.powerDrawW=selected.powerDrawW;
    plan.source='local';plan.summary=report.reason.trim();plan.rationale='';light.why=report.reason.trim();light.color='';
    light.kelvin=selected.cctK&&selected.cctK.min!==null&&selected.cctK.max!==null&&light.kelvin>=selected.cctK.min&&light.kelvin<=selected.cctK.max?light.kelvin:null;
    light.intensityPct=null;light.modifier='';light.beamAngleDeg=null;light.angleDeg=null;light.verticalTiltDeg=null;
    if(selected.cctK&&selected.cctK.min!==null&&selected.cctK.max!==null&&selected.cctK.min<=selected.cctK.max)light.declaredCctRange={min:selected.cctK.min,max:selected.cctK.max,status:'INVENTORY_DECLARED'};else delete light.declaredCctRange;
    if(plan.spatialLayout)plan.spatialLayout.lightDirections=plan.spatialLayout.lightDirections.filter(function(d){return d.lightId!==oldId;});
    plan.inventoryReplacement={version:1,baseSequence:parent.sequence,confirmed:true,status:'USER_PLANNED_NOT_MEASURED',reason:report.reason.trim(),oldLightId:oldId,newLightId:light.id,fixtureId:selected.fixtureId,inventoryId:selected.id};
    return finishPlannedRevision(parent,plan,parent.nextLightId+1);
  }
  function createSceneSpatialRevision(parent,report){
    verifyRevision(parent);
    if(!report||report.confirmed!==true||Object.keys(report).some(function(k){return ['confirmed','reason','cameraHeightM','roomHeightM','cameraPosition','actorPositions','lights'].indexOf(k)<0;})||!meterText(report.reason,500)||!Array.isArray(report.lights)||report.lights.length>MAX_LIGHTS)throw new Error('Confirmed spatial edit required');
    if(!report.lights.length&&!Object.prototype.hasOwnProperty.call(report,'cameraHeightM')&&!Object.prototype.hasOwnProperty.call(report,'roomHeightM')&&!report.cameraPosition&&!(Array.isArray(report.actorPositions)&&report.actorPositions.length))throw new Error('No spatial edit');
    var plan=JSON.parse(canonicalJson(parent.plan)),previous=plan.spatialLayout||{cameraHeightM:null,lightDirections:[]};
    var layout={version:1,axis:'X_RIGHT_Y_BACK_Z_UP',status:'USER_PLANNED_NOT_MEASURED',cameraHeightM:previous.cameraHeightM,roomHeightM:previous.roomHeightM||null,lightDirections:JSON.parse(canonicalJson(previous.lightDirections))};
    var poseChanged=false,rigChanged=false;
    function pose(item,target){if(!item||Object.keys(item).some(function(k){return ['id','x','y'].indexOf(k)<0;}))throw new Error('Invalid pose');var x=dopNumber(item.x,5,95),y=dopNumber(item.y,5,95);if(x===null||y===null)throw new Error('Invalid pose coordinates');if(target.x!==x||target.y!==y||target.positionStatus!=='USER_DECLARED_NOT_MEASURED')poseChanged=true;target.x=x;target.y=y;target.positionStatus='USER_DECLARED_NOT_MEASURED';}
    if(report.cameraPosition){if(Object.keys(report.cameraPosition).some(function(k){return ['x','y'].indexOf(k)<0;}))throw new Error('Invalid camera pose fields');pose(report.cameraPosition,plan.camera);}
    if(report.actorPositions!==undefined){if(!Array.isArray(report.actorPositions)||report.actorPositions.length>plan.actors.length)throw new Error('Invalid actor edits');var actorIds=[];report.actorPositions.forEach(function(item){var actor=plan.actors.find(function(a){return item&&a.id===item.id;});if(!actor||actorIds.indexOf(item.id)>=0)throw new Error('Unknown actor');actorIds.push(item.id);var moved=actor.x!==Number(item.x)||actor.y!==Number(item.y);pose(item,actor);if(moved){rigChanged=true;actor.path=[];actor.pathSource='UNKNOWN';}});}
    if(Object.prototype.hasOwnProperty.call(report,'roomHeightM')){layout.roomHeightM=dopNumber(report.roomHeightM,0.5,25);if(layout.roomHeightM===null)throw new Error('Invalid room height');}
    if(Object.prototype.hasOwnProperty.call(report,'cameraHeightM')){layout.cameraHeightM=dopNumber(report.cameraHeightM,0.1,25);if(layout.cameraHeightM===null)throw new Error('Invalid camera height');}
    var seen=[];report.lights.forEach(function(d){var light=plan.lights.find(function(l){return l.id===d.lightId;});if(!light||seen.indexOf(d.lightId)>=0||Object.keys(d).some(function(k){return ['lightId','azimuthDeg','spreadDeg'].indexOf(k)<0;}))throw new Error('Invalid spatial light');seen.push(d.lightId);
      var angle=dopNumber(d.azimuthDeg,0,360),spread=d.spreadDeg===undefined||d.spreadDeg===null?null:dopNumber(d.spreadDeg,5,180);if(angle===null||(d.spreadDeg!=null&&spread===null))throw new Error('Invalid spatial angle');
      var oldDirection=layout.lightDirections.find(function(v){return v.lightId===d.lightId;});if(!oldDirection||oldDirection.azimuthDeg!==angle||oldDirection.spreadDeg!==spread)rigChanged=true;
      layout.lightDirections=layout.lightDirections.filter(function(v){return v.lightId!==d.lightId;});layout.lightDirections.push({lightId:d.lightId,azimuthDeg:angle,spreadDeg:spread});light.angleDeg=angle;light.beamAngleDeg=spread;
    });
    if(!poseChanged&&canonicalJson(previous)===canonicalJson(layout))throw new Error('No spatial change');
    if(rigChanged)invalidateChangedRigEvidence(plan);else{delete plan.dopLocalVariant;delete plan.dataStatus.dopLocalVariant;delete plan.cameraGrayCardWaveformReading;delete plan.dataStatus.cameraGrayCardWaveformReading;}delete plan.inventoryReplacement;
    plan.source='local';plan.summary=report.reason.trim();plan.rationale='';
    plan.spatialLayout=layout;plan.sceneSpatialVariant={version:1,baseSequence:parent.sequence,confirmed:true,status:'USER_PLANNED_NOT_MEASURED',reason:report.reason.trim()};
    return finishPlannedRevision(parent,plan);
  }
  // BEGIN R3 OPTIONAL SPATIAL SCENE AND APPROVED PREVIEW CONTRACT
  var R3_STATES=['CONFIRMED','USER_ENTERED','ESTIMATED','UNKNOWN'];
  function validateSpatialScene(scene,plan){
    function keys(o,allowed){if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(function(k){return allowed.indexOf(k)<0;}))throw Error('Invalid spatial fields');}
    function n(v,min,max,nullable){if(nullable&&v===null)return;if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw Error('Invalid spatial coordinate');}
    function state(o){if(R3_STATES.indexOf(o.state)<0||typeof o.evidence!=='string'||o.evidence.length>300||/[\u0000-\u001f]/.test(o.evidence)||o.state==='CONFIRMED'&&!o.evidence.trim())throw Error('Spatial provenance required');}
    function list(name,max,allowed,fn){var a=scene[name];if(!Array.isArray(a)||a.length>max)throw Error('Spatial list limit');var ids=[];a.forEach(function(o){keys(o,allowed);state(o);var id=o.id||o.actorId||o.lightId;if(id===undefined)throw Error('Spatial ID required');if(id!==undefined){if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,60}$/.test(id)||ids.indexOf(id)>=0)throw Error('Duplicate/invalid spatial ID');ids.push(id);}fn(o,o.state==='UNKNOWN');});}
    keys(scene,['version','axis','room','walls','openings','furniture','actors','camera','lightGeometry','photometry']);
    if(scene.version!==1||scene.axis!=='X_RIGHT_Y_BACK_Z_UP')throw Error('Unknown spatial scene contract');
    keys(scene.room,['state','evidence']);state(scene.room);
    var width=plan.geometry.widthM,depth=plan.geometry.depthM,ceiling=plan.spatialLayout&&plan.spatialLayout.roomHeightM;
    function xy(x,y,unknown){if(!unknown&&(!width||!depth))throw Error('Room dimensions required');n(x,0,width||100,unknown);n(y,0,depth||100,unknown);}
    list('walls',64,['id','ax','ay','bx','by','heightM','thicknessM','state','evidence'],function(w,u){xy(w.ax,w.ay,u);xy(w.bx,w.by,u);n(w.heightM,.1,ceiling||25,u);n(w.thicknessM,.02,1,u);if(!u&&Math.hypot(w.bx-w.ax,w.by-w.ay)<.05)throw Error('Zero-length wall');});
    list('openings',64,['id','wallId','kind','offsetM','widthM','bottomM','heightM','state','evidence'],function(o,u){var w=scene.walls.find(function(w){return w.id===o.wallId;});if(!w||['window','door'].indexOf(o.kind)<0)throw Error('Invalid opening wall');n(o.offsetM,0,100,u);n(o.widthM,.1,100,u);n(o.bottomM,0,25,u);n(o.heightM,.1,25,u);if(!u&&(w.state==='UNKNOWN'||o.offsetM+o.widthM>Math.hypot(w.bx-w.ax,w.by-w.ay)+1e-8||o.bottomM+o.heightM>w.heightM+1e-8))throw Error('Opening outside wall');});
    // Openings may not overlap on the same wall.
    scene.openings.forEach(function(a,i){scene.openings.slice(i+1).forEach(function(b){if(a.state!=='UNKNOWN'&&b.state!=='UNKNOWN'&&a.wallId===b.wallId&&Math.max(a.offsetM,b.offsetM)<Math.min(a.offsetM+a.widthM,b.offsetM+b.widthM)&&Math.max(a.bottomM,b.bottomM)<Math.min(a.bottomM+a.heightM,b.bottomM+b.heightM))throw Error('Overlapping openings');});});
    list('furniture',24,['id','kind','x','y','z','widthM','depthM','heightM','azimuthDeg','state','evidence'],function(o,u){if(['sofa','chair','table','cabinet','block'].indexOf(o.kind)<0)throw Error('Unknown furniture kind');xy(o.x,o.y,u);n(o.z,0,25,u);n(o.widthM,.05,100,u);n(o.depthM,.05,100,u);n(o.heightM,.05,25,u);n(o.azimuthDeg,0,360,u);if(!u){if(ceiling&&o.z+o.heightM>ceiling)throw Error('Furniture above ceiling');var a=o.azimuthDeg*Math.PI/180;[-1,1].forEach(function(sx){[-1,1].forEach(function(sy){xy(o.x+sx*o.widthM/2*Math.cos(a)-sy*o.depthM/2*Math.sin(a),o.y+sx*o.widthM/2*Math.sin(a)+sy*o.depthM/2*Math.cos(a),false);});});}});
    list('actors',16,['actorId','azimuthDeg','bodyHeightM','baseZ','posture','state','evidence'],function(o,u){if(!plan.actors.some(function(a){return a.id===o.actorId;})||['standing','seated'].indexOf(o.posture)<0)throw Error('Unknown actor geometry');n(o.azimuthDeg,0,360,u);n(o.bodyHeightM,.3,2.7,true);if(o.baseZ!==undefined)n(o.baseZ,0,25,true);});
    keys(scene.camera,['azimuthDeg','elevationDeg','horizontalFovDeg','state','evidence']);state(scene.camera);var cu=scene.camera.state==='UNKNOWN';n(scene.camera.azimuthDeg,0,360,true);n(scene.camera.elevationDeg,-90,90,true);n(scene.camera.horizontalFovDeg,1,160,true);
    list('lightGeometry',16,['lightId','reachM','state','evidence'],function(o,u){if(!plan.lights.some(function(l){return l.id===o.lightId;}))throw Error('Unknown light geometry');n(o.reachM,.1,100,true);});
    list('photometry',16,['lightId','kind','configurationHash','distanceM','lux','state','evidence'],function(o,u){if(!plan.lights.some(function(l){return l.id===o.lightId;}))throw Error('Unknown photometric light');if(o.kind!=='MANUFACTURER_REFERENCE_NOT_ON_SET'||o.configurationHash!==fixtureConfigurationHash(plan.lights.find(function(l){return l.id===o.lightId;})))throw Error('Photometry configuration binding required');n(o.distanceM,.1,100,u);n(o.lux,0,10000000,u);});
    return true;
  }
  function createSpatialSceneRevision(parent,report){
    verifyRevision(parent);
    if(!report||report.confirmed!==true||!meterText(report.reason,500)||Object.keys(report).some(function(k){return ['confirmed','reason','scene','lightOrientations'].indexOf(k)<0;}))throw Error('Confirmed geometry edit required');
    var plan=JSON.parse(canonicalJson(parent.plan));validateSpatialScene(report.scene,plan);
    var seen=[];if(!Array.isArray(report.lightOrientations)||report.lightOrientations.length>16)throw Error('Light orientation list required');
    report.lightOrientations.forEach(function(o){var l=plan.lights.find(function(l){return l.id===o.lightId;});if(!l||seen.indexOf(o.lightId)>=0||Object.keys(o).some(function(k){return ['lightId','elevationDeg'].indexOf(k)<0;})||o.elevationDeg!==null&&(typeof o.elevationDeg!=='number'||!Number.isFinite(o.elevationDeg)||o.elevationDeg< -90||o.elevationDeg>90))throw Error('Invalid light elevation');seen.push(o.lightId);l.verticalTiltDeg=o.elevationDeg;});
    if(canonicalJson(plan.lights)===canonicalJson(parent.plan.lights)&&canonicalJson(report.scene)===canonicalJson(parent.plan.spatialScene||null))throw Error('No geometry change');
    invalidateChangedRigEvidence(plan);plan.spatialScene=JSON.parse(canonicalJson(report.scene));delete plan.inventoryReplacement;
    plan.source='local';plan.summary=report.reason.trim();plan.rationale='';plan.sceneSpatialVariant={version:1,baseSequence:parent.sequence,confirmed:true,status:'USER_PLANNED_NOT_MEASURED',reason:report.reason.trim()};
    if(!plan.spatialLayout)plan.spatialLayout={version:1,axis:'X_RIGHT_Y_BACK_Z_UP',status:'USER_PLANNED_NOT_MEASURED',cameraHeightM:null,roomHeightM:null,lightDirections:[]};
    return finishPlannedRevision(parent,plan);
  }
  function finiteNumber(v){return typeof v==='number'&&Number.isFinite(v);}
  function spatialModel(plan){
    if(!plan||!plan.geometry||!Array.isArray(plan.lights))throw Error('Validated plan required');
    var scene=plan.spatialScene,layout=plan.spatialLayout||{};if(scene)validateSpatialScene(scene,plan);
    var w=plan.geometry.widthM,d=plan.geometry.depthM;
    function point(o,type){var declared=o.positionStatus==='USER_DECLARED_NOT_MEASURED',unknown=o.positionStatus==='NOT_SUPPLIED',extra=scene&&(type==='actor'?scene.actors.find(function(a){return a.actorId===o.id;}):type==='light'?scene.lightGeometry.find(function(l){return l.lightId===o.id;}):scene.camera),dir=type==='light'&&layout.axis==='X_RIGHT_Y_BACK_Z_UP'&&(layout.lightDirections||[]).find(function(v){return v.lightId===o.id;});return {id:o.id||type,type:type,x:!unknown&&w?o.x/100*w:null,y:!unknown&&d?o.y/100*d:null,z:type==='camera'?(layout.cameraHeightM==null?null:layout.cameraHeightM):type==='actor'?(extra&&extra.state!=='UNKNOWN'&&finiteNumber(extra.baseZ)?extra.baseZ:null):o.heightM,role:o.role||'',distance:o.distanceM,original:o,state:declared?'USER_ENTERED':'ESTIMATED',geometryState:extra?extra.state:'UNKNOWN',reachState:extra&&extra.reachM!==null?extra.state:'UNKNOWN',orientationState:extra?extra.state:dir?'USER_ENTERED':'UNKNOWN',positionState:declared?'USER_ENTERED':'ESTIMATED',heightState:type==='camera'&&layout.cameraHeightM!=null?'USER_ENTERED':type==='actor'&&extra&&finiteNumber(extra.baseZ)?extra.state:finiteNumber(o.heightM)?'ESTIMATED':'UNKNOWN',azimuth:type==='camera'?extra&&extra.state!=='UNKNOWN'?extra.azimuthDeg:null:dir?dir.azimuthDeg:type==='actor'?extra&&extra.state!=='UNKNOWN'?extra.azimuthDeg:null:null,elevation:type==='camera'?extra&&extra.state!=='UNKNOWN'?extra.elevationDeg:null:o.verticalTiltDeg,fov:type==='camera'&&extra&&extra.state!=='UNKNOWN'?extra.horizontalFovDeg:null,spread:dir?dir.spreadDeg:null,reach:extra&&extra.state!=='UNKNOWN'?extra.reachM:null,bodyHeight:extra&&extra.state!=='UNKNOWN'?extra.bodyHeightM:null,posture:extra&&extra.posture,kelvin:o.kelvin,intensity:o.intensityPct};}
    return {width:w,depth:d,roomHeight:layout.roomHeightM||null,state:scene?scene.room.state:plan.geometry.measured?'USER_ENTERED':'ESTIMATED',walls:scene?scene.walls:[],openings:scene?scene.openings:[],furniture:scene?scene.furniture:[],lights:plan.lights.map(function(l){return point(l,'light');}),actors:(plan.actors||[]).filter(function(a){return a.positionStatus!=='NOT_SUPPLIED';}).map(function(a){return point(a,'actor');}),camera:plan.camera&&plan.camera.positionStatus!=='NOT_SUPPLIED'?point(plan.camera,'camera'):null,directions:layout.axis==='X_RIGHT_Y_BACK_Z_UP'?layout.lightDirections||[]:[],photometry:scene?scene.photometry:[]};
  }
  var R3_PRESET_VERSION='R3-USER-APPROVED-2026-12-04';
  var R3_PRESETS=[{id:'A',kelvin:5000,keyPct:80,fillPct:50},{id:'B',kelvin:3200,keyPct:70,fillPct:35},{id:'C',kelvin:6500,keyPct:80,fillPct:20},{id:'D',kelvin:5000,keyPct:90,fillPct:10}];
  function fixtureConfigurationHash(l){return sha256(canonicalJson({fixtureId:l.fixtureId,kelvin:l.kelvin,intensityPct:l.intensityPct,modifier:l.modifier,beamAngleDeg:l.beamAngleDeg}));}
  function fixtureCapability(light){
    var limits={'aputure-ls-600c-pro-ii':[2300,10000],'aputure-storm-400x':[2500,10000]},r=limits[light.fixtureId];if(r&&light.available&&light.declaredCctRange)r=[Math.max(r[0],light.declaredCctRange.min),Math.min(r[1],light.declaredCctRange.max)];
    return r?{fixtureId:light.fixtureId,minK:r[0],maxK:r[1],minPct:0,maxPct:100,variableCct:true,status:'MANUFACTURER_CCT_MODE_DOCUMENTED',source:'https://help.aputure.com/en/'+(light.fixtureId==='aputure-storm-400x'?'storm-400x/lighting-modes':'ls-600c-pro-ii/technical-specifications-and-photometrics')}:null;
  }
  function variantPayload(v){return {version:1,id:v.id,baseSceneId:v.baseSceneId,baseRevisionId:v.baseRevisionId,basePlanHash:v.basePlanHash,presetVersion:v.presetVersion,keyId:v.keyId,fillId:v.fillId,lights:v.lights};}
  function createLightingVariants(parent,config){
    verifyRevision(parent);if(!config||config.approved!==true||config.presetVersion!==R3_PRESET_VERSION||Object.keys(config).some(function(k){return ['approved','presetVersion','keyId','fillId'].indexOf(k)<0;}))throw Error('Approved numerical presets required');
    var key=parent.plan.lights.find(function(l){return l.id===config.keyId&&l.role==='key';}),fill=parent.plan.lights.find(function(l){return l.id===config.fillId&&l.role==='fill';});
    if(!key||!fill||key.id===fill.id||!fixtureCapability(key)||!fixtureCapability(fill))throw Error('Supported selected Key/Fill capabilities required');
    var variants=R3_PRESETS.map(function(p){var v={version:1,id:p.id,baseSceneId:parent.sceneId,baseRevisionId:parent.revisionId,basePlanHash:parent.planHash,presetVersion:R3_PRESET_VERSION,keyId:key.id,fillId:fill.id,lights:parent.plan.lights.map(function(l){var selected=l.id===key.id||l.id===fill.id,c=selected&&fixtureCapability(l),k=selected?p.kelvin:l.kelvin,i=l.id===key.id?p.keyPct:l.id===fill.id?p.fillPct:l.intensityPct;if(selected&&(!c.variableCct||k<c.minK||k>c.maxK||i<c.minPct||i>c.maxPct))throw Error('Fixture capability exceeded; inventory limits also apply');return {id:l.id,fixtureId:l.fixtureId,kelvin:k,intensityPct:i};})};v.parameterHash=sha256(canonicalJson(variantPayload(v)));v.variantId='variant-'+v.id+'-'+v.parameterHash;return v;});
    return freezeJson({version:1,baseRevisionId:parent.revisionId,basePlanHash:parent.planHash,presetVersion:R3_PRESET_VERSION,variants:variants});
  }
  function validateLightingVariant(parent,v){
    verifyRevision(parent);if(!v||v.baseRevisionId!==parent.revisionId||v.basePlanHash!==parent.planHash||v.baseSceneId!==parent.sceneId)throw Error('Stale variant baseline');
    var expected=createLightingVariants(parent,{approved:true,presetVersion:v.presetVersion,keyId:v.keyId,fillId:v.fillId}).variants.find(function(x){return x.id===v.id;});
    if(!expected||canonicalJson(v)!==canonicalJson(expected))throw Error('Variant parameters/integrity mismatch');return true;
  }
  function planForLightingVariant(parent,v){
    validateLightingVariant(parent,v);var plan=JSON.parse(canonicalJson(parent.plan));v.lights.forEach(function(x){var l=plan.lights.find(function(l){return l.id===x.id;});l.kelvin=x.kelvin;l.intensityPct=x.intensityPct;});invalidateChangedRigEvidence(plan);return freezeJson(plan);
  }
  function applyLightingVariant(parent,v,confirmation){
    validateLightingVariant(parent,v);if(!confirmation||confirmation.confirmed!==true||!meterText(confirmation.reason,500))throw Error('Explicit variant application confirmation required');
    var edits=v.lights.filter(function(x){var l=parent.plan.lights.find(function(l){return l.id===x.id;});return l.kelvin!==x.kelvin||l.intensityPct!==x.intensityPct;}).map(function(x){return {lightId:x.id,kelvin:x.kelvin,intensityPct:x.intensityPct};});
    if(!edits.length)throw Error('Selected variant makes no change');
    return createDopLightingVariantRevision(parent,{confirmed:true,reason:confirmation.reason,lightEdits:edits,cameraEdits:{}});
  }
  // END R3 OPTIONAL SPATIAL SCENE AND APPROVED PREVIEW CONTRACT

  function createDopLightingVariantRevision(parent,report){
    verifyRevision(parent);
    if(!report||typeof report!=='object'||Array.isArray(report)||
      report.confirmed!==true||
      Object.keys(report).some(function(k){
        return ['confirmed','reason','lightEdits','cameraEdits'].indexOf(k)<0;
      }))throw new Error('Explicit DoP creative-plan confirmation is required');
    var reason=meterText(report.reason,500);
    if(!reason)throw new Error('DoP must describe the requested creative change (2-500 characters)');
    var edits=report.lightEdits===undefined?[]:report.lightEdits;
    var camEdits=report.cameraEdits===undefined?{}:report.cameraEdits;
    if(!Array.isArray(edits)||edits.length>MAX_LIGHTS||
      !camEdits||typeof camEdits!=='object'||Array.isArray(camEdits))
      throw new Error('Invalid DoP manual edit structure');
    var lightRanges={x:[5,95],y:[5,95],heightM:[0.1,25],distanceM:[0.1,100],
      intensityPct:[0,100],kelvin:[1000,20000]};
    var cameraRanges={fps:[1,120],shutterAngle:[11.25,360],aperture:[0.7,32],
      iso:[50,25600],whiteBalanceK:[1700,20000],ndStops:[0,12]};
    if(Object.keys(camEdits).some(function(k){
      return !Object.prototype.hasOwnProperty.call(cameraRanges,k);
    }))throw new Error('Unsupported DoP camera parameter');
    var plan=JSON.parse(canonicalJson(parent.plan));
    var touched=[],cameraChanged=[],positionChanged=Object.create(null);
    var seen=Object.create(null);
    edits.forEach(function(item){
      if(!item||typeof item!=='object'||Array.isArray(item)||
        typeof item.lightId!=='string'||seen[item.lightId]||
        Object.keys(item).some(function(k){
          return k!=='lightId'&&!Object.prototype.hasOwnProperty.call(lightRanges,k);
        }))throw new Error('Invalid DoP light ID or edited field');
      seen[item.lightId]=true;
      var light=plan.lights.find(function(l){return l.id===item.lightId;});
      if(!light)throw new Error('DoP edit cannot create or replace a fixture');
      var fields=[];
      Object.keys(lightRanges).forEach(function(k){
        if(!Object.prototype.hasOwnProperty.call(item,k))return;
        var limits=lightRanges[k],number=dopNumber(item[k],limits[0],limits[1]);
        if(number===null)throw new Error('Invalid or out-of-range planned DoP '+k);
        // Fixture ranges explicitly present in the project's curated catalog
        // may reject an impossible creative CCT target. Other models remain
        // unverified rather than inventing a manufacturer range.
        if(k==='kelvin'&&light.available){
          if(light.declaredCctRange&&(number<light.declaredCctRange.min||number>light.declaredCctRange.max))throw new Error('Requested Kelvin is outside declared inventory limits');
          var knownCctRanges={
            'aputure-ls-60d':[5600,5600],
            'aputure-ls-60x':[2700,6500]
          };
          var cctRange=knownCctRanges[light.fixtureId];
          if(cctRange&&(number<cctRange[0]||number>cctRange[1]))
            throw new Error('Requested DoP Kelvin is outside the verified catalog fixture range');
        }
        if(light[k]===number)return;
        light[k]=number;
        fields.push(k);
        if(['x','y','heightM','distanceM'].indexOf(k)>=0)
          positionChanged[light.id]=true;
      });
      if(fields.length)touched.push({lightId:light.id,fields:fields});
    });
    Object.keys(cameraRanges).forEach(function(k){
      if(!Object.prototype.hasOwnProperty.call(camEdits,k))return;
      var limits=cameraRanges[k],v=dopNumber(camEdits[k],limits[0],limits[1]);
      if(v===null)throw new Error('Invalid or out-of-range planned camera '+k);
      if(plan.cameraSettings[k]===v)return;
      cameraChanged.push(k);
    });
    if(!touched.length&&!cameraChanged.length)
      throw new Error('DoP requested no actual changes; no duplicate revision created');
    if(touched.length){
      if(plan.spatialScene)plan.spatialScene.photometry=[];
      // A changed planned rig cannot inherit real incident/scene readings
      // of the previous configuration. Keep the old measurements in history.
      plan.incidentLuxReadings=[];
      delete plan.dataStatus.incidentLuxReadings;
      delete plan.sceneIncidentLuxReading;
      delete plan.dataStatus.sceneIncidentLuxReading;
      delete plan.cameraGrayCardWaveformReading;
      delete plan.dataStatus.cameraGrayCardWaveformReading;
      if(Object.keys(positionChanged).length){
        plan.distanceMeasurements=(plan.distanceMeasurements||[])
          .filter(function(m){return !positionChanged[m.lightId];});
        if(!plan.distanceMeasurements.length)delete plan.dataStatus.distanceMeasurements;
      }
      if(plan.photometricBasis&&Array.isArray(plan.photometricBasis.entries)){
        plan.photometricBasis.entries.forEach(function(entry){
          var light=plan.lights.find(function(l){return l.id===entry.lightId;});
          if(!light)return;
          entry.estimatedXMetres=plan.geometry.measured&&plan.geometry.widthM!==null?
            Number((plan.geometry.widthM*light.x/100).toFixed(2)):null;
          entry.estimatedYMetres=plan.geometry.measured&&plan.geometry.depthM!==null?
            Number((plan.geometry.depthM*light.y/100).toFixed(2)):null;
          if(entry.requiresAttestedOptic){
            refreshAttestedOpticReference(plan,entry.lightId);
          }else{
            var measured=(plan.distanceMeasurements||[]).find(function(d){
              return d.lightId===entry.lightId&&d.fixtureId===entry.fixtureId;
            });
            entry.measuredDistanceM=measured?measured.distanceM:null;
            entry.configurationMatchesReference=!!(light.available&&
              light.intensityPct===100&&light.kelvin===entry.cctK&&!light.modifier&&
              (light.beamAngleDeg===15||light.beamAngleDeg===45));
            var sample=measured&&entry.configurationMatchesReference?
              (entry.samples||[]).find(function(s){
                return s.distanceM===measured.distanceM&&
                  s.beamAngleDeg===light.beamAngleDeg;
              }):null;
            entry.publishedReferenceAtMeasuredDistance=sample?{
              distanceM:sample.distanceM,beamAngleDeg:sample.beamAngleDeg,
              lux:sample.lux,status:'MANUFACTURER_REFERENCE_NOT_ON_SET_MEASUREMENT'
            }:null;
            entry.onSetLux=null;
          }
        });
      }
    }else{
      // A camera-only plan change leaves scene illuminance and its actual
      // incident measurements untouched, but invalidates gray-card video
      // signal claims bound to the former camera settings.
      delete plan.cameraGrayCardWaveformReading;
      delete plan.dataStatus.cameraGrayCardWaveformReading;
    }
    if(cameraChanged.length){
      var old=plan.cameraSettings,base=old.referenceCamera||old,overrides={};
      Object.keys(cameraRanges).forEach(function(k){
        if(Object.prototype.hasOwnProperty.call(camEdits,k) &&
          cameraChanged.indexOf(k)>=0)overrides[k]=dopNumber(camEdits[k],
            cameraRanges[k][0],cameraRanges[k][1]);
        else if(old[k]!==base[k])overrides[k]=old[k];
      });
      plan.cameraSettings=cameraPlan(base,{cameraOverrides:overrides});
      plan.dataStatus.cameraSettings=plan.dataStatus.cameraSettings||{};
      cameraChanged.forEach(function(k){plan.dataStatus.cameraSettings[k]='dop-specified';});
    }
    // Books are active expert guidance only when actually attached to the
    // current plan; never fabricate book pages, lux, or equipment capability.
    var wanted=[];
    if(touched.length)wanted.push('PHY-001','PHY-002','PHY-005','SET-005','SET-007');
    if(cameraChanged.length)wanted.push('EXP-001','EXP-002','EXP-003');
    var cards=plan.knowledgeBasis&&Array.isArray(plan.knowledgeBasis.cards)?
      plan.knowledgeBasis.cards:[];
    var attachedIds=[];
    wanted.forEach(function(id){
      if(attachedIds.indexOf(id)<0&&cards.some(function(card){return card.id===id;}))
        attachedIds.push(id);
    });
    plan.dopRequest=reason;
    plan.dopLocalVariant={
      contract:'lightingai-dop-local-variant/1',
      source:'DOP_CONFIRMED_PLANNED_EDIT_NOT_PHYSICALLY_VERIFIED',
      reason:reason,userConfirmed:true,
      changedLights:touched,changedCameraFields:cameraChanged,
      bookCardIds:attachedIds,
      physicalFixtureCommandsPerformed:false,
      meterEvidenceVerified:false,cameraExposureVerified:false,
      videoRelightGenerated:false
    };
    plan.dataStatus.dopLocalVariant='user-specified-plan-only-not-measured';
    var warning='Lokalna DoP varijanta menja samo predloženi plan i 2D prikaz. '+
      'Postavka, sposobnosti lampi i stvarna ekspozicija nisu nezavisno provereni.';
    if(plan.limitations.indexOf(warning)<0)plan.limitations.push(warning);
    var revision={schemaVersion:1,sceneId:parent.sceneId,parentRevisionId:parent.revisionId,
      sequence:parent.sequence+1,nextLightId:parent.nextLightId,
      plan:plan,planHash:planHash(plan)};
    revision.revisionId='rev-'+sha256(canonicalJson(revisionPayload(revision)));
    revision.lightPlotRevisionId='plot-'+revision.revisionId.slice(4);
    verifyRevision(revision);
    return freezeJson(revision);
  }
  // Read-only comparison of two directly linked DoP creative plan revisions.
  // Neither reported readings nor actual camera/lighting output can be inferred.
  function compareDopPlannedRevisions(before,after) {
    verifyRevision(before);
    verifyRevision(after);
    var record=after.plan.dopLocalVariant;
    if(before.sceneId!==after.sceneId||after.parentRevisionId!==before.revisionId||
       after.sequence!==before.sequence+1||!record||
       after.plan.mode!==before.plan.mode||after.plan.source!==before.plan.source||
       before.plan.lights.length!==after.plan.lights.length)
      throw new Error('DoP comparison requires a direct creative child revision');
    var lightKeys=['x','y','heightM','distanceM','intensityPct','kelvin'];
    var cameraKeys=['fps','shutterAngle','aperture','iso','whiteBalanceK','ndStops'];
    var lightChanges=[],cameraChanges=[];
    record.changedLights.forEach(function(entry){
      var oldLight=before.plan.lights.find(function(l){return l.id===entry.lightId;});
      var newLight=after.plan.lights.find(function(l){return l.id===entry.lightId;});
      if(!oldLight||!newLight||oldLight.fixtureId!==newLight.fixtureId||
         oldLight.role!==newLight.role)
        throw new Error('DoP comparison fixture identity mismatch');
      entry.fields.forEach(function(k){
        if(lightKeys.indexOf(k)<0||oldLight[k]===newLight[k]||
           (oldLight[k]!==null&&!Number.isFinite(oldLight[k]))||
           !Number.isFinite(newLight[k]))
          throw new Error('DoP comparison has an unsubstantiated changed-light field');
        lightChanges.push({lightId:entry.lightId,fixtureName:newLight.fixtureName,
          field:k,before:oldLight[k],after:newLight[k]});
      });
    });
    before.plan.lights.forEach(function(oldLight){
      var newLight=after.plan.lights.find(function(l){return l.id===oldLight.id;});
      if(!newLight||oldLight.fixtureId!==newLight.fixtureId||
         oldLight.role!==newLight.role)
        throw new Error('DoP comparison cannot add, remove, or replace fixtures');
      lightKeys.forEach(function(k){
        if(oldLight[k]!==newLight[k]&&!lightChanges.some(function(c){
          return c.lightId===oldLight.id&&c.field===k;
        }))throw new Error('DoP comparison has an unreported planned-light change');
      });
    });
    record.changedCameraFields.forEach(function(k){
      if(cameraKeys.indexOf(k)<0||
         before.plan.cameraSettings[k]===after.plan.cameraSettings[k])
        throw new Error('DoP comparison has an unsubstantiated camera field');
      cameraChanges.push({field:k,before:before.plan.cameraSettings[k],
        after:after.plan.cameraSettings[k]});
    });
    cameraKeys.forEach(function(k){
      if(before.plan.cameraSettings[k]!==after.plan.cameraSettings[k]&&
         !cameraChanges.some(function(c){return c.field===k;}))
        throw new Error('DoP comparison has an unreported camera change');
    });
    if(!lightChanges.length&&!cameraChanges.length)
      throw new Error('DoP comparison has no genuine planned edits');
    return freezeJson({
      contract:'lightingai-dop-planned-comparison/1',
      status:'CREATIVE_PLAN_VALUES_ONLY_NOT_PHYSICALLY_VERIFIED',
      sceneId:after.sceneId,beforeRevisionId:before.revisionId,
      afterRevisionId:after.revisionId,reason:record.reason,
      lightChanges:lightChanges,cameraChanges:cameraChanges,
      physicalFixtureCommandsPerformed:false,meterEvidenceVerified:false,
      cameraExposureVerified:false,videoRelightGenerated:false
    });
  }
  // An edit is an actual before/after parameter change. Measurement and
  // mounted-optic revisions may inherit the last DoP label without a new edit.
  function listDopPlannedEditEvents(history) {
    var historyRevisions=restoreRevisions(history);
    var lightKeys=['x','y','heightM','distanceM','intensityPct','kelvin'];
    var cameraKeys=['fps','shutterAngle','aperture','iso','whiteBalanceK','ndStops'];
    var events=[];
    for(var i=1;i<historyRevisions.length;i++){
      var before=historyRevisions[i-1],after=historyRevisions[i];
      if(!after.plan.dopLocalVariant)continue;
      var changed=before.plan.lights.length!==after.plan.lights.length;
      if(!changed){
        changed=before.plan.lights.some(function(oldLight){
          var newLight=after.plan.lights.find(function(l){return l.id===oldLight.id;});
          return !newLight||lightKeys.some(function(k){return oldLight[k]!==newLight[k];});
        });
      }
      if(!changed){
        changed=cameraKeys.some(function(k){
          return before.plan.cameraSettings[k]!==after.plan.cameraSettings[k];
        });
      }
      if(!changed)continue;
      // A changed planned value with a purported DoP record MUST match its
      // verified ledger. Do not silently turn it into an unverified edit event.
      var verified=compareDopPlannedRevisions(before,after);
      events.push(Object.assign({
        beforeSequence:before.sequence,afterSequence:after.sequence
      },verified));
    }
    return freezeJson({
      contract:'lightingai-dop-edit-event-history/1',
      currentRevisionId:historyRevisions[historyRevisions.length-1].revisionId,
      historyRevisionCount:historyRevisions.length,eventCount:events.length,
      events:events,physicalFixtureCommandsPerformed:false,
      meterEvidenceVerified:false,cameraExposureVerified:false,
      videoRelightGenerated:false
    });
  }
  // Offline cue sheet for at most six locally seeked reference frames.
  // Time values are APPROXIMATE browser samples, never original frame PTS,
  // image hashes, decoded frames, verified actor tracking or rendered video.
  function createDopSampledVideoCueSheet(revision,samples) {
    verifyRevision(revision);
    if(!Array.isArray(samples)||samples.length<1||samples.length>6)
      throw new Error('Cue sheet requires one to six ordered sample timestamps');
    var times=samples.map(function(item,i){
      if(!item||typeof item!=='object'||Array.isArray(item)||
         Object.keys(item).length!==1||
         !Object.prototype.hasOwnProperty.call(item,'timeSec')||
         typeof item.timeSec!=='number'||!Number.isFinite(item.timeSec)||
         item.timeSec<0||item.timeSec>120||
         Math.round(item.timeSec*100)/100!==item.timeSec||
         (i>0&&item.timeSec<=samples[i-1].timeSec))
        throw new Error('Invalid or nonmonotonic approximate frame timestamp');
      return item.timeSec;
    });
    var plan=revision.plan;
    var actor=plan.actors.length===1?plan.actors[0]:null;
    var path=actor&&Array.isArray(actor.path)?actor.path:[];
    var lightRoles=['key','fill','backlight','ambient'];
    var cues=times.map(function(time,index){
      var matches=[];
      path.forEach(function(point,stage){
        if(typeof point.timeSec==='number'&&Number.isFinite(point.timeSec)&&
           Math.abs(point.timeSec-time)<=0.051)
          matches.push({stage:stage,point:point});
      });
      if(matches.length!==1){
        return {sampleNumber:index+1,approximateTimeSec:time,stageIndex:null,
          estimatedActorPosition:null,plannedLights:[],
          coverageStatus:'UNKNOWN_STAGE_NO_UNAMBIGUOUS_TIMESTAMP_MATCH'};
      }
      var match=matches[0];
      var assigned=plan.lights.filter(function(l){
        return lightRoles.indexOf(l.role)>=0&&l.coverageStages.indexOf(match.stage)>=0;
      }).map(function(l){
        return {lightId:l.id,fixtureName:l.fixtureName,role:l.role,
          availableInInventory:l.available===true,x:l.x,y:l.y,
          heightM:l.heightM,distanceM:l.distanceM,
          intensityPct:l.intensityPct,kelvin:l.kelvin};
      });
      return {sampleNumber:index+1,approximateTimeSec:time,stageIndex:match.stage,
        estimatedActorPosition:{x:match.point.x,y:match.point.y},
        plannedLights:assigned,
        coverageStatus:assigned.some(function(l){return l.role==='key'||l.role==='ambient';})?
          'PLANNED_KEY_OR_AMBIENT_ASSIGNED_NOT_PHYSICALLY_VERIFIED':
          assigned.length?'PLANNED_KEY_OR_AMBIENT_GAP_NOT_ACTUAL_DARKNESS':
            'NO_LIGHT_ASSIGNED_IN_PLAN_NOT_ACTUAL_DARKNESS'};
    });
    return freezeJson({
      contract:'lightingai-sampled-shot-lighting-cues/1',
      sceneId:revision.sceneId,revisionId:revision.revisionId,
      lightPlotRevisionId:revision.lightPlotRevisionId,planHash:revision.planHash,
      look:plan.look,captureLighting:plan.captureLighting,
      cameraProposal:{fps:plan.cameraSettings.fps,
        shutterAngle:plan.cameraSettings.shutterAngle,
        aperture:plan.cameraSettings.aperture,iso:plan.cameraSettings.iso,
        whiteBalanceK:plan.cameraSettings.whiteBalanceK,
        ndStops:plan.cameraSettings.ndStops},
      sampleCount:cues.length,cues:cues,
      timingProvenance:'APPROXIMATE_WEBVIEW_SEEK_NOT_ORIGINAL_VIDEO_PTS',
      sourceVideoIdentityVerified:false,originalFramePtsVerified:false,
      actorTrackingVerified:false,physicalLightStateVerified:false,
      cameraExposureVerified:false,videoRelightGenerated:false
    });
  }
  // A bounded, 32x32 browser-decoded video-frame sample. These are gamma/
  // transfer-UNKNOWN 8-bit RGB code values, never lux or scene-linear light.
  function summarizeWebViewFrameCodeValues(imageData) {
    if(!imageData||imageData.width!==32||imageData.height!==32||
       !imageData.data||imageData.data.length!==4096)
      throw new Error('Code-value sample requires an opaque 32x32 RGBA frame');
    var data=imageData.data,histogram=new Array(256).fill(0),sum=0,black=0,white=0;
    for(var i=0;i<4096;i+=4){
      var r=data[i],g=data[i+1],b=data[i+2],alpha=data[i+3];
      if(!Number.isInteger(r)||r<0||r>255||
         !Number.isInteger(g)||g<0||g>255||
         !Number.isInteger(b)||b<0||b>255||alpha!==255)
        throw new Error('Invalid opaque frame code values');
      var y=Math.round(0.2126*r+0.7152*g+0.0722*b);
      histogram[y]++;sum+=y;
      if(y<=16)black++;
      if(y>=235)white++;
    }
    function percentile(q){
      var target=Math.ceil(1024*q),seen=0;
      for(var value=0;value<256;value++){
        seen+=histogram[value];if(seen>=target)return value;
      }
      return 255;
    }
    return freezeJson({
      contract:'lightingai-webview-rgb-code-statistics/1',
      sampledPixels:1024,
      meanLumaCode:Number((sum/1024).toFixed(2)),
      p10LumaCode:percentile(0.10),p90LumaCode:percentile(0.90),
      nearBlackFraction:Number((black/1024).toFixed(4)),
      nearWhiteFraction:Number((white/1024).toFixed(4)),
      colorimetryVerified:false,physicalExposureVerified:false
    });
  }
  function createOfflineCodeValueAudit(revision,frameSamples) {
    verifyRevision(revision);
    if(!Array.isArray(frameSamples)||frameSamples.length<1||frameSamples.length>6)
      throw new Error('Sampled code-value audit requires one to six video frames');
    // Reuse the strict sequence checks of the existing verified DoP cue sheet.
    var cue=createDopSampledVideoCueSheet(revision,frameSamples.map(function(s){
      if(!s||typeof s!=='object'||Array.isArray(s))
        throw new Error('Invalid video frame code-value sample');
      return {timeSec:s.timeSec};
    }));
    var allowed=['contract','sampledPixels','meanLumaCode','p10LumaCode',
      'p90LumaCode','nearBlackFraction','nearWhiteFraction',
      'colorimetryVerified','physicalExposureVerified'];
    function validStats(s){
      return s&&typeof s==='object'&&!Array.isArray(s)&&
        Object.keys(s).length===allowed.length&&
        Object.keys(s).every(function(k){return allowed.indexOf(k)>=0;})&&
        s.contract==='lightingai-webview-rgb-code-statistics/1'&&
        s.sampledPixels===1024&&
        typeof s.meanLumaCode==='number'&&Number.isFinite(s.meanLumaCode)&&
        s.meanLumaCode>=0&&s.meanLumaCode<=255&&
        Number(s.meanLumaCode.toFixed(2))===s.meanLumaCode&&
        Number.isInteger(s.p10LumaCode)&&s.p10LumaCode>=0&&s.p10LumaCode<=255&&
        Number.isInteger(s.p90LumaCode)&&s.p90LumaCode>=s.p10LumaCode&&s.p90LumaCode<=255&&
        ['nearBlackFraction','nearWhiteFraction'].every(function(k){
          return typeof s[k]==='number'&&Number.isFinite(s[k])&&
            s[k]>=0&&s[k]<=1&&Number(s[k].toFixed(4))===s[k];
        })&&s.colorimetryVerified===false&&s.physicalExposureVerified===false;
    }
    var previous=null,known=0;
    var samples=frameSamples.map(function(item,i){
      if(Object.keys(item).some(function(k){return k!=='timeSec'&&k!=='codeValues';}))
        throw new Error('Video audit cannot include private JPEG or pixel buffers');
      if(item.codeValues!==null&&!validStats(item.codeValues))
        throw new Error('Invalid sampled frame code-value statistics');
      var metric=item.codeValues;
      var delta=metric&&previous?Number(
        (metric.meanLumaCode-previous.meanLumaCode).toFixed(2)):null;
      previous=metric;
      if(metric)known++;
      return {sampleNumber:i+1,approximateTimeSec:cue.cues[i].approximateTimeSec,
        codeValues:metric,deltaMeanLumaCodeFromPreviousSample:delta,
        isConsecutiveSourceFrame:false};
    });
    return freezeJson({
      contract:'lightingai-offline-sampled-code-value-audit/1',
      status:known===samples.length?
        'WEBVIEW_DECODED_CODE_VALUES_ALL_SAMPLES_UNATTESTED':
        'SOME_WEBVIEW_CODE_VALUES_MISSING',
      binding:videoRevisionBinding(revision),
      sampleCount:samples.length,measuredSampleCount:known,samples:samples,
      timingProvenance:'APPROXIMATE_WEBVIEW_SEEK_NOT_ORIGINAL_VIDEO_PTS',
      measurementBasis:'32X32_BROWSER_DECODED_RGB_CODE_VALUES_UNKNOWN_TRANSFER',
      originalVideoBytesVerified:false,originalFramePtsVerified:false,
      sourceColorimetryVerified:false,perFrameTemporalContinuityVerified:false,
      flickerVerified:false,sceneLuxMeasured:false,cameraExposureVerified:false,
      physicalFixtureCommandsPerformed:false,videoRelightGenerated:false
    });
  }
  function refreshAttestedOpticReference(plan, lightId) {
    var entry=plan.photometricBasis&&Array.isArray(plan.photometricBasis.entries)?
      plan.photometricBasis.entries.find(function(e){return e.lightId===lightId;}):null;
    if(!entry||!entry.requiresAttestedOptic)return;
    var light=plan.lights.find(function(l){return l.id===lightId;});
    var optic=(plan.opticConfirmations||[]).find(function(a){
      return a.lightId===lightId&&a.fixtureId===entry.fixtureId;
    });
    var measurement=(plan.distanceMeasurements||[]).find(function(a){
      return a.lightId===lightId&&a.fixtureId===entry.fixtureId;
    });
    entry.attestedOpticId=optic?optic.opticId:null;
    entry.measuredDistanceM=measurement?measurement.distanceM:null;
    var candidates=(entry.samples||[]).filter(function(s){return optic&&s.opticId===optic.opticId;});
    entry.configurationMatchesReference=!!(light&&optic&&candidates.length&&light.available&&
      light.kelvin===entry.cctK&&light.intensityPct===100&&!light.modifier&&
      light.beamAngleDeg===candidates[0].beamAngleDeg);
    var matching=entry.configurationMatchesReference&&measurement&&candidates.find(function(s){
      return s.distanceM===measurement.distanceM&&s.beamAngleDeg===light.beamAngleDeg;
    });
    entry.publishedReferenceAtMeasuredDistance=matching?{
      opticId:optic.opticId,distanceM:matching.distanceM,
      beamAngleDeg:matching.beamAngleDeg,lux:matching.lux,
      status:'MANUFACTURER_REFERENCE_NOT_ON_SET_MEASUREMENT'
    }:null;
    entry.onSetLux=null;
  }
  function createMountedOpticRevision(parent, report) {
    verifyRevision(parent);
    if(!report||typeof report!=='object'||Array.isArray(report)||report.confirmed!==true||
      typeof report.lightId!=='string'||typeof report.opticId!=='string')
      throw new Error('Explicit physical mounted-optic confirmation is required');
    var plan=JSON.parse(canonicalJson(parent.plan));
    var light=plan.lights.find(function(l){return l.id===report.lightId;});
    var basis=plan.photometricBasis&&Array.isArray(plan.photometricBasis.entries)?
      plan.photometricBasis.entries.find(function(e){return e.lightId===report.lightId;}):null;
    if(plan.mode!=='own'||!light||!light.available||!basis||!basis.requiresAttestedOptic||
      basis.fixtureId!==light.fixtureId)
      throw new Error('Verified owned fixture and manufacturer optic profile are required');
    var opticId=report.opticId;
    if(!/^[A-Z0-9_]{2,60}$/.test(opticId)||
      !basis.samples.some(function(sample){return sample.opticId===opticId;}))
      throw new Error('Unsupported mounted optic for this fixture');
    var item={lightId:light.id,fixtureId:light.fixtureId,opticId:opticId,
      source:'USER_REPORTED_MOUNTED_OPTIC_NOT_INDEPENDENTLY_VERIFIED',userAttested:true};
    plan.opticConfirmations=(plan.opticConfirmations||[])
      .filter(function(a){return a.lightId!==light.id;}).concat([item])
      .sort(function(a,b){return Number(a.lightId.slice(1))-Number(b.lightId.slice(1));});
    plan.dataStatus.mountedOptics='user-reported-not-independently-verified';
    // A changed or reconfirmed optic is a new physical setup: retain older lux only in its parent revision.
    if(Array.isArray(plan.incidentLuxReadings)){
      plan.incidentLuxReadings=plan.incidentLuxReadings.filter(function(x){return x.lightId!==light.id;});
      if(!plan.incidentLuxReadings.length){
        delete plan.incidentLuxReadings;
        delete plan.dataStatus.incidentLuxReadings;
      }
    }
    // Re-attested optics invalidate whole-scene lux and linked camera waveform.
    delete plan.sceneIncidentLuxReading;
    delete plan.dataStatus.sceneIncidentLuxReading;
    delete plan.cameraGrayCardWaveformReading;
    delete plan.dataStatus.cameraGrayCardWaveformReading;
    refreshAttestedOpticReference(plan,light.id);
    var revision={schemaVersion:1,sceneId:parent.sceneId,parentRevisionId:parent.revisionId,
      sequence:parent.sequence+1,nextLightId:parent.nextLightId,plan:plan,planHash:planHash(plan)};
    revision.revisionId='rev-'+sha256(canonicalJson(revisionPayload(revision)));
    revision.lightPlotRevisionId='plot-'+revision.revisionId.slice(4);
    verifyRevision(revision);
    return freezeJson(revision);
  }
  // Human-attested physical distance is stored in a new immutable revision, not inferred
  // from footage, AI or the plan's estimated light.distanceM.
  function createDistanceMeasurementRevision(parent, reading) {
    verifyRevision(parent);
    if(!reading||typeof reading!=='object'||Array.isArray(reading)||
      reading.confirmed!==true||typeof reading.lightId!=='string')
      throw new Error('Explicit on-set distance confirmation is required');
    var distance=measuredFixtureDistance(reading.distanceM);
    if(distance===null)throw new Error('Invalid measured fixture distance (0.1-100m)');
    var plan=JSON.parse(canonicalJson(parent.plan));
    var light=plan.lights.find(function(l){return l.id===reading.lightId;});
    if(plan.mode!=='own'||!light||light.available!==true||!light.fixtureId)
      throw new Error('Only available owned lights can have user-reported on-set distances');
    var list=Array.isArray(plan.distanceMeasurements)?plan.distanceMeasurements:[];
    var evidence={lightId:light.id,fixtureId:light.fixtureId,distanceM:distance,
      source:'USER_REPORTED_ON_SET_NOT_INDEPENDENTLY_VERIFIED',
      target:'SUBJECT_AT_MEASUREMENT_POINT',userAttested:true};
    plan.distanceMeasurements=list.filter(function(x){return x.lightId!==light.id;}).concat([evidence])
      .sort(function(a,b){return Number(a.lightId.slice(1))-Number(b.lightId.slice(1));});
    plan.dataStatus.distanceMeasurements='user-reported-not-independently-verified';
    // A changed/reconfirmed distance invalidates the meter reading at the former physical setup.
    if(Array.isArray(plan.incidentLuxReadings)){
      plan.incidentLuxReadings=plan.incidentLuxReadings.filter(function(x){return x.lightId!==light.id;});
      if(!plan.incidentLuxReadings.length){
        delete plan.incidentLuxReadings;
        delete plan.dataStatus.incidentLuxReadings;
      }
    }
    // Re-attested distance invalidates whole-scene lux and linked waveform.
    delete plan.sceneIncidentLuxReading;
    delete plan.dataStatus.sceneIncidentLuxReading;
    delete plan.cameraGrayCardWaveformReading;
    delete plan.dataStatus.cameraGrayCardWaveformReading;
    if(plan.photometricBasis && Array.isArray(plan.photometricBasis.entries)){
      plan.photometricBasis.entries.forEach(function(e){
        if(e.lightId!==light.id||e.fixtureId!==light.fixtureId)return;
        e.measuredDistanceM=distance;
        if(e.requiresAttestedOptic){
          refreshAttestedOpticReference(plan,light.id);
          return;
        }
        // Exact published sample at same reported distance and nominal settings only.
        // Lens alignment, target reflectance, modifiers, ambient and on-set lux remain unknown.
        var match=e.configurationMatchesReference===true &&
          (Array.isArray(e.samples)?e.samples:[]).find(function(s){
            return s.distanceM===distance && s.beamAngleDeg===light.beamAngleDeg;
          });
        e.publishedReferenceAtMeasuredDistance=match?{
          distanceM:distance,beamAngleDeg:match.beamAngleDeg,lux:match.lux,
          status:'MANUFACTURER_REFERENCE_NOT_ON_SET_MEASUREMENT'
        }:null;
        e.onSetLux=null;
      });
    }
    var revision={schemaVersion:1,sceneId:parent.sceneId,parentRevisionId:parent.revisionId,
      sequence:parent.sequence+1,nextLightId:parent.nextLightId,
      plan:plan,planHash:planHash(plan)};
    revision.revisionId='rev-'+sha256(canonicalJson(revisionPayload(revision)));
    revision.lightPlotRevisionId='plot-'+revision.revisionId.slice(4);
    verifyRevision(revision);
    return freezeJson(revision);
  }
  // Store only user-attested actual meter input, never infer it from AI, camera or product tables.
  // The fixture must be isolated and its physical distance already recorded for this same revision.
  function createIncidentLuxRevision(parent, report) {
    verifyRevision(parent);
    if(!report||typeof report!=='object'||Array.isArray(report)||
      report.confirmed!==true||report.fixtureIsolated!==true||
      typeof report.lightId!=='string')
      throw new Error('Explicit incident meter and isolated-light confirmation is required');
    var lux=incidentLux(report.lux);
    if(lux===null)throw new Error('Invalid measured incident lux (0-1000000 lx, up to 3 decimals)');
    var meterModel=meterText(report.meterModel,120);
    var measurementPoint=meterText(report.measurementPoint,100);
    var receptorOrientation=meterOrientation(report.receptorOrientation);
    var measuredAtLocal=meterLocalTime(report.measuredAtLocal);
    if(!meterModel||!measurementPoint||!receptorOrientation||measuredAtLocal===null)
      throw new Error('Incident meter model, measurement point, receptor orientation and valid time are required');
    // Empty optional V3 fields preserve the older V2 workflow. Supplying either
    // without the other is an error, never a silent downgrade to local-only time.
    var requestV3=!!(report.meterIdentifier||report.measuredUtcOffset);
    var meterIdentifier=requestV3?meterText(report.meterIdentifier,80):null;
    var utcOffsetMinutes=requestV3?measuredUtcOffset(report.measuredUtcOffset):null;
    if(requestV3&&(!meterIdentifier||utcOffsetMinutes===null||!measuredAtLocal))
      throw new Error('V3 incident meter requires device ID, local time and explicit UTC offset');
    var plan=JSON.parse(canonicalJson(parent.plan));
    var light=plan.lights.find(function(l){return l.id===report.lightId;});
    var distance=(plan.distanceMeasurements||[]).find(function(m){return m.lightId===report.lightId;});
    if(plan.mode!=='own'||!light||!light.available||!light.fixtureId||
      !distance||distance.fixtureId!==light.fixtureId)
      throw new Error('A verified owned light and its user-measured distance are required for incident lux');
    var evidence={
      lightId:light.id,fixtureId:light.fixtureId,lux:lux,unit:'lx',
      distanceMAtMeasurement:distance.distanceM,
      meterType:'INCIDENT_LUX_METER',target:'SUBJECT_AT_MEASUREMENT_POINT',
      measurementScope:'FIXTURE_ISOLATED_OTHER_SOURCES_CONTROLLED',
      source:'USER_REPORTED_INCIDENT_LUX_NOT_INDEPENDENTLY_VERIFIED',
      protocolVersion:requestV3?3:2,meterModel:meterModel,measurementPoint:measurementPoint,
      receptorOrientation:receptorOrientation,measuredAtLocal:measuredAtLocal,
      calibrationStatus:'NOT_INDEPENDENTLY_VERIFIED',
      userAttested:true,fixtureIsolated:true
    };
    if(requestV3){
      evidence.meterIdentifier=meterIdentifier;
      evidence.utcOffsetMinutes=utcOffsetMinutes;
    }
    plan.incidentLuxReadings=(plan.incidentLuxReadings||[])
      .filter(function(x){return x.lightId!==light.id;}).concat([evidence])
      .sort(function(a,b){return Number(a.lightId.slice(1))-Number(b.lightId.slice(1));});
    plan.dataStatus.incidentLuxReadings='user-reported-not-independently-verified';
    // The manufacturer-reference onSetLux slot remains null: never relabel reported lux as published output.
    var revision={schemaVersion:1,sceneId:parent.sceneId,parentRevisionId:parent.revisionId,
      sequence:parent.sequence+1,nextLightId:parent.nextLightId,plan:plan,planHash:planHash(plan)};
    revision.revisionId='rev-'+sha256(canonicalJson(revisionPayload(revision)));
    revision.lightPlotRevisionId='plot-'+revision.revisionId.slice(4);
    verifyRevision(revision);
    return freezeJson(revision);
  }
  // Actual user-entered meter lux at the subject with intended owned sources
  // switched on, including ambient. No image/published/AI inference.
  function createSceneIncidentLuxRevision(parent,report) {
    verifyRevision(parent);
    if(!report||typeof report!=='object'||Array.isArray(report)||
      report.confirmed!==true||report.allSourcesActiveConfirmed!==true)
      throw new Error('Explicit full-scene meter and lighting-state confirmation is required');
    var plan=JSON.parse(canonicalJson(parent.plan));
    var active=plan.lights.filter(function(l){return l.available;});
    if(plan.mode!=='own'||!active.length)
      throw new Error('Combined scene incident measurement requires available owned lights');
    var lux=incidentLux(report.lux);
    var model=meterText(report.meterModel,120);
    var identifier=meterText(report.meterIdentifier,80);
    var point=meterText(report.measurementPoint,100);
    var when=meterLocalTime(report.measuredAtLocal);
    var offset=measuredUtcOffset(report.measuredUtcOffset);
    if(lux===null||!model||!identifier||!point||!when||offset===null)
      throw new Error('Invalid combined-scene lux or required meter identity, time and UTC offset');
    plan.sceneIncidentLuxReading={
      source:'USER_REPORTED_COMBINED_SCENE_INCIDENT_LUX_NOT_INDEPENDENTLY_VERIFIED',
      protocolVersion:1,lux:lux,unit:'lx',
      meterType:'INCIDENT_LUX_METER',meterModel:model,meterIdentifier:identifier,
      measurementPoint:point,receptorOrientation:'RECEPTOR_TOWARD_CAMERA',
      measuredAtLocal:when,utcOffsetMinutes:offset,
      measurementScope:'ALL_PLANNED_AVAILABLE_SOURCES_ACTIVE_AMBIENT_INCLUDED',
      target:'SUBJECT_AT_MEASUREMENT_POINT',
      fixtureCount:active.length,setupFingerprint:sceneMeterSetupFingerprint(plan),
      calibrationStatus:'NOT_INDEPENDENTLY_VERIFIED',
      userAttested:true,allSourcesActiveConfirmed:true
    };
    plan.dataStatus.sceneIncidentLuxReading='user-reported-not-independently-verified';
    // A repeated whole-scene reading is a fresh observation. Never carry over
    // camera waveform readings from a previous moment or metering setup.
    delete plan.cameraGrayCardWaveformReading;
    delete plan.dataStatus.cameraGrayCardWaveformReading;
    var revision={schemaVersion:1,sceneId:parent.sceneId,parentRevisionId:parent.revisionId,
      sequence:parent.sequence+1,nextLightId:parent.nextLightId,
      plan:plan,planHash:planHash(plan)};
    revision.revisionId='rev-'+sha256(canonicalJson(revisionPayload(revision)));
    revision.lightPlotRevisionId='plot-'+revision.revisionId.slice(4);
    verifyRevision(revision);
    return freezeJson(revision);
  }
  // Camera/monitor waveform evidence of a user-positioned gray card. No
  // camera access, AI vision inference, calibration or automatic exposure change.
  function createCameraGrayCardWaveformRevision(parent,report) {
    verifyRevision(parent);
    if(!report||typeof report!=='object'||Array.isArray(report)||
      report.confirmed!==true||report.grayCardPlacedConfirmed!==true||
      report.cameraSettingsMatchedConfirmed!==true||
      report.allSourcesActiveConfirmed!==true)
      throw new Error('Explicit camera, gray card and lighting-state confirmation is required');
    var plan=JSON.parse(canonicalJson(parent.plan));
    var scene=plan.sceneIncidentLuxReading;
    if(plan.mode!=='own'||!scene)
      throw new Error('A user-reported whole-scene meter reading is required before camera waveform evidence');
    var level=waveformIre(report.waveformIre);
    var cameraModel=meterText(report.cameraModel,120);
    var recordingProfile=meterText(report.recordingProfile,120);
    var grayCardIdentifier=meterText(report.grayCardIdentifier,100);
    var waveformSource=report.waveformSource;
    var signalPath=report.signalPath;
    var when=meterLocalTime(report.measuredAtLocal);
    var offset=measuredUtcOffset(report.measuredUtcOffset);
    if(level===null||!cameraModel||!recordingProfile||!grayCardIdentifier||
      ['CAMERA_INTERNAL','EXTERNAL_MONITOR'].indexOf(waveformSource)<0||
      ['RECORDING_SIGNAL','DISPLAY_LUT_SIGNAL','UNKNOWN'].indexOf(signalPath)<0||
      !when||offset===null||
      report.measurementPoint!==scene.measurementPoint)
      throw new Error('Invalid gray-card waveform, camera or matching measurement-point context');
    var span=Math.abs(meterUtcMinute(when,offset)-
      meterUtcMinute(scene.measuredAtLocal,scene.utcOffsetMinutes));
    if(!Number.isFinite(span)||span>15)
      throw new Error('Camera waveform and whole-scene meter are more than 15 minutes apart');
    // A reference is NEVER picked by AI or from a generic 18-percent-card IRE.
    // It must be manually provided with a meaningful profile-specific basis.
    var userReference=report.userReferenceIre;
    var hasReference=userReference!==null&&userReference!==undefined&&userReference!=='';
    var referenceLevel=hasReference?waveformIre(userReference):null;
    var referenceBasis=hasReference?meterText(report.referenceBasis,180):null;
    if(hasReference&&(referenceLevel===null||!referenceBasis||signalPath==='UNKNOWN')||
      !hasReference&&report.referenceBasis!==undefined&&report.referenceBasis!==null&&
        String(report.referenceBasis).trim()!=='')
      throw new Error('A waveform reference requires a manual IRE value, named basis and known signal path');
    var v2=report.protocolVersion===2;
    var v2Keys=['signalCodeRange','observedTransferLabel',
      'monitoringTransformId','referenceContextConfirmed'];
    if(report.protocolVersion!==undefined&&report.protocolVersion!==2||
      !v2&&v2Keys.some(function(k){return report[k]!==undefined;}))
      throw new Error('V2 signal metadata must have an explicit V2 protocol');
    var codeRange=null,observedTransfer=null,monitoringTransformId=null;
    if(v2){
      codeRange=report.signalCodeRange;
      observedTransfer=meterText(report.observedTransferLabel,120);
      var incomingTransform=report.monitoringTransformId;
      if(['FULL_DATA','VIDEO_LEGAL','UNKNOWN'].indexOf(codeRange)<0||
        !observedTransfer||
        (signalPath!=='DISPLAY_LUT_SIGNAL'&&
          incomingTransform!==null&&incomingTransform!==undefined&&incomingTransform!==''))
        throw new Error('Invalid V2 waveform signal range, transfer label or transform');
      if(signalPath==='DISPLAY_LUT_SIGNAL'){
        monitoringTransformId=incomingTransform==null||incomingTransform===''?
          null:meterText(incomingTransform,120);
        if(incomingTransform&&!monitoringTransformId)
          throw new Error('Invalid V2 monitoring LUT identity');
      }
      if(hasReference){
        if(report.referenceContextConfirmed!==true||
          codeRange==='UNKNOWN'||signalPath==='UNKNOWN'||
          signalPath==='DISPLAY_LUT_SIGNAL'&&!monitoringTransformId)
          throw new Error('V2 reference requires a known signal chain and explicit matching-context attestation');
      }else if(report.referenceContextConfirmed===true)
        throw new Error('V2 cannot attest a reference that is absent');
    }
    plan.cameraGrayCardWaveformReading={
      protocolVersion:v2?2:1,
      source:'USER_REPORTED_GRAY_CARD_WAVEFORM_NOT_INDEPENDENTLY_VERIFIED',
      subject:'USER_DECLARED_NEUTRAL_GRAY_CARD_AT_SCENE_MEASUREMENT_POINT',
      unit:'IRE',waveformIre:level,
      cameraModel:cameraModel,recordingProfile:recordingProfile,
      grayCardIdentifier:grayCardIdentifier,
      waveformSource:waveformSource,signalPath:signalPath,
      measurementPoint:scene.measurementPoint,measuredAtLocal:when,
      utcOffsetMinutes:offset,userReferenceIre:referenceLevel,
      referenceBasis:referenceBasis,
      sceneReadingHash:sha256(canonicalJson(scene)),
      cameraSettingsHash:sha256(canonicalJson(plan.cameraSettings)),
      calibrationStatus:'NOT_INDEPENDENTLY_VERIFIED',
      userAttested:true,grayCardPlacedConfirmed:true,
      cameraSettingsMatchedConfirmed:true,allSourcesActiveConfirmed:true
    };
    if(v2){
      var wave=plan.cameraGrayCardWaveformReading;
      wave.signalCodeRange=codeRange;
      wave.observedTransferLabel=observedTransfer;
      wave.monitoringTransformId=monitoringTransformId;
      wave.signalContextHash=cameraWaveformSignalContextHash(wave);
      wave.referenceContextConfirmed=!!hasReference;
      wave.referenceContextHash=hasReference?wave.signalContextHash:null;
    }
    plan.dataStatus.cameraGrayCardWaveformReading='user-reported-not-independently-verified';
    var revision={schemaVersion:1,sceneId:parent.sceneId,parentRevisionId:parent.revisionId,
      sequence:parent.sequence+1,nextLightId:parent.nextLightId,plan:plan,planHash:planHash(plan)};
    revision.revisionId='rev-'+sha256(canonicalJson(revisionPayload(revision)));
    revision.lightPlotRevisionId='plot-'+revision.revisionId.slice(4);
    verifyRevision(revision);
    return freezeJson(revision);
  }
  // The result is a ratio of separately measured, isolated fixture contributions,
  // NOT a scene-contrast ratio, total illuminance, T-stop, or calibrated camera exposure.
  // Comparing "toward fixture" dome orientations is unsafe: each fixture points elsewhere.
  // User-reported metadata matching is necessary, never proof of actual comparability.
  function compareKeyFillMeasurements(revision, keyLightId, fillLightId) {
    verifyRevision(revision);
    var plan=revision.plan,lights=plan.lights,records=plan.incidentLuxReadings||[];
    var keyLight=lights.find(function(l){return l.id===keyLightId;});
    var fillLight=lights.find(function(l){return l.id===fillLightId;});
    var bookCards=plan.knowledgeBasis&&Array.isArray(plan.knowledgeBasis.cards)?
      plan.knowledgeBasis.cards:[];
    var bookCardIds=bookCards.filter(function(c){
      return c&&['SET-005','SET-002','EXP-001'].indexOf(c.id)>=0;
    }).map(function(c){return c.id;}).filter(function(id,i,a){return a.indexOf(id)===i;});
    // Guidance is taken only from the cards actually attached to this revision;
    // a card id alone is never an exposure calibration or a universal ratio.
    var bookGuidance=bookCardIds.map(function(id){
      var card=bookCards.find(function(c){return c&&c.id===id;});
      return {id:id,title:card.title,principle:card.principle,
        application:card.application,validation:card.validation,limitations:card.limitations};
    });
    var shared={kind:'ISOLATED_INCIDENT_LUX_CONTRIBUTION_RATIO',
      provenance:'USER_REPORTED_NOT_INDEPENDENTLY_VERIFIED',
      keyLightId:keyLightId,fillLightId:fillLightId,bookCardIds:bookCardIds,
      bookGuidance:bookGuidance,
      sceneContrastVerified:false,cameraExposureVerified:false,
      manufacturerPhotometricsUsed:false};
    function blocked(why){return freezeJson(Object.assign({},shared,{
      status:'NOT_COMPARABLE',reason:why,ratio:null,relativeStops:null,
      keyLux:null,fillLux:null,minutesApart:null
    }));}
    if(plan.mode!=='own'||!keyLight||!fillLight||keyLight.id===fillLight.id||
      !keyLight.available||!fillLight.available||keyLight.role!=='key'||fillLight.role!=='fill')
      return blocked('INVALID_KEY_FILL_PAIR');
    var key=records.find(function(r){return r.lightId===keyLight.id;});
    var fill=records.find(function(r){return r.lightId===fillLight.id;});
    if(!key||!fill)return blocked('MISSING_USER_REPORTED_LUX');
    if(![2,3].includes(key.protocolVersion)||![2,3].includes(fill.protocolVersion))
      return blocked('LEGACY_READING_LACKS_CONTEXT');
    if(key.protocolVersion!==fill.protocolVersion)return blocked('MIXED_METER_PROTOCOLS');
    if(key.meterModel!==fill.meterModel)return blocked('DIFFERENT_METER_IDENTITIES');
    if(key.protocolVersion===3&&key.meterIdentifier!==fill.meterIdentifier)
      return blocked('DIFFERENT_METER_IDENTIFIERS');
    if(key.measurementPoint!==fill.measurementPoint)return blocked('DIFFERENT_MEASUREMENT_POINTS');
    if(key.receptorOrientation!=='RECEPTOR_TOWARD_CAMERA'||
      fill.receptorOrientation!=='RECEPTOR_TOWARD_CAMERA')
      return blocked('SENSOR_ORIENTATION_NOT_COMMON_CAMERA_AXIS');
    if(!key.measuredAtLocal||!fill.measuredAtLocal)
      return blocked('MISSING_MEASUREMENT_TIMES');
    // V2 preserves historical wall-clock behavior, explicitly marked unverified.
    // V3 computes elapsed instants with each reading's user-declared UTC offset,
    // so an hour of DST change cannot masquerade as a four-minute interval.
    var first=key.protocolVersion===3?
      meterUtcMinute(key.measuredAtLocal,key.utcOffsetMinutes):
      Date.parse(key.measuredAtLocal+':00Z')/60000;
    var second=fill.protocolVersion===3?
      meterUtcMinute(fill.measuredAtLocal,fill.utcOffsetMinutes):
      Date.parse(fill.measuredAtLocal+':00Z')/60000;
    if(!Number.isFinite(first)||!Number.isFinite(second))
      return blocked('INVALID_MEASUREMENT_TIMES');
    var minutesApart=Math.abs(first-second);
    if(minutesApart>15)return blocked('MEASUREMENT_TIMES_TOO_FAR_APART');
    // Both zero and denominator zero are meaningful meter readings, not finite ratios.
    if(key.lux<=0||fill.lux<=0)return blocked('ZERO_READING_NO_FINITE_RATIO');
    var rawRatio=key.lux/fill.lux;
    var ratio=Number(rawRatio.toPrecision(6));
    if(!Number.isFinite(ratio)||ratio<=0)return blocked('NON_FINITE_RATIO');
    // A stop is a log2 difference between two isolated incident contributions,
    // not a shadow-to-highlight contrast or a camera exposure recommendation.
    var relativeStops=Number(Math.log2(rawRatio).toFixed(3));
    if(!Number.isFinite(relativeStops))return blocked('NON_FINITE_STOPS');
    if(relativeStops===0)relativeStops=0; // avoid negative zero in UI/export
    return freezeJson(Object.assign({},shared,{
      status:'COMPARABLE_BY_USER_REPORTED_PROTOCOL_ONLY',
      reason:null,ratio:ratio,relativeStops:relativeStops,
      relativeMeaning:'KEY_MINUS_FILL_ISOLATED_CONTRIBUTION_STOPS',
      keyLux:key.lux,fillLux:fill.lux,
      meterModel:key.meterModel,measurementPoint:key.measurementPoint,
      meterIdentifier:key.protocolVersion===3?key.meterIdentifier:null,
      meterProtocolVersion:key.protocolVersion,
      timeBasis:key.protocolVersion===3?'USER_DECLARED_UTC_OFFSET':
        'LEGACY_UNVERIFIED_LOCAL_WALL_CLOCK',
      independentInstrumentIdentityVerified:false,
      receptorOrientation:'RECEPTOR_TOWARD_CAMERA',minutesApart:minutesApart
    }));
  }
  // Test whether a full-scene meter reading and the TWO isolated fixture readings
  // have compatible user-declared measurement metadata. This does not establish
  // stable ambient illumination or the additivity of physically different setups.
  function assessSceneMeterAlignment(revision,keyLightId,fillLightId) {
    verifyRevision(revision);
    var plan=revision.plan,lights=plan.lights;
    var cards=plan.knowledgeBasis&&Array.isArray(plan.knowledgeBasis.cards)?
      plan.knowledgeBasis.cards:[];
    var bookGuidance=cards.filter(function(card){
      return card&&['EXP-001','SET-005','PHY-005'].indexOf(card.id)>=0;
    }).map(function(card){
      return {id:card.id,title:card.title,principle:card.principle,
        application:card.application,validation:card.validation,limitations:card.limitations};
    });
    var basis={
      contract:'lightingai-three-state-meter-alignment/1',
      revisionId:revision.revisionId,planHash:revision.planHash,
      provenance:'USER_REPORTED_NOT_INDEPENDENTLY_VERIFIED',
      kind:'ISOLATED_KEY_FILL_AND_ALL_SOURCES_ON_METADATA_ALIGNMENT',
      status:'NOT_ALIGNED',reason:null,
      keyLightId:keyLightId,fillLightId:fillLightId,
      keyLux:null,fillLux:null,sceneLux:null,minutesSpan:null,
      meterModel:null,meterIdentifier:null,measurementPoint:null,
      cameraExposureVerified:false,meterCalibrationVerified:false,
      physicalSetupVerified:false,ambientStabilityVerified:false,
      additiveLuxDecompositionSupported:false,
      derivedAmbientLux:null,derivedSceneEv100:null,
      recommendedAperture:null,recommendedIso:null,
      bookGuidance:bookGuidance
    };
    function blocked(reason){
      return freezeJson(Object.assign({},basis,{reason:reason}));
    }
    var scene=plan.sceneIncidentLuxReading;
    if(!scene)return blocked('MISSING_ALL_SOURCES_ON_READING');
    var key=lights.find(function(l){return l.id===keyLightId;});
    var fill=lights.find(function(l){return l.id===fillLightId;});
    if(plan.mode!=='own'||!key||!fill||key.id===fill.id||
      !key.available||!fill.available||key.role!=='key'||fill.role!=='fill')
      return blocked('INVALID_KEY_FILL_PAIR');
    var readings=plan.incidentLuxReadings||[];
    var keyReading=readings.find(function(r){return r.lightId===key.id;});
    var fillReading=readings.find(function(r){return r.lightId===fill.id;});
    if(!keyReading||!fillReading)return blocked('MISSING_ISOLATED_KEY_FILL_READINGS');
    // V2 local wall-clock evidence lacks physical meter identifier and UTC offset.
    if(keyReading.protocolVersion!==3||fillReading.protocolVersion!==3)
      return blocked('ISOLATED_READINGS_REQUIRE_V3_METADATA');
    if(scene.meterModel!==keyReading.meterModel||
      scene.meterModel!==fillReading.meterModel)
      return blocked('DIFFERENT_METER_MODELS');
    if(scene.meterIdentifier!==keyReading.meterIdentifier||
      scene.meterIdentifier!==fillReading.meterIdentifier)
      return blocked('DIFFERENT_METER_IDENTIFIERS');
    if(scene.measurementPoint!==keyReading.measurementPoint||
      scene.measurementPoint!==fillReading.measurementPoint)
      return blocked('DIFFERENT_MEASUREMENT_POINTS');
    if(keyReading.receptorOrientation!=='RECEPTOR_TOWARD_CAMERA'||
      fillReading.receptorOrientation!=='RECEPTOR_TOWARD_CAMERA'||
      scene.receptorOrientation!=='RECEPTOR_TOWARD_CAMERA')
      return blocked('SENSOR_ORIENTATION_NOT_COMMON_CAMERA_AXIS');
    var instants=[keyReading,fillReading,scene].map(function(r){
      return meterUtcMinute(r.measuredAtLocal,r.utcOffsetMinutes);
    });
    if(instants.some(function(v){return !Number.isFinite(v);}))
      return blocked('INVALID_MEASUREMENT_TIMES');
    // Entire three-reading session must fit inside 15 actual elapsed minutes,
    // not three independent 15-minute pairwise checks against scene only.
    var span=Math.max.apply(null,instants)-Math.min.apply(null,instants);
    if(span>15)return blocked('MEASUREMENT_SESSION_EXCEEDS_15_MIN');
    return freezeJson(Object.assign({},basis,{
      status:'ALIGNED_BY_USER_REPORTED_METADATA_ONLY',
      reason:null,keyLux:keyReading.lux,fillLux:fillReading.lux,
      sceneLux:scene.lux,minutesSpan:span,
      meterModel:scene.meterModel,meterIdentifier:scene.meterIdentifier,
      measurementPoint:scene.measurementPoint
    }));
  }
  // Mathematical camera-settings context plus *separate* user-reported meter evidence.
  // Even a comparable key/fill pair does not calibrate lux to the camera response,
  // and cannot determine a new f-stop, ISO, combined scene lux or captured contrast.
  function analyzeMeteredExposureContext(revision,keyLightId,fillLightId) {
    verifyRevision(revision);
    var camera=revision.plan.cameraSettings;
    var seconds=shutterSeconds(camera);
    // Nominal settings-only EV100 index including declared ND attenuation:
    // log2((f-number^2 / seconds) * (100 / ISO)) + ND stops.
    // NOT metered scene EV, not lens T-stop, not calibrated sensor exposure.
    var settingsEv100=Math.log2((camera.aperture*camera.aperture/seconds)*
      (100/camera.iso))+camera.ndStops;
    var comparison=compareKeyFillMeasurements(revision,keyLightId,fillLightId);
    var comparable=comparison.status==='COMPARABLE_BY_USER_REPORTED_PROTOCOL_ONLY';
    var sceneReading=revision.plan.sceneIncidentLuxReading||null;
    var sceneMeterAlignment=assessSceneMeterAlignment(revision,keyLightId,fillLightId);
    var gray=revision.plan.cameraGrayCardWaveformReading||null;
    var grayCards=revision.plan.knowledgeBasis&&Array.isArray(revision.plan.knowledgeBasis.cards)?
      revision.plan.knowledgeBasis.cards:[];
    var grayGuidance=grayCards.filter(function(card){
      return card&&['EXP-001','EXP-002','EXP-003'].indexOf(card.id)>=0;
    }).map(function(card){
      return {id:card.id,title:card.title,principle:card.principle,
        application:card.application,validation:card.validation,limitations:card.limitations};
    });
    return freezeJson({
      contract:'lightingai-metered-exposure-context/1',
      revisionId:revision.revisionId,planHash:revision.planHash,
      status:comparable?'RELATIVE_LIGHT_CONTRIBUTIONS_ONLY':'CAMERA_SETTINGS_ONLY',
      provenance:'USER_REPORTED_NOT_INDEPENDENTLY_VERIFIED',
      camera:{
        aperture:camera.aperture,iso:camera.iso,fps:camera.fps,
        shutterAngle:camera.shutterAngle,shutterSeconds:Number(seconds.toPrecision(9)),
        ndStops:camera.ndStops,nominalSettingsEv100:Number(settingsEv100.toFixed(3)),
        calibrationStatus:'CAMERA_PROFILE_AND_LENS_TRANSMISSION_UNVERIFIED'
      },
      incidentEvidence:{
        comparisonStatus:comparison.status,blocker:comparison.reason,
        keyLux:comparable?comparison.keyLux:null,
        fillLux:comparable?comparison.fillLux:null,
        ratio:comparable?comparison.ratio:null,
        relativeStops:comparable?comparison.relativeStops:null,
        meterModel:comparable?comparison.meterModel:null,
        meterIdentifier:comparable?comparison.meterIdentifier:null,
        meterProtocolVersion:comparable?comparison.meterProtocolVersion:null,
        timeBasis:comparable?comparison.timeBasis:null,
        independentInstrumentIdentityVerified:false,
        measurementPoint:comparable?comparison.measurementPoint:null,
        minutesApart:comparable?comparison.minutesApart:null
      },
      sceneIncidentEvidence:{
        status:sceneReading?'USER_REPORTED_COMBINED_INCIDENT_LUX_NOT_VERIFIED':'NOT_RECORDED',
        userReportedLux:sceneReading?sceneReading.lux:null,
        meterModel:sceneReading?sceneReading.meterModel:null,
        meterIdentifier:sceneReading?sceneReading.meterIdentifier:null,
        measurementPoint:sceneReading?sceneReading.measurementPoint:null,
        measuredAtLocal:sceneReading?sceneReading.measuredAtLocal:null,
        utcOffsetMinutes:sceneReading?sceneReading.utcOffsetMinutes:null,
        setupFingerprint:sceneReading?sceneReading.setupFingerprint:null,
        allSourcesActiveConfirmed:!!sceneReading,
        calibrationVerified:false,cameraExposureVerified:false
      },
      sceneMeterAlignment:sceneMeterAlignment,
      cameraWaveformEvidence:{
        status:gray?'USER_REPORTED_GRAY_CARD_SIGNAL_NOT_CALIBRATED':'NOT_RECORDED',
        waveformIre:gray?gray.waveformIre:null,
        protocolVersion:gray?gray.protocolVersion:null,
        signalCodeRange:gray&&gray.protocolVersion===2?gray.signalCodeRange:null,
        observedTransferLabel:gray&&gray.protocolVersion===2?gray.observedTransferLabel:null,
        monitoringTransformId:gray&&gray.protocolVersion===2?gray.monitoringTransformId:null,
        signalContextHash:gray&&gray.protocolVersion===2?gray.signalContextHash:null,
        referenceContextHash:gray&&gray.protocolVersion===2?gray.referenceContextHash:null,
        referenceContextConfirmed:!!(gray&&gray.protocolVersion===2&&
          gray.referenceContextConfirmed),
        referenceComparisonStatus:!gray?'NOT_RECORDED':
          gray.userReferenceIre===null?'NO_USER_REFERENCE':
          gray.protocolVersion===2?'V2_USER_ATTESTED_SIGNAL_CONTEXT_NOT_VERIFIED':
            'LEGACY_V1_REFERENCE_SIGNAL_CHAIN_INCOMPLETE',
        unit:'IRE',cameraModel:gray?gray.cameraModel:null,
        recordingProfile:gray?gray.recordingProfile:null,
        waveformSource:gray?gray.waveformSource:null,
        signalPath:gray?gray.signalPath:null,
        grayCardIdentifier:gray?gray.grayCardIdentifier:null,
        measurementPoint:gray?gray.measurementPoint:null,
        measuredAtLocal:gray?gray.measuredAtLocal:null,
        utcOffsetMinutes:gray?gray.utcOffsetMinutes:null,
        userReferenceIre:gray?gray.userReferenceIre:null,
        userReferenceBasis:gray?gray.referenceBasis:null,
        referenceDifferenceIrePoints:gray&&gray.userReferenceIre!==null?
          Number((gray.waveformIre-gray.userReferenceIre).toFixed(1)):null,
        sceneMeterMinutesApart:gray?Math.abs(
          meterUtcMinute(gray.measuredAtLocal,gray.utcOffsetMinutes)-
          meterUtcMinute(sceneReading.measuredAtLocal,sceneReading.utcOffsetMinutes)):null,
        cameraSettingsHash:gray?gray.cameraSettingsHash:null,
        sceneReadingHash:gray?gray.sceneReadingHash:null,
        cameraSettingsVerified:false,monitorSignalPathVerified:false,
        signalCodeRangeVerified:false,transferFunctionVerified:false,
        monitoringTransformVerified:false,
        grayCardReflectanceVerified:false,
        referenceStandardVerified:false,exposureVerified:false,
        derivedExposureStops:null,bookGuidance:grayGuidance
      },
      derivedSceneLux:null,measuredSceneEv100:null,
      recommendedAperture:null,recommendedIso:null,
      sceneExposureVerified:false,cameraExposureVerified:false,
      meterCalibrationVerified:false,manufacturerPhotometricsUsed:false,
      bookGuidance:comparison.bookGuidance
    });
  }
  function restoreHistoricalRevision(parent,historical,reason){
    verifyRevision(parent);verifyRevision(historical);
    if(parent.sceneId!==historical.sceneId||!meterText(reason,500))throw new Error('Izaberi reviziju iste scene i upisi razlog vracanja.');
    var plan=JSON.parse(canonicalJson(historical.plan));
    delete plan.dopLocalVariant;delete plan.dataStatus.dopLocalVariant;
    plan.restoredFromSequence=historical.sequence;plan.restoreReason=reason;
    var r={schemaVersion:1,sceneId:parent.sceneId,parentRevisionId:parent.revisionId,sequence:parent.sequence+1,nextLightId:Math.max(parent.nextLightId,historical.nextLightId),plan:plan,planHash:planHash(plan)};
    r.revisionId='rev-'+sha256(canonicalJson(revisionPayload(r)));r.lightPlotRevisionId='plot-'+r.revisionId.slice(4);verifyRevision(r);return freezeJson(r);
  }
  function restoreRevisions(items) {
    if(!Array.isArray(items) || !items.length)throw new Error('Empty revision history');
    var revisions=JSON.parse(canonicalJson(items));
    revisions.forEach(function(r,i){
      verifyRevision(r);
      if(i===0 ? r.sequence!==1 : r.sceneId!==revisions[0].sceneId ||
        r.parentRevisionId!==revisions[i-1].revisionId || r.sequence!==i+1 || r.nextLightId<revisions[i-1].nextLightId)
        throw new Error('Broken revision history');
    });
    return freezeJson(revisions);
  }
  // A revision can inherit an unchanged whole-scene lux observation.
  // Identify capture events from the immutable record, not merely revision count.
  function hasNewSceneIncidentLuxCapture(revisions,index) {
    var reading=revisions[index]&&revisions[index].plan.sceneIncidentLuxReading;
    if(!reading)return false;
    var previous=index>0?revisions[index-1].plan.sceneIncidentLuxReading:null;
    return !previous||canonicalJson(reading)!==canonicalJson(previous);
  }
  function listSceneIncidentLuxCaptures(history) {
    var revisions=restoreRevisions(history);
    var ids=[];
    revisions.forEach(function(r,i){
      if(hasNewSceneIncidentLuxCapture(revisions,i))ids.push(r.revisionId);
    });
    var latest=revisions[revisions.length-1];
    var active=!!latest.plan.sceneIncidentLuxReading;
    return freezeJson({
      contract:'lightingai-whole-scene-meter-capture-index/1',
      currentRevisionId:latest.revisionId,
      currentReadingPresent:active,
      currentReadingInherited:active&&!hasNewSceneIncidentLuxCapture(revisions,revisions.length-1),
      activeCaptureRevisionId:active&&ids.length?ids[ids.length-1]:null,
      captureRevisionIds:ids
    });
  }
  // Compare two ACTUAL user-entered incident-lux observations of the entire
  // intended rig plus ambient. Lux difference and a positive-only illuminance
  // ratio are not camera EV, image contrast, exposure or a causal lighting model.
  function compareSceneIncidentLuxRevisions(history,earlierRevisionId,laterRevisionId) {
    var revisions=restoreRevisions(history);
    var beforeIndex=revisions.findIndex(function(r){return r.revisionId===earlierRevisionId;});
    var afterIndex=revisions.findIndex(function(r){return r.revisionId===laterRevisionId;});
    var after=afterIndex>=0?revisions[afterIndex]:null;
    var cards=after&&after.plan.knowledgeBasis&&Array.isArray(after.plan.knowledgeBasis.cards)?
      after.plan.knowledgeBasis.cards:[];
    var guidance=cards.filter(function(card){
      return card&&['EXP-001','SET-007','PHY-005'].indexOf(card.id)>=0;
    }).map(function(card){
      return {id:card.id,title:card.title,principle:card.principle,
        application:card.application,validation:card.validation,limitations:card.limitations};
    });
    var result={
      contract:'lightingai-whole-scene-incident-lux-revision-comparison/1',
      status:'NOT_COMPARABLE',reason:null,
      sceneId:revisions[0].sceneId,
      beforeRevisionId:earlierRevisionId,afterRevisionId:laterRevisionId,
      provenance:'USER_REPORTED_NOT_INDEPENDENTLY_VERIFIED',
      measurementScope:'ALL_PLANNED_AVAILABLE_SOURCES_ACTIVE_AMBIENT_INCLUDED',
      beforeLux:null,afterLux:null,deltaLux:null,
      ratio:null,relativeIlluminanceStops:null,ratioReason:null,
      minutesBetween:null,meterModel:null,meterIdentifier:null,measurementPoint:null,
      beforeFixtureCount:null,afterFixtureCount:null,
      plannedSetupFingerprintMatches:null,
      independentMeterIdentityVerified:false,meterCalibrationVerified:false,
      lightingStateVerified:false,ambientStabilityVerified:false,
      physicalRigStateVerified:false,cameraExposureVerified:false,
      derivedSceneEv100:null,recommendedAperture:null,recommendedIso:null,
      bookGuidance:guidance
    };
    function blocked(reason){return freezeJson(Object.assign({},result,{reason:reason}));}
    if(beforeIndex<0||afterIndex<0)return blocked('UNKNOWN_REVISION');
    if(beforeIndex>=afterIndex)return blocked('REVISIONS_NOT_CHRONOLOGICAL');
    var before=revisions[beforeIndex].plan.sceneIncidentLuxReading;
    var later=revisions[afterIndex].plan.sceneIncidentLuxReading;
    if(!before||!later)return blocked('MISSING_ALL_SOURCES_ON_READING');
    if(!hasNewSceneIncidentLuxCapture(revisions,beforeIndex)||
      !hasNewSceneIncidentLuxCapture(revisions,afterIndex))
      return blocked('INHERITED_SCENE_LUX_NOT_A_NEW_OBSERVATION');
    if(before.meterModel!==later.meterModel)
      return blocked('DIFFERENT_METER_MODELS');
    if(before.meterIdentifier!==later.meterIdentifier)
      return blocked('DIFFERENT_METER_IDENTIFIERS');
    if(before.measurementPoint!==later.measurementPoint)
      return blocked('DIFFERENT_MEASUREMENT_POINTS');
    if(before.receptorOrientation!==later.receptorOrientation||
      before.measurementScope!==later.measurementScope)
      return blocked('DIFFERENT_MEASUREMENT_PROTOCOL');
    var first=meterUtcMinute(before.measuredAtLocal,before.utcOffsetMinutes);
    var second=meterUtcMinute(later.measuredAtLocal,later.utcOffsetMinutes);
    if(!Number.isFinite(first)||!Number.isFinite(second)||second<=first)
      return blocked('MEASUREMENT_TIMES_NOT_CHRONOLOGICAL');
    var elapsed=second-first;
    if(elapsed>15)return blocked('MEASUREMENTS_MORE_THAN_15_MIN_APART');
    var delta=Number((later.lux-before.lux).toFixed(3));
    if(delta===0)delta=0;
    var positive=before.lux>0&&later.lux>0;
    var ratio=positive?Number((later.lux/before.lux).toPrecision(6)):null;
    var stops=positive?Number(Math.log2(later.lux/before.lux).toFixed(3)):null;
    if(stops===0)stops=0;
    return freezeJson(Object.assign({},result,{
      status:'USER_REPORTED_INCIDENT_ILLUMINANCE_DIFFERENCE_ONLY',
      reason:null,beforeLux:before.lux,afterLux:later.lux,deltaLux:delta,
      ratio:ratio,relativeIlluminanceStops:stops,
      ratioReason:positive?null:'ZERO_READING_NO_FINITE_RATIO',
      minutesBetween:elapsed,meterModel:later.meterModel,
      meterIdentifier:later.meterIdentifier,measurementPoint:later.measurementPoint,
      beforeFixtureCount:before.fixtureCount,afterFixtureCount:later.fixtureCount,
      plannedSetupFingerprintMatches:before.setupFingerprint===later.setupFingerprint
    }));
  }
  // A revision carrying forward identical camera evidence is a snapshot of a
  // previous reading, not a second observation. Historical V1/V2 records are
  // left untouched. A byte-identical re-entry also cannot prove a new capture.
  function hasNewGrayCardWaveformCapture(revisions,index) {
    var current=revisions[index]&&revisions[index].plan.cameraGrayCardWaveformReading;
    if(!current)return false;
    var previous=index>0?revisions[index-1].plan.cameraGrayCardWaveformReading:null;
    return !previous||canonicalJson(current)!==canonicalJson(previous);
  }
  function listGrayCardWaveformCaptures(history) {
    var revisions=restoreRevisions(history);
    var ids=[];
    revisions.forEach(function(r,i){
      if(hasNewGrayCardWaveformCapture(revisions,i))ids.push(r.revisionId);
    });
    var latest=revisions[revisions.length-1];
    var active=!!latest.plan.cameraGrayCardWaveformReading;
    return freezeJson({
      contract:'lightingai-gray-card-waveform-capture-index/1',
      currentRevisionId:latest.revisionId,
      currentWaveformPresent:active,
      currentWaveformInherited:active&&!hasNewGrayCardWaveformCapture(revisions,revisions.length-1),
      activeCaptureRevisionId:active&&ids.length?ids[ids.length-1]:null,
      captureRevisionIds:ids
    });
  }
  // Compare two independently entered camera-gray-card waveform OBSERVATIONS,
  // never different signal encodings and never a claimed exposure change.
  // Verify the entire history chain, not just its endpoints, so sibling or
  // tampered revisions cannot be passed off as a before/after sequence.
  function compareGrayCardWaveformRevisions(history,earlierRevisionId,laterRevisionId) {
    var revisions=restoreRevisions(history);
    var after=revisions.find(function(r){return r.revisionId===laterRevisionId;});
    var before=revisions.find(function(r){return r.revisionId===earlierRevisionId;});
    var attached=after&&after.plan.knowledgeBasis&&Array.isArray(after.plan.knowledgeBasis.cards)?
      after.plan.knowledgeBasis.cards:[];
    var guidance=attached.filter(function(card){
      return card&&['EXP-002','EXP-003','SET-007'].indexOf(card.id)>=0;
    }).map(function(card){
      return {id:card.id,title:card.title,principle:card.principle,
        application:card.application,validation:card.validation,limitations:card.limitations};
    });
    var result={
      contract:'lightingai-gray-card-waveform-revision-comparison/1',
      status:'NOT_COMPARABLE',reason:null,
      sceneId:revisions[0].sceneId,
      beforeRevisionId:earlierRevisionId,afterRevisionId:laterRevisionId,
      provenance:'USER_REPORTED_NOT_INDEPENDENTLY_VERIFIED',
      kind:'GRAY_CARD_WAVEFORM_IRE_POINTS_ONLY',
      beforeIre:null,afterIre:null,deltaIrePoints:null,minutesBetween:null,
      cameraModel:null,recordingProfile:null,signalPath:null,signalCodeRange:null,
      observedTransferLabel:null,monitoringTransformId:null,
      grayCardIdentifier:null,measurementPoint:null,
      plannedSetupFingerprintMatches:null,
      userReferenceComparisonUsed:false,
      waveformInstrumentVerified:false,profileVerified:false,
      grayCardReflectanceVerified:false,ambientStabilityVerified:false,
      physicalRigStateVerified:false,cameraExposureVerified:false,
      derivedExposureStops:null,derivedSceneEv100:null,
      recommendedAperture:null,recommendedIso:null,
      bookGuidance:guidance
    };
    function blocked(reason){return freezeJson(Object.assign({},result,{reason:reason}));}
    if(!after||!before)return blocked('UNKNOWN_REVISION');
    if(before.sequence>=after.sequence)return blocked('REVISIONS_NOT_CHRONOLOGICAL');
    var a=before.plan.cameraGrayCardWaveformReading;
    var b=after.plan.cameraGrayCardWaveformReading;
    if(!a||!b)return blocked('MISSING_GRAY_CARD_WAVEFORM');
    var firstIndex=revisions.findIndex(function(r){return r.revisionId===earlierRevisionId;});
    var secondIndex=revisions.findIndex(function(r){return r.revisionId===laterRevisionId;});
    if(!hasNewGrayCardWaveformCapture(revisions,firstIndex)||
       !hasNewGrayCardWaveformCapture(revisions,secondIndex))
      return blocked('INHERITED_WAVEFORM_NOT_A_NEW_OBSERVATION');
    // V1 does not contain the transfer/range fingerprint needed to compare
    // two cameras' output signals, even if its reported IRE is otherwise valid.
    if(a.protocolVersion!==2||b.protocolVersion!==2)
      return blocked('V2_SIGNAL_CONTEXT_REQUIRED');
    if(a.cameraModel!==b.cameraModel||a.recordingProfile!==b.recordingProfile)
      return blocked('DIFFERENT_CAMERA_PROFILE');
    if(a.cameraSettingsHash!==b.cameraSettingsHash)
      return blocked('DIFFERENT_CAMERA_SETTINGS');
    if(a.waveformSource!==b.waveformSource||a.signalPath!==b.signalPath||
      a.signalCodeRange!==b.signalCodeRange||
      a.observedTransferLabel!==b.observedTransferLabel||
      a.monitoringTransformId!==b.monitoringTransformId||
      a.signalContextHash!==b.signalContextHash)
      return blocked('DIFFERENT_WAVEFORM_SIGNAL_CONTEXT');
    if(a.signalPath==='UNKNOWN'||a.signalCodeRange==='UNKNOWN'||
      (a.signalPath==='DISPLAY_LUT_SIGNAL'&&!a.monitoringTransformId))
      return blocked('INCOMPLETE_WAVEFORM_SIGNAL_CONTEXT');
    if(a.grayCardIdentifier!==b.grayCardIdentifier)
      return blocked('DIFFERENT_GRAY_CARD_IDENTIFIERS');
    if(a.measurementPoint!==b.measurementPoint)
      return blocked('DIFFERENT_MEASUREMENT_POINTS');
    var earlierTime=meterUtcMinute(a.measuredAtLocal,a.utcOffsetMinutes);
    var laterTime=meterUtcMinute(b.measuredAtLocal,b.utcOffsetMinutes);
    if(!Number.isFinite(earlierTime)||!Number.isFinite(laterTime)||
      laterTime<=earlierTime)
      return blocked('MEASUREMENT_TIMES_NOT_CHRONOLOGICAL');
    // Time is informative only: never infer constant ambient or actual lamp
    // output between different physical lighting states and meter sessions.
    var difference=Number((b.waveformIre-a.waveformIre).toFixed(1));
    if(difference===0)difference=0;
    return freezeJson(Object.assign({},result,{
      status:'USER_REPORTED_IRE_LEVEL_DIFFERENCE_ONLY',reason:null,
      beforeIre:a.waveformIre,afterIre:b.waveformIre,
      deltaIrePoints:difference,minutesBetween:laterTime-earlierTime,
      cameraModel:b.cameraModel,recordingProfile:b.recordingProfile,
      signalPath:b.signalPath,signalCodeRange:b.signalCodeRange,
      observedTransferLabel:b.observedTransferLabel,
      monitoringTransformId:b.monitoringTransformId,
      grayCardIdentifier:b.grayCardIdentifier,
      measurementPoint:b.measurementPoint,
      plannedSetupFingerprintMatches:
        before.plan.sceneIncidentLuxReading.setupFingerprint===
          after.plan.sceneIncidentLuxReading.setupFingerprint
    }));
  }
  // Independent DoP acknowledgements; never add these to the hashed lighting plan.
  // Local checklist decisions preserve their existing stable identifiers.
  var prelightChecks=freezeJson([
    {id:'motivation',title:'Motivacija svetla',
      question:'Da li smer, mekoća, boja i intenzitet odgovaraju izvoru koji scena sugeriše?'},
    {id:'fill',title:'Dopunsko svetlo i kontrast',
      question:'Da li senke zadržavaju željene detalje, bez neželjenih dodatnih senki od dopunskog svetla?'},
    {id:'separation',title:'Odvajanje od pozadine',
      question:'Da li je subjekt dovoljno odvojen od pozadine za nameru scene? Kontra nije obavezna.'}
  ]);
  function validatePrelightRecord(record,revision) {
    verifyRevision(revision);
    if(!record||record.schemaVersion!==1||record.kind!=='DOP_PRELIGHT_REVIEW'||
       record.sceneId!==revision.sceneId||record.revisionId!==revision.revisionId||
       record.planHash!==revision.planHash||record.lightPlotRevisionId!==revision.lightPlotRevisionId)
      throw new Error('Provera ne pripada ovoj reviziji plana.');
    if(typeof record.reviewedAt!=='string'||!Number.isFinite(Date.parse(record.reviewedAt))||
       new Date(record.reviewedAt).toISOString()!==record.reviewedAt)
      throw new Error('Nevažeće vreme provere.');
    if(!record.decisions||Object.keys(record.decisions).length!==prelightChecks.length)
      throw new Error('Potrebne su sve tri odluke.');
    prelightChecks.forEach(function(check){
      if(!Object.prototype.hasOwnProperty.call(record.decisions,check.id)||
         ['reviewed','needs_adjustment','not_applicable'].indexOf(record.decisions[check.id])<0)
        throw new Error('Izaberi odluku za svaku stručnu proveru.');
    });
    return freezeJson({schemaVersion:1,kind:'DOP_PRELIGHT_REVIEW',
      sceneId:revision.sceneId,revisionId:revision.revisionId,planHash:revision.planHash,
      lightPlotRevisionId:revision.lightPlotRevisionId,reviewedAt:record.reviewedAt,
      decisions:JSON.parse(JSON.stringify(record.decisions))});
  }
  function createPrelightReview(revision,decisions,reviewedAt) {
    verifyRevision(revision);
    return validatePrelightRecord(Object.assign({},videoRevisionBinding(revision),{
      kind:'DOP_PRELIGHT_REVIEW',decisions:decisions,reviewedAt:reviewedAt}),revision);
  }
  function restorePrelightReviews(records,history) {
    if(!Array.isArray(records)||!Array.isArray(history))throw new Error('Nevažeća istorija provera.');
    return freezeJson(records.map(function(record){
      var revision=history.find(function(item){return record&&item.revisionId===record.revisionId;});
      if(!revision)throw new Error('Revizija stručne provere nije dostupna.');
      return validatePrelightRecord(record,revision);
    }));
  }
  // Future MP4 receipt contract only. No provider calls or paid-flow integration.
  function videoRevisionBinding(revision) {
    verifyRevision(revision);
    return freezeJson({schemaVersion:1,sceneId:revision.sceneId,revisionId:revision.revisionId,
      lightPlotRevisionId:revision.lightPlotRevisionId,planHash:revision.planHash});
  }
  return {validateSpatialScene:validateSpatialScene,createSpatialSceneRevision:createSpatialSceneRevision,spatialModel:spatialModel,fixtureCapability:fixtureCapability,createLightingVariants:createLightingVariants,validateLightingVariant:validateLightingVariant,planForLightingVariant:planForLightingVariant,applyLightingVariant:applyLightingVariant,VERSION:VERSION, request:request, equipment:equipment, modifiers:modifiers,filterPurpose:filterPurpose,
    prelightChecks:prelightChecks,createPrelightReview:createPrelightReview,
    restorePrelightReviews:restorePrelightReviews,
    canonicalJson:canonicalJson,sha256:sha256,planHash:planHash,createRevision:createRevision,
    createDistanceMeasurementRevision:createDistanceMeasurementRevision,
    createMountedOpticRevision:createMountedOpticRevision,
    createIncidentLuxRevision:createIncidentLuxRevision,
    createSceneIncidentLuxRevision:createSceneIncidentLuxRevision,
    createDopLightingVariantRevision:createDopLightingVariantRevision,
    createInventoryReplacementRevision:createInventoryReplacementRevision,createSceneSpatialRevision:createSceneSpatialRevision,
    compareDopPlannedRevisions:compareDopPlannedRevisions,
    listDopPlannedEditEvents:listDopPlannedEditEvents,
    createDopSampledVideoCueSheet:createDopSampledVideoCueSheet,
    summarizeWebViewFrameCodeValues:summarizeWebViewFrameCodeValues,
    createOfflineCodeValueAudit:createOfflineCodeValueAudit,
    createCameraGrayCardWaveformRevision:createCameraGrayCardWaveformRevision,
    compareKeyFillMeasurements:compareKeyFillMeasurements,
    assessSceneMeterAlignment:assessSceneMeterAlignment,
    analyzeMeteredExposureContext:analyzeMeteredExposureContext,
    compareGrayCardWaveformRevisions:compareGrayCardWaveformRevisions,
    listGrayCardWaveformCaptures:listGrayCardWaveformCaptures,
    listSceneIncidentLuxCaptures:listSceneIncidentLuxCaptures,
    compareSceneIncidentLuxRevisions:compareSceneIncidentLuxRevisions,
    verifyRevision:verifyRevision,restoreRevisions:restoreRevisions,restoreHistoricalRevision:restoreHistoricalRevision,videoRevisionBinding:videoRevisionBinding,
    readFrameZones:readFrameZones,
    lightingRestrictions:lightingRestrictions,assertLightingRestrictions:assertLightingRestrictions,hasHardLightingRestrictions:hasHardLightingRestrictions,
    sanitizePlan:sanitizePlan, localPlan:localPlan,canUseExistingLightOnly:canUseExistingLightOnly,chooseLook:chooseLook,nightLook:nightLook,
    cameraInput:cameraInput,cameraPlan:cameraPlan,exposureDeltaStops:exposureDeltaStops};
});
