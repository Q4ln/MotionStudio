// Build a separately distributable, self-verifying plugin. The signature on
// the manifest binds identity and compatibility to the exact script digest.
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {readPluginBuild,readReleaseConfig,verifyInstaller} from './release-artifacts.mjs';

export function signArtifact(config,file){
  const env={...process.env};
  if(env.TAURI_SIGNING_PRIVATE_KEY && existsSync(env.TAURI_SIGNING_PRIVATE_KEY)){
    env.TAURI_SIGNING_PRIVATE_KEY_PATH=resolve(env.TAURI_SIGNING_PRIVATE_KEY);
    delete env.TAURI_SIGNING_PRIVATE_KEY;
  }
  if(!env.TAURI_SIGNING_PRIVATE_KEY_PATH&&!env.TAURI_SIGNING_PRIVATE_KEY)throw Error('Missing signing key');
  env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD??='';
  const result=spawnSync(process.execPath,['node_modules/@tauri-apps/cli/tauri.js','signer','sign',
    '--app-version',config.version,file],{cwd:config.root,env,windowsHide:true,stdio:['ignore','ignore','inherit']});
  if(result.status!==0)throw Error('Signing failed for '+file);
  const signature=readFileSync(file+'.sig','utf8').trim();
  verifyInstaller(readFileSync(file),signature,config);
  return signature;
}

export function signPlugins(config,output){
  const temp=mkdtempSync(join(tmpdir(),'ms-plugin-sign-'));
  try {
    return config.plugins.map(plugin=>{
      const {manifest,code}=readPluginBuild(config.root,plugin);
      const signing={...config,version:plugin.version};
      const description=join(temp,plugin.id+'.json');
      writeFileSync(description,manifest,{flag:'wx'});
      const signature=signArtifact(signing,description);
      const file=join(output,plugin.file);
      writeFileSync(file,JSON.stringify({manifest,signature,code}),{flag:'wx'});
      signArtifact(signing,file);
      return {manifest,signature};
    });
  }finally{rmSync(temp,{recursive:true,force:true,maxRetries:3})}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
  const config=readReleaseConfig(root);
  const parent=join(root,'artifacts');
  mkdirSync(parent,{recursive:true});
  const output=mkdtempSync(join(parent,'plugins-v1-'));
  const plugins=signPlugins(config,output);
  writeFileSync(join(output,'plugins.json'),JSON.stringify({plugins},null,2)+'\n',{flag:'wx'});
  console.log('Signed plugins (local only): '+output);
}
