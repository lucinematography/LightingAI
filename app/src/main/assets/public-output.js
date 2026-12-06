(function(root,factory){var api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.LightingAIPublicOutput=api;})(typeof globalThis==='object'?globalThis:this,function(){
'use strict';
var privateKey=/^(?:knowledge.*|book.*|bibliograph.*|citations?|author|edition|isbn|references|reviewedReferences|usedCardIds|sourceId|source_id|pdfPage|pdf_page|printedPage|printed_page|k0.*|k1.*|dmx.*|artnet.*|sacn.*|bleControl.*|sapa)$/i;
var privateText=/(?:David\s+Landau|\bLandau\b|Blain\s+Brown|Boris\s+Popovi[c\u0107\u010d]|\bPopovi[c\u0107\u010d]\b|Lighting\s+for\s+Cinematography|Motion\s+Picture\s+and\s+Video\s+Lighting|TV\s+Rasvjeta|Svjetlo\s+u\s+TV\s+studiju|Primijenjena\s+rasvjeta|\b(?:PHY|TV|CIN|CAM|LGT|COMP|COL|PROD|NAR|SET|MOV|DAY|NIGHT|EXP|EQ|SAFE|OPS|FX|META)-\d{3}\b|\b(?:K0|K1|knowledgeHash)\b|landau-2014|brown-2019|popovic-tv|(?:PDF\s*(?:str\.?|page)|stampana\s+str|\u0161tampana\s+str)\s*\d)/i;
function text(value){return String(value==null?'':value).split(/\r?\n/).filter(function(line){return !privateText.test(line)&&!/(?:Izvor|Source):\s*[—-]?\s*(?:str\.?|p\.?|page)\s*(?:undefined|null)/i.test(line)&&!/(?:knji[s\u0161]k|kurirani.*princip|stru[c\u010d]na baza)/i.test(line);}).join('\n').replace(/(?:\u0160apa|SAPA|Shapa)\s+Lights\s*/gi,'').replace(/\bsapa(?=[-_])/gi,'grip');}
function project(value){
 if(typeof value==='string'){if(/^data:(?:image|video)\//.test(value))return value;return text(value);}
 if(Array.isArray(value))return value.map(project);
 if(!value||typeof value!=='object')return value;
 var out={};Object.keys(value).forEach(function(k){if(!privateKey.test(k)&&!privateText.test(k))out[k]=project(value[k]);});return out;
}
// Public copies get their own valid integrity chain. Stored originals are never mutated.
function archive(value,core){
 var copy=project(value),map={};
 function convert(history){if(!history.length)return history;core.restoreRevisions(history);var previous=null;
  return history.map(function(old){var r=project(old);r.parentRevisionId=previous?previous.revisionId:null;r.planHash=core.planHash(r.plan);
   var payload={schemaVersion:r.schemaVersion,sceneId:r.sceneId,parentRevisionId:r.parentRevisionId,sequence:r.sequence,nextLightId:r.nextLightId,planHash:r.planHash};
   r.revisionId='rev-'+core.sha256(core.canonicalJson(payload));r.lightPlotRevisionId='plot-'+r.revisionId.slice(4);
   core.verifyRevision(r);map[old.revisionId]=r.revisionId;map[old.planHash]=r.planHash;map[old.lightPlotRevisionId]=r.lightPlotRevisionId;previous=r;return r;});}
 function find(original,target){if(!original||typeof original!=='object')return;
  Object.keys(original).forEach(function(k){if(!Object.prototype.hasOwnProperty.call(target,k))return;
   if(k==='revisions'&&Array.isArray(original[k]))target[k]=convert(original[k]);else if(target[k]&&typeof target[k]==='object')find(original[k],target[k]);});}
 find(value,copy);
 function remap(v){if(typeof v==='string')return map[v]||v;if(Array.isArray(v))return v.map(remap);if(v&&typeof v==='object'){Object.keys(v).forEach(function(k){v[k]=remap(v[k]);});}return v;}
 copy=remap(copy);return copy;
}
function scrubElement(node){if(!node||typeof node.querySelectorAll!=='function')return;Array.from(node.querySelectorAll('details')).forEach(function(d){var s=d.querySelector('summary');if(s&&/(?:strucna baza|stru\u010dna baza|knjig|bibliograf)/i.test(s.textContent))d.remove();});
 Array.from(node.querySelectorAll('.sp-note,p')).forEach(function(n){if(privateText.test(n.textContent)||/(?:knji[s\u0161]k|kurirani stru\u010dni principi|knji[s\u0161]ka osnova|princip iz knjige)/i.test(n.textContent)){if(n.id)n.textContent=text(n.textContent);else n.remove();}});
}
return {project:project,text:text,archive:archive,scrubElement:scrubElement};});
