import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const source=name=>readFileSync('plugin-sdk/'+name+'.js','utf8');
const {outputFiles}=await build({
  stdin:{resolveDir:process.cwd(),contents:`
    export {runtime} from './src/studio/user/vm';
    export * from './src/studio/filter-package';`},
  platform:'node',format:'cjs',bundle:true,write:false,packages:'external',
  plugins:[{name:'raw-sdk',setup(build){
    build.onLoad({filter:/sdk\.js$/},args=>({loader:'text',contents:readFileSync(args.path,'utf8')}));
  }}]
});
// Only the trusted host adapter is bundled here. All guest code runs in QuickJS.
const host={exports:{}};
new Function('module','require',outputFiles[0].text)(host,createRequire(import.meta.url));
const {runtime,parseFilter,instantiate,exportFilter}=host.exports;
async function start(t,script,permissions=[],store={}){
  const vm=await runtime();
  t.after(()=>vm.dispose());
  vm.start(script,[permissions,['south','east'],store]);
  return vm;
}
const tick=(vm,value)=>vm.send({kind:'frame',value});
const input=down=>({input:{axes:[0,1,0,-1,.5,.5],buttons:[down,false]}});
test('QuickJS has no browser or native bridge and enforces grant checks',async t=>{
  const vm=await start(t,`
    console.log(typeof window,typeof fetch,typeof __TAURI_INTERNALS__,typeof require,typeof process,typeof postMessage);
    for (const fn of [MS.device.current,MS.input.subscribe,MS.motion.subscribe,MS.storage.get]){
      try{fn()}catch(e){console.warn(e.message)}
    }
  `);
  const {logs}=vm.send({kind:'init'});
  assert.equal(logs[0],'INFO '+Array(6).fill('undefined').join(' '));
  assert.equal(logs.filter(line=>line.includes('Permission required')).length,4);
});
test('button counter persists true press edges and restores its private state',async t=>{
  const vm=await start(t,source('counter'),['input.read','storage.local'],{counts:{east:4}});
  assert.equal(tick(vm,input(true)).storage,undefined);
  tick(vm,input(false));
  assert.deepEqual(tick(vm,input(true)).storage.counts,{east:4,south:1});
  assert.equal(tick(vm,input(true)).storage,undefined);
  tick(vm,{input:null});
  assert.equal(tick(vm,input(true)).storage,undefined);
  assert.deepEqual(vm.send({kind:'click',id:'reset'}).storage,{});
});
test('both stick and orientation examples handle data loss and redraw',async t=>{
  const vm=await start(t,source('sticks'),['input.read','device.read']);
  tick(vm,{device:null,input:null});
  const sticks=tick(vm,{device:{name:'Example'},...input(false)});
  assert.equal(sticks.drawings[0][1].length,6);
  assert.deepEqual(sticks.texts[0],['title','Example']);
  const motion=await start(t,source('attitude'),['motion.read']);
  assert.deepEqual(tick(motion,{motion:null}).drawings,[['plot',[]]]);
  assert.equal(tick(motion,{motion:{orientation:[0,0,0,1],gyro:[0,1,2]}}).drawings[0][1].length,4);
});
test('stuck callbacks and oversized guest messages are stopped',async t=>{
  const loop=await start(t,'MS.onFrame(()=>{while(true){}})');
  assert.throws(()=>tick(loop,{}),/interrupted/);
  const flood=await start(t,"MS.ui.text('label','x'.repeat(140000))");
  assert.throws(()=>tick(flood,{}),/Frame too large/);
});
const gain={format:'msfilter-v1',api_version:1,name:'Gain',stage:'before_builtin',version:'1.1.0',
  params:{gain:1},ranges:{gain:{min:0,max:2,step:0.01}},requires_accel:false,
  source:'fn process(sample, params) { [sample.x * params.gain, sample.y * params.gain, sample.z] }'};
test('filter packages round trip without trusting ids, activation or shared references',()=>{
  const pkg=parseFilter({...gain,id:'existing',enabled:true});
  const a=instantiate(pkg),b=instantiate(pkg);
  assert.notEqual(a.id,b.id);
  assert.notEqual(a.id,'existing');
  assert.equal(a.enabled,false);
  assert.deepEqual(exportFilter(a,[pkg]),gain);
  a.params.gain=0.5;
  assert.equal(b.params.gain,1);
  assert.equal(pkg.params.gain,1);
});
test('reject unsupported versions, stages, oversized code and invalid parameters',()=>{
  for(const patch of [{format:'ms-user-v1'},{api_version:2},{stage:'output'},{source:'x'.repeat(32769)},
    {params:{gain:Infinity}},{ranges:{gain:{min:0,max:2,step:0}}},{params:JSON.parse('{"__proto__":1}')}]){
    assert.throws(()=>parseFilter({...gain,...patch}));
  }
});
