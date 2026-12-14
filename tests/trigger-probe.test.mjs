import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const {outputFiles}=await build({entryPoints:['src/studio/trigger-probe.ts'],write:false,format:'esm'});
const {observeTrigger}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
const sample=(initial,...values)=>values.reduce(observeTrigger,initial);

test('endpoint samples alone cannot hide settings without a manual test',()=>{
  assert.equal(sample('unknown',0,1,0,1,0),'unknown');
  assert.equal(sample('unknown',0,.24),'analog');
});

test('testing a held trigger waits for release and two full cycles',()=>{
  assert.equal(sample('release',1,1,0,1,1,0,0),'again');
  assert.equal(sample('release',1,0,.99,0,1,.01),'binary');
  assert.equal(sample('ready',undefined,NaN,-1,2,0),'ready');
});

test('partial travel supersedes an endpoint-only result',()=>{
  assert.equal(sample('binary',0,.36,1,0),'analog');
  assert.equal(sample('ready',1,0,.5,1,0),'analog');
});
