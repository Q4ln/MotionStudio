import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const bundle=await build({entryPoints:['src/automatic-mapping.ts'],bundle:true,write:false,format:'esm'});
const {MappingArrivals}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const pad={name:'Controller',origin:'physical',path:'pad',gamepad:true};
const both={auto_start_mapping:true,map_on_connect:true};
const scan=(devices=[pad],state='idle',restart_count=0)=>({
  engine_ready:true,devices_ready:true,devices,restart_count,status:{state,emitting:state==='running'}
});
test('startup and connect are independent, and empty scans do not arm startup',()=>{
  const start=new MappingArrivals(),settings={auto_start_mapping:true};
  assert.equal(start.consider({...scan(),devices_ready:false},'pad',settings,false),undefined);
  assert.equal(start.consider(scan(),'pad',settings,false),pad);
  start.consider(scan([]),'pad',settings,false);
  assert.equal(start.consider(scan(),'pad',settings,false),undefined);
  const connect=new MappingArrivals();
  assert.equal(connect.consider(scan(),'pad',{map_on_connect:true},false),undefined);
  connect.consider(scan([]),'pad',both,false);
  assert.equal(connect.consider(scan(),'pad',both,false),pad);
});
test('manual stop, repeated enumeration, another controller and supervisor restart stay idle',()=>{
  const m=new MappingArrivals();
  m.consider(scan(),'pad',both,false);
  for(const s of [scan([pad],'running'),scan(),scan([{...pad,id:30}]),scan([pad,{...pad,path:'second'}]),scan([pad],'idle',1)]){
    assert.equal(m.consider(s,'pad',both,false),undefined);
  }
});
test('a stopped or paused game consumes reconnect edges without auto-starting later',()=>{
  const m=new MappingArrivals();
  m.consider(scan([]),'pad',both,false);
  assert.equal(m.consider({...scan(),game_start_blocked:true},'pad',both,false),undefined);
  assert.equal(m.consider(scan(),'pad',both,false),undefined);
  m.consider(scan([]),'pad',both,false);
  assert.equal(m.consider(scan(),'pad',both,false),pad);
});
test('guarded, ambiguous, unverified and virtual inputs cannot start mapping',()=>{
  for(const devices of [[{...pad,origin:'unknown'}],[{...pad,name:'HIDMaestro XInput Companion'}],[{...pad,open_error:'unavailable'}],[pad,{...pad,path:'other'}]]){
    assert.equal(new MappingArrivals().consider(scan(devices),'',both,false),undefined);
  }
  const m=new MappingArrivals();
  assert.equal(m.consider(scan(),'pad',both,true),undefined);
  assert.equal(m.consider(scan(),'pad',both,false),undefined);
});
test('observation reconnect triggers once, active mapping reconnect does not double start',()=>{
  for(const next of ['observing','running']){
    const m=new MappingArrivals();
    m.consider(scan(),'pad',{},false);
    m.consider(scan([],'waiting'),'pad',both,false);
    m.consider(scan([pad],'waiting'),'pad',both,false);
    assert.equal(m.consider(scan([pad],next),'pad',both,false),next==='observing'?pad:undefined);
    assert.equal(m.consider(scan(),'pad',both,false),undefined);
  }
});
