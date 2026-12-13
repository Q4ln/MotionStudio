import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {serve} from '../share-service/server.mjs';
const toml='schema_version = 1\nname = "MS synthetic"\n[gyro]\nenabled = false\n';
const pack=s=>deflateSync(s).toString('base64url');
const payloads=['MS1.'+pack(toml),'MSG1.'+pack(JSON.stringify({name:'synthetic',profiles:[toml],default_profile:0,use_game_rules:false,switching:null})),JSON.stringify({format:'msfilter-v1',api_version:1,name:'Synthetic',stage:'raw_gyro',version:'1.0.0',params:{},source:'fn process(s,p){[s.x,s.y,s.z]}'})];
async function setup(t){
  let clock=Date.now();
  if(process.env.MS_SHARE_SMOKE==='1')return {url:'https://ms-share-xxnaqnbp.sealosbja.site'};
  const server=serve(':memory:',()=>clock);
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(()=>server.close());
  return {url:'http://127.0.0.1:'+server.address().port,advance:()=>clock+=86400001};
}
const post=(url,data,token,days=1)=>fetch(url+'/v1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data,token,days})});
const revoke=(path,token)=>fetch(path,{method:'DELETE',headers:{Authorization:'Bearer '+token}});
for(const [i,data] of payloads.entries())test(['profile','game','filter'][i]+' create, reuse, fetch, revoke',async t=>{
 const {url}=await setup(t),token=randomBytes(32).toString('hex');
 const r=await post(url,data,token);
 assert.equal(r.status,201);
 const created=await r.json(),path=url+'/v1/'+created.code;
 try{
   assert.match(created.code,/^MS-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
   assert.deepEqual(await (await post(url,data,token)).json(),created);
   assert.deepEqual(await (await fetch(path)).json(),{data,expires:created.expires});
   assert.ok((await (await fetch(url+'/s/'+created.code)).text()).includes(created.code));
   assert.equal((await revoke(path,'0'.repeat(64))).status,403);
 }finally{assert.equal((await revoke(path,token)).status,200)}
 assert.equal((await fetch(path)).status,404);
});
if(process.env.MS_SHARE_SMOKE!=='1')test('expiration, rate limit and malformed data',async t=>{
 const {url,advance}=await setup(t),token=randomBytes(32).toString('hex');
 const {code}=await (await post(url,payloads[0],token)).json();
 advance();
 assert.equal((await fetch(url+'/v1/'+code)).status,404);
 assert.equal((await post(url,payloads[0],token,0)).status,400);
 for(let i=0;i<9;i++)assert.equal((await post(url,'MS1.invalid',token)).status,400);
 assert.equal((await post(url,payloads[0],token)).status,429);
});
