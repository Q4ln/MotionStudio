interface MSDevice { name:string; gyro:boolean; accelerometer:boolean; touchpads:number; buttons:string[] }
interface MSInput { buttons:Record<string,boolean>; sticks:{left:{x:number;y:number};right:{x:number;y:number}}; triggers:{left:number;right:number}; axes:number[]; touches:unknown }
type XYZ=[number,number,number];
interface MSMotion { gyro:XYZ; accel:XYZ|null; orientation:[number,number,number,number]|null }
interface MSFrame { device?:MSDevice|null; input?:MSInput|null; motion?:MSMotion|null }
type Shape=['line',number,number,number,number,string,number?]|['circle',number,number,number,string]|['rect',number,number,number,number,string]|['text',number,number,string,string,number?];
type Subscribe<T>=(fn:(data:T)=>void)=>()=>void;
declare const MS:{
  onFrame:Subscribe<MSFrame>;
  device:{current():MSDevice|null; subscribe:Subscribe<MSDevice|null>};
  input:{subscribe:Subscribe<MSInput|null>;onButtonDown:Subscribe<{button:string}>};
  motion:{subscribe:Subscribe<MSMotion|null>};
  storage:{get<T>(key:string,fallback?:T):T|undefined;set(key:string,value:unknown):void;remove(key:string):void};
  ui:{text(id:string,value:unknown):void;onClick(id:string,fn:()=>void):()=>void;draw(id:string,shapes:Shape[]):void};
};
