// Normalized coordinates use the chart's bottom left as the origin. Zoom and
// pan are purely visual, independent of the curve's units and saved points.
export type CurveView={x:number;y:number;zoom:number};
export type Fraction=readonly [number,number];
export const entireCurve:CurveView={x:0,y:0,zoom:1};
export const maxZoom=32;

function boundedView(x:number,y:number,zoom:number):CurveView {
  if(zoom===1)return entireCurve;
  const limit=1-1/zoom;
  return {x:Math.max(0,Math.min(limit,x)),y:Math.max(0,Math.min(limit,y)),zoom};
}

export function zoomAt(view:CurveView,level:number,[fx,fy]:Fraction):CurveView {
  const zoom=Math.max(1,Math.min(maxZoom,level));
  const shift=1/view.zoom-1/zoom;
  return boundedView(view.x+fx*shift,view.y+fy*shift,zoom);
}

export function panBy(view:CurveView,dx:number,dy:number):CurveView {
  return boundedView(view.x-dx/view.zoom,view.y-dy/view.zoom,view.zoom);
}

export function project(view:CurveView,x:number,y:number):Fraction {
  return [(x-view.x)*view.zoom,(y-view.y)*view.zoom];
}

export function unproject(view:CurveView,x:number,y:number):Fraction {
  return [view.x+x/view.zoom,view.y+y/view.zoom];
}

export function inView([x,y]:Fraction) {
  return x>=-1e-9&&x<=1+1e-9&&y>=-1e-9&&y<=1+1e-9;
}

export function reveal(view:CurveView,x:number,y:number):CurveView {
  return inView(project(view,x,y))?view:boundedView(x-0.5/view.zoom,y-0.5/view.zoom,view.zoom);
}

export function pointerFraction(rect:DOMRect,x:number,y:number):Fraction {
  return [(x-rect.left)/rect.width,(rect.bottom-y)/rect.height];
}

// Use a screen-space radius so zooming separates nearby anchors. Tangent
// handles are not on the response curve and must not be used as samples.
export function hoverAnchor(view:CurveView, anchors:readonly Fraction[], cursor:Fraction, width:number, height:number) {
  let closest:Fraction|undefined;
  let distance=6**2;
  for(const anchor of anchors) {
    const p=project(view,...anchor);
    if(!inView(p))continue;
    const d=((p[0]-cursor[0])*width)**2+((p[1]-cursor[1])*height)**2;
    if(d<distance){distance=d;closest=anchor;}
  }
  return closest;
}

// Add to the widest part of the current X window, including constant tails.
export function gapMidpoint(view:CurveView, inputs:readonly number[], maxX=1) {
  const end=(view.x+1/view.zoom)*maxX;
  let left=view.x*maxX, midpoint=left, gap=0;
  for(const right of [...inputs,end]) {
    if(right<=left)continue;
    const span=Math.min(right,end)-left;
    if(span>gap){gap=span;midpoint=left+span/2;}
    if(right>=end)break;
    left=right;
  }
  return midpoint;
}
