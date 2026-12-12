// Create the same plain user packages as the in-app developer tools.
// They can be installed from My plugins without enabling developer mode.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
const out=resolve('artifacts','sdk-examples');
mkdirSync(out,{recursive:true});
const read=name=>readFileSync(resolve('plugin-sdk',name),'utf8');
for(const [id,name,permissions] of [
  ['sticks','Stick trails',['input.read','device.read']],
  ['counter','Button counter',['input.read','storage.local']],
  ['attitude','Motion scope',['motion.read']],
]){
  const manifest={id:'example.'+id,name,version:'1.0.0',author:'Motion Studio SDK',description:'SDK 1 example',
    sdkVersion:1,entry:'index.html',permissions};
  const pkg={format:'ms-user-v1',manifest,html:read('index.html'),css:read('style.css'),js:read(id+'.js')};
  writeFileSync(resolve(out,id+'.msplugin'),JSON.stringify(pkg));
}
const filter={format:'msfilter-v1',api_version:1,name:'EMA',version:'1.0.0',stage:'before_builtin',
  requires_accel:false,params:{tau_ms:12},ranges:{tau_ms:{min:0,max:100,step:0.5}},
  source:readFileSync('examples/filters/ema.rhai','utf8')};
writeFileSync(resolve(out,'ema.msfilter'),JSON.stringify(filter,null,2));
console.log(out);
