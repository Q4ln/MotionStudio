// Integration test for the Node signing tool and the actual Rust verifier.
// Never use release key material. The private test key exists only in tmp.
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readReleaseConfig} from '../scripts/release-artifacts.mjs';
import {signPlugins} from '../scripts/package-plugins.mjs';
const temp=mkdtempSync(join(tmpdir(),'ms-test-plugins-'));
try{
  for(const name of Object.keys(process.env))if(name.startsWith('TAURI_SIGNING_'))delete process.env[name];
  const key=join(temp,'test.key');
  const gen=spawnSync(process.execPath,['node_modules/@tauri-apps/cli/tauri.js','signer','generate','--ci','-w',key],{windowsHide:true,stdio:'ignore'});
  if(gen.status!==0)throw Error('Temporary signing key generation failed');
  process.env.TAURI_SIGNING_PRIVATE_KEY_PATH=key;
  const config=readReleaseConfig(process.cwd());
  config.publicKey=readFileSync(key+'.pub','utf8').trim();
  const descriptors=signPlugins(config,temp);
  const fixture=join(temp,'fixture.json');
  writeFileSync(fixture,JSON.stringify({descriptors,key:config.publicKey}));
  delete process.env.TAURI_SIGNING_PRIVATE_KEY_PATH;
  const result=spawnSync('cargo',['test','--locked','-p','motion-studio','--','--include-ignored','plugins::','user_plugins::tests','controller_overlay::tests','obs_overlay::tests::obs_reads_loopback','obs_overlay::tests::only_viewer','obs_overlay::tests::recording_only'],{
    env:{...process.env,MS_PLUGIN_TEST_FIXTURE:fixture},stdio:'inherit',windowsHide:true});
  if(result.status!==0)throw Error('Plugin verification tests failed');
}finally{
  rmSync(temp,{recursive:true,force:true,maxRetries:3});
}
