// The guest never gets a DOM reference. Recreate permitted elements only,
// in a shadow root, with no resource attributes, handlers or external CSS.
const allowed=new Set('div section header main footer h1 h2 h3 p span strong small label button output pre canvas br'.split(' '));
const properties=new Set('color background-color font-size font-weight text-align display gap padding margin border border-radius width height max-width flex-wrap align-items justify-content'.split(' '));
const ident=/^[A-Za-z][\w-]{0,63}$/;

function stylesheet(css:string){
  const rules:string[]=[];
  const source=css.replace(/\/\*[\s\S]*?\*\//g,'').trim();
  const pattern=/([.#]?[a-zA-Z][\w-]*)\s*\{([^{}]*)\}\s*/gy;
  while(pattern.lastIndex<source.length){
    const rule=pattern.exec(source);
    if(!rule||rules.length>100)throw Error('Invalid style.css selector');
    const declarations=rule[2].split(';').map(t=>t.trim()).filter(Boolean).map(pair=>{
      const [key,value,...extra]=pair.split(':').map(t=>t.trim());
      if(extra.length||!properties.has(key)||!value||!/^[-#.% a-zA-Z0-9]+$/.test(value)||value.length>80)
        throw Error('Unsupported CSS: '+key);
      return key+':'+value;
    });
    rules.push(rule[1]+'{'+declarations.join(';')+'}');
  }
  return rules.join('\n');
}
export function mount(host:HTMLElement,html:string,css:string,click:(id:string)=>void){
  const root=host.shadowRoot??host.attachShadow({mode:'open'});
  root.replaceChildren();
  const style=document.createElement('style');
  style.textContent='*{box-sizing:border-box}button{cursor:pointer;font:inherit}canvas{max-width:100%}'+stylesheet(css);
  const ids=new Map<string,HTMLElement>();
  const template=document.createElement('template');
  template.innerHTML=html;
  let elements=0,canvases=0;
  function copy(src:Node,container:Node,depth:number){
    for(const node of src.childNodes){
      if(node.nodeType===Node.TEXT_NODE){container.appendChild(document.createTextNode(node.textContent??''));continue}
      if(!(node instanceof Element))continue;
      const tag=node.localName;
      if(!allowed.has(tag)||depth>16||++elements>200)throw Error('Unsupported layout element: '+tag);
      const el=document.createElement(tag);
      const id=node.getAttribute('id');
      if(id){
        if(!ident.test(id)||ids.has(id))throw Error('Invalid or duplicate id: '+id);
        el.id=id;ids.set(id,el);
      }
      el.className=node.getAttribute('class')??'';
      if(el instanceof HTMLButtonElement){el.type='button';el.onclick=()=>click(el.id)}
      if(el instanceof HTMLCanvasElement){
        if(++canvases>4)throw Error('Too many canvases');
        el.width=Math.min(1024,Math.max(1,Number(node.getAttribute('width'))||300));
        el.height=Math.min(768,Math.max(1,Number(node.getAttribute('height'))||150));
      }
      container.appendChild(el);
      copy(node,el,depth+1);
    }
  }
  const fragment=document.createDocumentFragment();
  copy(template.content,fragment,0);
  root.append(style,fragment);
  return (reply:{texts:unknown[];drawings:unknown[]})=>{
    for(const row of reply.texts){
      if(!Array.isArray(row)||typeof row[1]!=='string')throw Error('Invalid text');
      const el=ids.get(row[0]);
      if(!el)throw Error('Unknown element: '+row[0]);
      el.textContent=row[1];
    }
    let count=0;
    for(const row of reply.drawings){
      if(!Array.isArray(row)||!Array.isArray(row[1]))throw Error('Invalid drawing');
      const canvas=ids.get(row[0]);
      if(!(canvas instanceof HTMLCanvasElement))throw Error('Unknown canvas: '+row[0]);
      const ctx=canvas.getContext('2d')!;
      ctx.clearRect(0,0,canvas.width,canvas.height);
      for(const args of row[1]){
        if(!Array.isArray(args)||++count>512)throw Error('Too many shapes');
        const [kind,x,y,a,b,c,d]=args;
        const color=kind==='circle'||kind==='text'?b:c;
        if(typeof color!=='string'||!/^#[a-fA-F0-9]{3,8}$/.test(color))throw Error('Expected hex color');
        ctx.fillStyle=color;ctx.strokeStyle=color;
        const numbers=[x,y,...(kind==='text'?[]:kind==='circle'?[a]:[a,b])];
        if(!numbers.every(n=>Number.isFinite(n)&&Math.abs(n)<8192))throw Error('Invalid coordinates');
        if(kind==='line'){
          ctx.lineWidth=Number.isFinite(d)?Math.min(64,d):1;
          ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(a,b);ctx.stroke();
        }else if(kind==='rect')ctx.fillRect(x,y,a,b);
        else if(kind==='circle'){ctx.beginPath();ctx.arc(x,y,a,0,Math.PI*2);ctx.fill()}
        else if(kind==='text'&&typeof a==='string'){
          ctx.font=(Number.isFinite(c)?Math.max(6,Math.min(72,c)):14)+'px sans-serif';ctx.fillText(a.slice(0,128),x,y);
        }else throw Error('Unsupported drawing command');
      }
    }
  };
}
