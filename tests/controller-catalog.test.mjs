import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';

const bundle=await build({entryPoints:['src/controller-catalog.ts'],bundle:true,write:false,format:'esm',loader:{'.md':'text'}});
const {searchControllers}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const first=query=>searchControllers(query)[0];

test('the offline guide covers each linked model row and keeps distinct portal IDs',()=>{
  const source=readFileSync(new URL('../docs/chinese-controller-guide.md',import.meta.url),'utf8');
  const count=source.split(/\r?\n/).filter(line=>line.startsWith('|')&&line.includes('][')).length;
  const all=searchControllers('');
  assert.ok(count>=33);
  assert.equal(all.filter(g=>g.confidence!=='standard').length,count);
  assert.equal(new Set(all.map(g=>g.id)).size,all.length);
  for(const g of all){
    assert.ok(g.connections.length>0&&g.connections.every(c=>['usb','bluetooth','receiver'].includes(c)),g.name);
    for(const v of [g.name,g.mode,g.how,g.buttons,g.gyro]){
      assert.ok(v);assert.doesNotMatch(v,/\[|\]|\*\*|https?:/);
    }
  }
  assert.equal(searchControllers('黑武士3').length,2);
  assert.equal(first('天王星8K').id,'g8-天王星-8KG7-Pro-8K-PC');
});

test('Chinese names, mixed scripts, alternate names and grouped models resolve offline',()=>{
  for(const [a,b] of [['ＡＰＥＸ-６ＰＲＯ','飞智 八爪鱼 6'],['黑武士4','fLyDiGi Vader4'],
    ['盖世小鸡 天王星','G7PRO8K'],['8BitDo Pro3','八位堂Pro3'],['墨将彩虹3','Blitz2'],['kk3 PRO','谷粒KK3Pro']]){
    assert.ok(first(a),a);
    assert.equal(first(a).id,first(b)?.id,b);
  }
  assert.equal(searchControllers('九尾狐 8k').length,1);
  assert.equal(first('九尾狐 Pro 非 8K 版').id,first('九尾狐非8K').id);
  assert.equal(first('飞智APEX6').id,first('八爪鱼6').id);
  for(const g of searchControllers(''))assert.ok(searchControllers(g.name).some(item=>item.id===g.id),g.name);
  assert.deepEqual(searchControllers('牌子未知'),[]);
  assert.equal(first('DS5').id,'dualsense');
  assert.equal(first('ds4').id,'dualshock4');
  assert.equal(first('NS Pro').id,'switch-pro');
  assert.deepEqual(searchControllers('Xbox').map(g=>g.id),['xbox']);
});

test('transport guidance distinguishes troubleshooting, community advice and tested inputs',()=>{
  const g=first('3537:10B8');
  assert.deepEqual(g.connections,['receiver']);
  assert.equal(g.confidence,'community');
  assert.match(g.how,/Home \+ A.*黄灯.*3537:10B8/);
  assert.match(g.note,/固件.*无需重置/);
  assert.equal(first('九尾狐 8K').confidence,'tested');
  assert.equal(first('八爪鱼6').confidence,'driver');
  assert.match(first('八爪鱼6').note,/允许第三方应用接管映射/);
  assert.deepEqual(first('八爪鱼6').connections,['usb','receiver']);
  assert.deepEqual(first('八位堂Pro3').connections,['usb','bluetooth']);
  assert.deepEqual(first('Ultimate 2C').connections,['bluetooth']);
  assert.equal(first('光剑').confidence,'unverified');
  assert.match(first('光剑').note,/触摸板滑动/);
});

test('English covers all visible guide fields and keeps Chinese lookup IDs',()=>{
  const entries=searchControllers('','en');
  assert.deepEqual(entries.map(g=>g.id),searchControllers('').map(g=>g.id));
  for(const {name,mode,how,buttons,gyro,note} of entries){
    assert.doesNotMatch(name+mode+how+buttons+gyro+note,/[\u3400-\u9fff]/,name);
  }
  assert.match(searchControllers('天王星','en')[0].name,/GameSir/);
});
