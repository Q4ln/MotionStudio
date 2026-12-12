// Only registered first-party entry points are packaged. React and localization
// come from the running host so updating a translation doesn't invalidate plugins.
import {build} from 'vite';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';

const registry=JSON.parse(readFileSync('src/plugins.json','utf8'));
const globals={
  react:'MSHost.react','@motion-i18n/jsx-runtime':'MSHost.jsx',
  '../i18n':'MSHost.i18n','./i18n':'MSHost.i18n','./Lab.module.css':'MSHost.lab',
};
const dir=resolve('target/ms-plugins');
mkdirSync(dir,{recursive:true});
// Cargo watches the catalog. Rebuilding identical packages for tests should not
// invalidate a running native build or restart the development host.
function writeChanged(name,text){
  const path=resolve(dir,name);
  if(!existsSync(path)||readFileSync(path,'utf8')!==text)writeFileSync(path,text);
}
const catalog={};
for(const [id,{entry,global,version,api,minHost,maxHost,notes}] of Object.entries(registry)){
  if(!/^[a-z][a-z0-9-]{0,39}$/.test(id)||!/^MS\w+$/.test(global)||!/^\d+\.\d+\.\d+$/.test(version))throw Error('Invalid plugin '+id);
  const result=await build({
    configFile:false,publicDir:false,esbuild:{jsx:'automatic',jsxImportSource:'@motion-i18n'},
    build:{write:false,target:'es2022',minify:'esbuild',lib:{entry,name:global,formats:['iife']},
      rollupOptions:{external:Object.keys(globals),output:{globals:path=>globals[path]??(path.endsWith('Lab.module.css')?'MSHost.lab':'MSHost.i18n'),inlineDynamicImports:true}}},
  });
  const [output]=Array.isArray(result)?result:[result];
  const chunks=output.output.filter(file=>file.type==='chunk');
  const assets=output.output.filter(file=>file.type==='asset');
  if(chunks.length!==1||assets.some(file=>!file.fileName.endsWith('.css')))throw Error('Expected one plugin module and optional CSS');
  let code=chunks[0].code.replace('var '+global+'=','window.'+global+'=');
  // Keep the module and its CSS under the same digest and signature.
  if(assets.length){
    const styles=assets.map(file=>Buffer.from(file.source).toString('utf8')).join('\n');
    code+='\nwindow.'+global+'.styles='+JSON.stringify(styles)+';\n';
  }
  if(!code.startsWith('window.'+global+'='))throw Error('Missing plugin entry');
  const manifest=JSON.stringify({format:'msplugin-v1',id,version,api,minHost,maxHost,notes,
    size:Buffer.byteLength(code),sha256:createHash('sha256').update(code).digest('hex')});
  catalog[id]=JSON.parse(manifest);
  writeChanged(id+'.msplugin',JSON.stringify({manifest,code}));
}
writeChanged('catalog.json',JSON.stringify(catalog));
