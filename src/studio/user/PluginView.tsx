import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {buttonNames} from '../../types';
import {CopyAI,diagnosis} from '../AIHelp';
import type {Grant,Project,UserItem,UserManager} from './api';
import {command,grants} from './api';
import {mount} from './surface';
import {developmentPrompt} from './Workspace';
import PluginWorker from './plugin.worker?worker&inline';
import s from '../SettingsPage.module.css';
import u from './user.module.css';

function simulate(permissions:Grant[]){
  const t=performance.now()/1000, a=t*.9;
  return {
    ...(permissions.includes('device.read')&&{device:{name:'MS Simulator',gyro:true,accelerometer:true,touchpads:0,buttons:buttonNames}}),
    ...(permissions.includes('input.read')&&{input:{buttons:buttonNames.map((_,i)=>i===Math.floor(t*2)%6&&t*2%1<.55),
      axes:[Math.sin(a),Math.cos(a),Math.cos(t*2)*.7,Math.sin(t*3)*.8,0,.5],touches:[]}}),
    ...(permissions.includes('motion.read')&&{motion:{gyro:[40*Math.cos(t),0,0],accel:[0,0,-1],orientation:[Math.sin(.5*Math.sin(t)),0,0,Math.cos(.5*Math.sin(t))]}})
  };
}

export function PluginView({item,manager}:{item:UserItem;manager:UserManager}){
  const host=useRef<HTMLDivElement>(null);
  const [mock,simulateInput]=useState(!!item.directory);
  const [automatic,auto]=useState(true);
  const [revision,restart]=useState(0);
  const [stopped,stop]=useState(false);
  const [error,fail]=useState('');
  const [logs,setLogs]=useState<string[]>([]);
  const [frame,show]=useState<unknown>();
  const [stats,report]=useState({fps:0,ms:0});
  const {name,id,permissions}=item.manifest;
  const dev=!!item.directory&&manager.developer;
  const refresh=manager.refresh;
  const log=(value:string)=>setLogs(lines=>[...lines.slice(-99),value]);
  useEffect(()=>{
    if(!dev||!automatic||stopped)return;
    let busy=false,closed=false;
    const timer=setInterval(async()=>{
      if(busy||document.hidden)return;
      busy=true;
      try{
        if(await command('reload',id)&&!closed){log('↻ main.js');await refresh()}
      }catch(e){if(!closed){auto(false);log(String(e));fail(String(e))}}
      finally{busy=false}
    },1250);
    return ()=>{closed=true;clearInterval(timer)};
  },[id,dev,automatic,refresh,stopped]);

  useEffect(()=>{
    if(stopped)return;
    const target=host.current!;
    let closed=false,worker:Worker|undefined,writeTimer=0,timer=0,deadline=0;
    let dirty:unknown;
    fail('');show(undefined);report({fps:0,ms:0});
    function flush(){
      clearTimeout(writeTimer);writeTimer=0;
      if(dirty&&!mock){
        void command('storage',id,{digest:item.digest,data:dirty}).catch(e=>{if(!closed)abort(e)});
        dirty=undefined;
      }
    }
    function cleanup(){
      closed=true;worker?.terminate();clearTimeout(deadline);clearTimeout(timer);flush();
      target.shadowRoot?.replaceChildren();
    }
    function abort(e:unknown){
      if(closed)return;
      cleanup();fail(String(e));log(String(e));
    }
    async function start(){
      const project=await command<Project>('open',id);
      if(closed)return;
      if(project.digest!==item.digest){await refresh();return}
      const {html,css,js}=project.package;
      const clicks:string[]=[];
      const render=mount(target,html,css,key=>{if(clicks.length<8)clicks.push(key)});
      const w=worker=new PluginWorker();
      w.onerror=e=>abort(e.message||'Plugin worker failed');
      let since=performance.now(),count=0,cost=0,last=0;
      function send(data:unknown){
        last=performance.now();
        deadline=window.setTimeout(()=>abort('Plugin did not respond'),count===0?8000:2000);
        w.postMessage(data);
      }
      async function tick(){
        if(closed)return;
        if(document.hidden){timer=window.setTimeout(tick,250);return}
        if(clicks.length){send({kind:'click',id:clicks.shift()});return}
        try{
          const value=mock?simulate(permissions):permissions.some(p=>p.endsWith('.read'))?
            await invoke('user_plugin_sample',{id}):{};
          if(closed)return;
          if(!value){timer=window.setTimeout(tick,50);return}
          if(count===0)show(value);
          send({kind:'frame',value});
        }catch(e){abort(e)}
      }
      w.onmessage=({data})=>{
        if(closed)return;
        clearTimeout(deadline);
        try{
          if(data.error)throw Error(data.error);
          const output=data.output;
          render(output);
          if(Array.isArray(output.logs)&&output.logs.length)log(output.logs.slice(0,20).join('\n'));
          if(!mock&&output.storage!==undefined){
            if(!permissions.includes('storage.local'))throw Error('Storage permission denied');
            dirty=output.storage;
            if(!writeTimer)writeTimer=window.setTimeout(flush,500);
          }
          count++;cost+=data.cost;
          const now=performance.now();
          if(now-since>=1000){
            report({fps:Math.round(1000*count/(now-since)),ms:cost/count});
            count=0;cost=0;since=now;
          }
          timer=window.setTimeout(tick,Math.max(1,33-(now-last)));
        }catch(e){abort(e)}
      };
      send({kind:'start',js,options:[permissions,buttonNames,mock?{}:project.storage]});
    }
    void start().catch(abort);
    return cleanup;
  },[id,item.digest,revision,mock,stopped,refresh]);

  const reload=async()=>{
    try{if(dev&&await command('reload',id))await refresh();restart(v=>v+1);stop(false)}
    catch(e){fail(String(e));log(String(e))}
  };
  return <div className={s.page}>
    <section className={s.section}>
      <div className={u.tools}>
        <h2 translate="no">{name}</h2>
        <div className={u.row}>
          <label><input type="checkbox" checked={mock} onChange={e=>simulateInput(e.target.checked)}/>模拟手柄</label>
          {dev&&<label><input type="checkbox" checked={automatic} onChange={e=>auto(e.target.checked)}/>自动热刷新</label>}
          <button className="secondary-btn" onClick={()=>void reload()}>重新加载</button>
          <button className="secondary-btn" onClick={()=>stop(!stopped)}>{stopped?'启动插件':'停止插件'}</button>
        </div>
      </div>
      <p>{mock?'模拟数据仅用于预览，不写入插件存储。':'真实数据来自当前观察或映射会话。没有输入时，请先在设备输入中开始观察。'}</p>
      {error&&<div className={s.error} role="alert" translate="no">{error}</div>}
      <div ref={host} className={u.stage} translate="no" hidden={stopped}/>
      <div className={u.tools}>
        <span translate="no">{stats.fps} FPS · {stats.ms.toFixed(2)} ms · SDK 1</span>
        <span>{permissions.map(p=>grants[p]).join(' · ')}</span>
      </div>
    </section>
    <section className={s.section}>
      <div className={u.tools}><h2>插件调试</h2>
        <div className={u.row}>
          {dev&&<CopyAI prompt={developmentPrompt(item.directory)}/>}
          <CopyAI label="复制 AI 诊断提示词" prompt={diagnosis('Motion Studio Plugin SDK 1',{manifest:item.manifest,mock,stats})} logs={logs.join('\n')}/>
        </div>
      </div>
      <details className={u.details}><summary>实时数据查看器</summary><pre translate="no">{JSON.stringify(frame,null,2)}</pre></details>
      <details className={u.details} open={!!error}><summary>插件日志</summary><pre translate="no">{logs.join('\n')||'—'}</pre></details>
    </section>
  </div>
}
