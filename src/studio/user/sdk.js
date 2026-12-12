// Executed inside QuickJS. Only JSON messages cross the VM boundary.
((grants,names,data) => {
  const channels = new Map(), texts = new Map(), drawings = new Map();
  let previous=null, frame={}, dirty=false, logs=[];
  const requireGrant=key=>{if(!grants.includes(key))throw Error('Permission required: '+key)};
  const subscribe=key=>fn=>{
    if(typeof fn!=='function')throw Error('Expected callback');
    if(!channels.has(key))channels.set(key,new Set());
    const group=channels.get(key);
    group.add(fn);
    return ()=>group.delete(fn);
  };
  const emit=(key,value)=>channels.get(key)?.forEach(fn=>fn(value));
  const listen=(permission,key)=>fn=>{requireGrant(permission);return subscribe(key)(fn)};
  const store=Object.assign(Object.create(null),data);
  const log=level=>(...args)=>{if(logs.length<20)logs.push(level+' '+args.map(String).join(' ').slice(0,2048))};
  globalThis.console={log:log('INFO'),warn:log('WARN'),error:log('ERROR')};
  globalThis.MS={
    onFrame:subscribe('frame'),
    device:{current(){requireGrant('device.read');return frame.device??null},subscribe:listen('device.read','device')},
    input:{subscribe:listen('input.read','input'),onButtonDown:listen('input.read','down')},
    motion:{subscribe:listen('motion.read','motion')},
    storage:{
      get(key,fallback){requireGrant('storage.local');return Object.hasOwn(store,key)?store[key]:fallback},
      set(key,value){requireGrant('storage.local');store[key]=value;dirty=true},
      remove(key){requireGrant('storage.local');delete store[key];dirty=true},
    },
    ui:{text:(id,value)=>texts.set(id,String(value)),draw:(id,shapes)=>drawings.set(id,shapes),
      onClick:(id,fn)=>subscribe('click:'+id)(fn)}
  };
  function feed(next){
    frame=next;
    if(next.input){
      const {buttons,axes:a}=next.input;
      next.input.buttons=Object.fromEntries(names.map((key,i)=>[key,!!buttons[i]]));
      next.input.sticks={left:{x:a[0],y:a[1]},right:{x:a[2],y:a[3]}};
      next.input.triggers={left:a[4],right:a[5]};
      if(previous)names.forEach((button,i)=>{if(!previous[i]&&buttons[i])emit('down',{button})});
      previous=buttons;
    }else previous=null;
    for(const k of ['device','input','motion'])if(k in next)emit(k,next[k]);
    emit('frame',next);
  }
  globalThis.__update=(event)=>{
    if(event.kind==='frame')feed(event.value);
    if(event.kind==='click')emit('click:'+event.id);
    const result=JSON.stringify({texts:[...texts],drawings:[...drawings],logs,storage:dirty?store:undefined});
    logs=[];texts.clear();drawings.clear();dirty=false;
    return result;
  };
})
