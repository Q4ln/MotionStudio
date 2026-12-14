import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const output=await build({entryPoints:['src/studio/performance.ts'],write:false,format:'esm',bundle:true});
const {sample,history,concerns}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].contents).toString('base64'));

test('HIDMaestro companions are excluded even if SDL sees a physical device',async()=>{
  const mod=await build({entryPoints:['src/controller-discovery.ts'],write:false,format:'esm',bundle:true});
  const {isInputDevice}=await import('data:text/javascript;base64,'+Buffer.from(mod.outputFiles[0].contents).toString('base64'));
  for(const origin of ['physical','unknown']){
    for(const name of ['HIDMaestro XInput Companion','hidmaestro'])assert.equal(isInputDevice({name,origin}),false);
    for(const name of ['Flydigi Apex 6','Xbox XInput Controller'])assert.equal(isInputDevice({name,origin}),true);
  }
});

test('no invented gyro or output readings during observation',()=>{
  const s={state:'observing',device:{gyro:false},stats:{gyro_hz:800,performance_window:{elapsed_ms:1000,poll_hz:997,events_hz:0,output_hz:30}}};
  assert.equal(sample(s).gyro,undefined);
  assert.equal(sample(s).input,0);
  assert.equal(sample(s).output,undefined);
  assert.equal(sample({...s,state:'waiting'}),null);
  assert.equal(sample({...s,state:'running',emitting:true}).output,30);
});
test('one minute history rejects repeated snapshots and resets when the clock restarts',()=>{
  let points=[];
  for(let i=1;i<74;i++)points=history(points,{time:1000*i});
  assert.equal(points.length,60);
  assert.equal(history(points,{time:73000}),points);
  assert.deepEqual(history(points,{time:10}),[{time:10}]);
});
test('health separates reported faults from missing telemetry',()=>{
  const s={stats:{},output_gamepad:{connected:false}};
  assert.deepEqual(concerns(s),[]);
  assert.equal(concerns({...s,emitting:true,visibility:{error:'missing'},stats:{capture:{stale_resyncs:2}}}).length,3);
  assert.equal(concerns({...s,light_error:true}).length,1);
});
