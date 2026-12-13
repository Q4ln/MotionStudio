import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';

const alphabet='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const part='['+alphabet+']{4}';
const route=new RegExp('^/(v1|s)/(MS-'+part+'-'+part+')$');
const max=512*1024;
const hash=s=>createHash('sha256').update(s).digest('hex');
function generate(){
  const id=Array.from(randomBytes(8),b=>alphabet[b&31]).join('');
  return 'MS-'+id.slice(0,4)+'-'+id.slice(4);
}

function valid(data){
  if(typeof data!=='string'||Buffer.byteLength(data)>max)return false;
  if(data.startsWith('{')){
    const f=JSON.parse(data);
    return Buffer.byteLength(data)<=262144&&f.format==='msfilter-v1'&&f.api_version===1&&
      typeof f.name==='string'&&typeof f.source==='string'&&Buffer.byteLength(f.source)<=32768;
  }
  const profile=data.startsWith('MS1.');
  if(!profile&&!data.startsWith('MSG1.'))return false;
  const encoded=data.slice(data.indexOf('.')+1);
  if(!/^[\w-]+$/.test(encoded))return false;
  const packed=Buffer.from(encoded,'base64url');
  const {buffer,engine}=inflateSync(packed,{maxOutputLength:profile?524288:8388608,info:true});
  if(engine.bytesWritten!==packed.length)return false;
  const text=new TextDecoder('utf8',{fatal:true}).decode(buffer);
  if(profile)return /^name\s*=/m.test(text)&&/^\[gyro\]/m.test(text);
  const bundle=JSON.parse(text);
  return typeof bundle.name==='string'&&Array.isArray(bundle.profiles)&&bundle.profiles.length>0&&
    bundle.profiles.every(p=>typeof p==='string'&&/^name\s*=/m.test(p)&&/^\[gyro\]/m.test(p));
}

export function serve(file,now=Date.now,proxy=false){
  const db=new DatabaseSync(file);
  db.exec(`PRAGMA secure_delete=ON;
    PRAGMA max_page_count=180000;
    CREATE TABLE IF NOT EXISTS shares(code TEXT PRIMARY KEY, expires INTEGER NOT NULL, owner TEXT UNIQUE, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS expiry ON shares(expires);`);
  const clean=()=>db.prepare('DELETE FROM shares WHERE expires<=?').run(now());
  clean();
  const timer=setInterval(clean,600000).unref();
  const buckets=new Map();
  function limited(ip,write){
    const minute=Math.floor(now()/60000);
    const id=ip+':'+write;
    if(buckets.size>4096)for(const [k,v] of buckets)if(v.minute!==minute)buckets.delete(k);
    if(!buckets.has(id)&&buckets.size>=8192)return true;
    if(buckets.get(id)?.minute!==minute)buckets.set(id,{minute,n:0});
    return ++buckets.get(id).n>(write?10:100);
  }
  let uploads=0;
  const server=createServer({requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
    function send(status,obj,type='application/json'){
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'"});
      res.end(typeof obj==='string'?obj:JSON.stringify(obj));
    }
    try{
      if(req.url==='/health')return send(200,{ok:true});
      const ip=proxy?req.headers['x-real-ip']||req.socket.remoteAddress:req.socket.remoteAddress;
      if(limited(ip,req.method==='POST'))return send(429,{});
      if(req.method==='POST'&&req.url==='/v1'){
        if(req.headers['content-type']!=='application/json')return send(415,{});
        if(uploads>=8)return send(503,{});
        uploads++;
        try{
          const chunks=[];let n=0;
          for await(const chunk of req){
            if((n+=chunk.length)>max+4096)return send(413,{});
            chunks.push(chunk);
          }
          let data,days,token;
          try{
            ({data,days,token}=JSON.parse(Buffer.concat(chunks).toString()));
            if(![1,7,30,90].includes(days)||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)||!valid(data))return send(400,{});
          }catch{return send(400,{})}
          const owner=hash(token);
          const old=db.prepare('SELECT * FROM shares WHERE owner=?').get(owner);
          if(old&&old.expires>now()){
            if(old.data!==data)return send(409,{});
            return send(200,{code:old.code,expires:old.expires});
          }
          if(old)clean();
          if(db.prepare('SELECT count(*) AS n FROM shares').get().n>=50000)return send(503,{});
          const expires=now()+days*86400000;
          for(let i=0;i<5;i++){
            const code=generate();
            if(db.prepare('INSERT OR IGNORE INTO shares VALUES (?,?,?,?)').run(code,expires,owner,data).changes)
              return send(201,{code,expires});
          }
          return send(503,{});
        }finally{uploads--}
      }
      const match=route.exec(req.url);
      if(!match)return send(404,{});
      const [,kind,code]=match;
      const item=db.prepare('SELECT expires,data FROM shares WHERE code=? AND expires>?').get(code,now());
      if(!item)return send(404,{});
      if(req.method==='DELETE'&&kind==='v1'){
        const token=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
        if(!token||!db.prepare('DELETE FROM shares WHERE code=? AND owner=?').run(code,hash(token)).changes)return send(403,{});
        return send(200,{ok:true});
      }
      if(req.method!=='GET')return send(405,{});
      if(kind==='s')return send(200,'Motion Studio\n\n'+code+'\n\n请复制分享码，在 Motion Studio 的「导入配置」中选择「粘贴并预览」。\nCopy the code into Import configuration in Motion Studio.','text/plain');
      return send(200,{data:item.data,expires:item.expires});
    }catch{if(!res.headersSent)send(503,{})}
  });
  server.on('close',()=>{clearInterval(timer);db.close()});
  server.maxConnections=96;
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  serve('/data/shares.db',Date.now,true).listen(8080);
