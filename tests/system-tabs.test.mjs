import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';

// Render the shell without mounting effects or opening a native WebView.
const {outputFiles}=await build({
  stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {renderToStaticMarkup} from 'react-dom/server';
    import {StudioShell} from './src/studio/StudioShell';
    import {pinnedPlugins} from './src/studio/plugin-manager';
    import {PluginsPage} from './src/studio/PluginsPage';
    import {SystemIntegration} from './src/studio/SystemIntegration';
    import {defaultStudioKeys} from './src/studio-keys';
    import {setLanguage} from './src/i18n';
    export function render(page,uiMode,language='zh-CN',items=[]){
      setLanguage(language);
      return renderToStaticMarkup(<StudioShell page={page} pinned={pinnedPlugins(items)} uiMode={uiMode} language={language}
        studioKeys={defaultStudioKeys} profiles={[]} games={[]} support={{}} stationaryCalibration={{}}>
        {page==='plugins'&&<PluginsPage manager={{items}}/>}
        {page==='integration'&&<SystemIntegration/>}
      </StudioShell>);
    }
  `},
  write:false,bundle:true,platform:'node',format:'cjs',jsx:'automatic',jsxImportSource:'@motion-i18n',
  alias:{'@motion-i18n':resolve('src/i18n-runtime')},define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'sdk-text',setup(build){
    build.onLoad({filter:/plugin-sdk[\\/].*\.(md|d\.ts)$/},()=>({contents:'',loader:'text'}));
  }}],
  loader:{'.module.css':'empty','.css':'empty','.png':'empty','.jpg':'empty'},
});
const module={exports:{}};
runInNewContext(outputFiles[0].text,{module,require:createRequire(import.meta.url),process,Buffer,TextEncoder,TextDecoder,
  setImmediate,clearImmediate,setTimeout,clearTimeout,window:{},document:{documentElement:{dataset:{}}}});
const {render}=module.exports;

for(const mode of ['simple','pro']){
  test(mode+' mode has one settings entry for all four sections and all registered plugins',()=>{
    for(const page of ['components','integration','plugins','settings','training','lab','filters','overlay']){
      const html=render(page,mode);
      const sidebar=html.match(/<nav\b.*?<\/nav>/s)[0];
      assert.equal(sidebar.match(/aria-label="系统设置"/g)?.length,1);
      assert.match(sidebar,/aria-current="page" aria-label="系统设置"/);
      assert.doesNotMatch(sidebar,/组件管理|系统集成|更新诊断|体感训练场|手柄实验室|悬浮显示/);
      const tab=['training','lab','filters','overlay'].includes(page)?'plugins':page;
      assert.equal(html.match(/role="tab"/g).length,4);
      assert.equal(html.match(/aria-selected="true"/g).length,1);
      assert.ok(html.includes('id="system-tab-'+tab+'" aria-selected="true"'));
      if(page==='integration')assert.doesNotMatch(html,/体感训练场|从文件安装/);
      if(page==='plugins')assert.match(html,/体感训练场.*从文件安装.*在线安装/s);
      if(page==='plugins')assert.match(html,/手柄实验室.*从文件安装.*在线安装.*悬浮显示与 OBS.*从文件安装.*在线安装/s);
      if(tab==='plugins'&&page!==tab)assert.match(html,/返回插件列表/);
    }
  });
}
test('plugins use translated labels and tabs stay off the main editor',()=>{
  assert.match(render('plugins','simple','en'),/System settings.*Plugins.*Install from file.*Controller Lab.*Overlay &amp; OBS/s);
  assert.doesNotMatch(render('games','pro'),/id="system-panel"/);
});

test('sidebar pin requires an installed, enabled, registered plugin in either mode',()=>{
  const item={id:'training',installed:true,enabled:true,compatible:true,pinned:true,current:{version:'1.0.0',size:5}};
  for(const mode of ['simple','pro']){
    const sidebar=status=>render('training',mode,'zh-CN',[status]).match(/<nav\b.*?<\/nav>/s)[0];
    const lab={...item,id:'lab'};
    const both=render('lab',mode,'zh-CN',[item,lab]).match(/<nav\b.*?<\/nav>/s)[0];
    assert.match(both,/aria-label="体感训练场".*aria-current="page" aria-label="手柄实验室"/s);
    assert.equal(both.match(/aria-current="page"/g).length,1);
    const paused=render('training',mode,'zh-CN',[item,{...lab,enabled:false}]).match(/<nav\b.*?<\/nav>/s)[0];
    assert.match(paused,/体感训练场/);
    assert.doesNotMatch(paused,/手柄实验室/);
    assert.match(sidebar(item),/aria-current="page" aria-label="体感训练场"/);
    assert.equal(sidebar(item).match(/aria-current="page"/g).length,1);
    for(const change of [{installed:false},{enabled:false},{pinned:false},{id:'unknown'}]){
      assert.doesNotMatch(sidebar({...item,...change}),/固定的插件/);
    }
    assert.match(render('plugins',mode,'zh-CN',[item]),/取消固定.*停用.*进入训练场/s);
    assert.match(render('plugins',mode,'zh-CN',[{...item,pinned:false}]),/固定到侧栏/);
  }
});

test('overlay appears only as an enabled plugin pin and has its own active entry',()=>{
  const items=['training','lab','overlay'].map(id=>({id,installed:true,enabled:true,pinned:true,compatible:true}));
  for(const mode of ['simple','pro']){
    const sidebar=()=>render('overlay',mode,'zh-CN',items).match(/<nav\b.*?<\/nav>/s)[0];
    assert.match(sidebar(),/aria-current="page" aria-label="悬浮显示与 OBS"/);
    assert.equal(sidebar().match(/aria-current="page"/g).length,1);
    items[2].enabled=false;
    assert.doesNotMatch(sidebar(),/悬浮显示/);
    assert.match(sidebar(),/体感训练场.*手柄实验室/s);
    items[2].enabled=true;
  }
});
