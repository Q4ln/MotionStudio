import {runtime} from './vm';

// Never import the project as a browser module. Only Studio code runs in the
// worker, and the guest can return at most one bounded JSON result per tick.
const ready=runtime();
self.onmessage=async({data})=>{
  try{
    const vm=await ready;
    const start=performance.now();
    if(data.kind==='start')vm.start(data.js,data.options);
    const output=vm.send(data.kind==='start'?{kind:'init'}:data);
    self.postMessage({output,cost:performance.now()-start});
  }catch(e){self.postMessage({error:String(e).slice(0,4096)})}
};
