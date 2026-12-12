import {newQuickJSWASMModuleFromVariant} from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import sdk from './sdk.js?raw';

export async function runtime(){
  const module=await newQuickJSWASMModuleFromVariant(variant);
  const vm=module.newContext();
  let end=0;
  vm.runtime.setMemoryLimit(16*1024*1024);
  vm.runtime.setMaxStackSize(256*1024);
  vm.runtime.setInterruptHandler(()=>performance.now()>end);
  function run(code:string,filename:string,read=false){
    const result=vm.evalCode(code,filename);
    if(result.error){
      const error=result.error;
      try{
        const reason=vm.dump(error);
        throw Error(typeof reason==='string'?reason:String(reason?.message??'Script failed')+' '+String(reason?.stack??''));
      }finally{error.dispose()}
    }
    try{
      if(!read)return;
      if(vm.typeof(result.value)!=='string')throw Error('Invalid SDK reply');
      const value=vm.getString(result.value);
      if(value.length>128*1024)throw Error('Frame too large');
      return JSON.parse(value);
    }finally{result.value.dispose()}
  }
  return {
    start(js:string,options:unknown[]){
      end=performance.now()+250;
      run(sdk+'(...'+JSON.stringify(options)+')','ms-sdk.js');
      run(js,'main.js');
    },
    send(event:unknown){
      end=performance.now()+30;
      return run('__update('+JSON.stringify(event)+')','ms-frame.js',true);
    },
    dispose:()=>vm.dispose()
  };
}
