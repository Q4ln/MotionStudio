import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const {outputFiles}=await build({
  entryPoints:['src/cloud-share.ts'],platform:'node',format:'cjs',bundle:true,write:false,
  external:['@tauri-apps/api/core','react'],
});
const mod={exports:{}};
const calls=[];
const require=createRequire(import.meta.url);
let library=[];
new Function('module','require',outputFiles[0].text)(mod,id=>id==='@tauri-apps/api/core'?{
  invoke:async(name,args)=>{
    calls.push({name,args});
    if(args.action==='list')return JSON.stringify(library);
    if(args.action==='save')library=JSON.parse(args.content);
  }
}:require(id));
const {shareLink,shareText,extractCode,isCloudCode,addSharedFilter}=mod.exports;
const code='MS-7K3P-9X2A';
test('recognizes generated share text, lower-case links, repeats and punctuation',()=>{
  const record={code,title:'My game',kind:'game',expires:Date.now(),token:'private'};
  const text=shareText(record);
  assert.equal(extractCode(text),code);
  assert.ok(!text.includes('private'));
  assert.equal(extractCode('【'+shareLink(code).toLowerCase()+'】'),code);
  assert.equal(extractCode(text+' '+shareLink(code)),code);
  assert.throws(()=>extractCode(text+' MS-AAAA-BBBB'));
});
test('legacy codes stay offline and malformed short codes are rejected',()=>{
  for(const input of ['MS1.aMS-AAAA-BBBB','MSG1.AbC_d','MS-FE123456','MS-0OIl-AAAA','MS-AAAA-BBBBZ','xMS-AAAA-BBBB']){
    assert.equal(extractCode(input),input);
    assert.equal(isCloudCode(extractCode(input)),false);
  }
  assert.equal(isCloudCode(code),true);
});
test('filter imports only write the library and remove duplicate entries',async()=>{
  const filter={format:'msfilter-v1',api_version:1,name:'Filter',version:'1.0.0',stage:'raw_gyro',
    source:'fn process(s,p){[s.x,s.y,s.z]}',params:{},requires_accel:false,ranges:{}};
  await addSharedFilter(filter);await addSharedFilter(filter);
  assert.deepEqual(library,[filter]);
  assert.ok(calls.every(i=>i.name==='filter_library'));
});
