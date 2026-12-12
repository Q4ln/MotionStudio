import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
async function load(path) {
  const result=await build({entryPoints:[path],bundle:true,write:false,platform:'node',format:'esm'});
  return import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const {gameTuning,withGame}=await load('src/game-tuning.ts');
const {extract,applyFeel,allGroups,planSync,linkTo,unpackPreset}=await load('src/feel.ts');
const {createRange}=await load('src/studio/range.ts');
const profile=()=>({
  name:'Game',gyro:{sensitivity:1,vertical_ratio:1,invert_y:false,output:'right_stick',
    motion:{space:'player',custom_filters:[{source:'local script'}],brake_strength:0.1,turns:[{degrees:30}]},
    counts_per_degree:44,activation:'south',right_stick_curve:{enabled:true},
    acceleration:{curve:'linear',points:[[0,0],[1,1]]},
    jsm_response:{right_unpower:2,mouse_x_axes:2,smooth_time_ms:12}},
  actions:[{input:'east'}],layers:[{settings:{gyro:{sensitivity:3}}}],
  input:{deadzone_left:0.2},stick_curves:{left:{mode:'slow'},right:{mode:'fast'}}
});
test('MSF1 round trip is confined to the six personal groups',()=>{
  const p=profile();
  const payload={version:1,name:'Lab',feel:extract(p)};
  assert.deepEqual(unpackPreset(JSON.stringify(payload),p).feel,payload.feel);
  payload.feel.aim.activation='east';
  assert.throws(()=>unpackPreset(JSON.stringify(payload),p));
  delete payload.feel.steady;
  assert.throws(()=>unpackPreset(JSON.stringify(payload),p));
});
test('game cards only replace calibration and the game response',()=>{
  const p=profile();
  const source=profile();
  source.gyro.counts_per_degree=65;
  source.gyro.stick_full_scale_dps=350;
  source.gyro.jsm_response.right_unpower=3;
  source.gyro.jsm_response.mouse_x_axes=5;
  source.gyro.sensitivity=6;
  const card={values:gameTuning(source)};
  const applied=withGame(p,card,false,true);
  assert.equal(applied.gyro.counts_per_degree,44);
  assert.equal(applied.gyro.stick_full_scale_dps,350);
  assert.equal(applied.gyro.jsm_response.right_unpower,3);
  assert.equal(applied.gyro.jsm_response.mouse_x_axes,2);
  assert.deepEqual(extract(applied),extract(p));
  assert.equal(withGame(p,card,true,false).gyro.counts_per_degree,65);
  assert.deepEqual(p,profile());
});
test('copy personal fields without importing hardware, game response, activation, scripts or layers',()=>{
  const source=profile(),target=profile();
  source.gyro.jsm_response={right_unpower:4};
  source.gyro.counts_per_degree=80;
  source.gyro.output='mouse';
  source.gyro.sensitivity=2;
  source.gyro.motion.custom_filters[0].source='untrusted';
  source.stick_curves.left.mode='linear';
  source.input.deadzone_left=0.3;
  source.actions=[];source.layers=[];
  const feel=extract(source);
  assert.ok(!JSON.stringify(feel).includes('untrusted'));
  const applied=applyFeel(target,feel,allGroups);
  const expected=profile();
  expected.gyro.sensitivity=2;
  expected.stick_curves.left.mode='linear';
  expected.gyro.jsm_response={right_unpower:2,cutoff_recovery_dps:0};
  assert.deepEqual(applied,expected);
  applied.gyro.acceleration.points[0][0]=9;
  assert.equal(source.gyro.acceleration.points[0][0],0);
  assert.deepEqual(target,profile());
});
test('sync skips local overrides even after a second update and only touches linked groups',()=>{
  const entry={id:'A',profile:profile()};
  const preset={id:'s',name:'Test',feel:extract(entry.profile)};
  const link=linkTo(preset,['aim','steady'],entry.profile);
  entry.profile.gyro.sensitivity=7;
  preset.feel.aim.sensitivity=3;
  preset.feel.steady['motion.brake_strength']=0.5;
  preset.feel.space['motion.space']='world';
  const {changes,local}=planSync(entry,link,preset);
  assert.deepEqual(changes,['steady']);
  assert.deepEqual(local,['aim']);
  entry.profile=applyFeel(entry.profile,preset.feel,changes);
  const after=linkTo(preset,link.parts,entry.profile,link,local);
  assert.equal(entry.profile.gyro.sensitivity,7);
  assert.equal(entry.profile.gyro.motion.space,'player');
  assert.equal(entry.profile.gyro.motion.brake_strength,0.5);
  preset.feel.aim.sensitivity=4;
  assert.deepEqual(planSync(entry,after,preset).changes,[]);
});
test('RT is scored at its captured angle once even when the camera moves before the next render',()=>{
  let draw,score;
  globalThis.requestAnimationFrame=f=>{draw=f;return 1};
  globalThis.cancelAnimationFrame=()=>{};
  globalThis.document={hidden:false};
  globalThis.devicePixelRatio=1;
  const context=new Proxy({createLinearGradient:()=>({addColorStop(){}})},{get:(obj,key)=>obj[key]??(()=>{})});
  const frames=[];
  let disposed=false;
  const range=createRange({getContext:()=>context,clientWidth:640,clientHeight:400},value=>score=value,{
    render(...frame){frames.push(frame)},dispose(){disposed=true}
  });
  range.reset('static');
  const view={token:1,degrees:[50,0],presses:1,confirmations:[[0,0]]};
  range.input(view);range.input(view);
  draw(150);
  assert.deepEqual(frames[0].slice(0,5),[640,400,90,50,0]);
  assert.equal(score.attempts,1);
  assert.equal(score.hits,1);
  range.input({token:2,degrees:[0,0],presses:0,confirmations:[]});
  draw(300);
  assert.equal(score.attempts,1);
  range.reset('track',1);
  for(let i=1;i<=12;i++)draw(300+i*110);
  assert.equal(score.finished,true);
  assert.equal(score.time,1);
  assert.ok(score.trace.length>=9);
  range.press();
  assert.equal(range.score().attempts,0);
  range.dispose();
  assert.equal(disposed,true);
});
