import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const {outputFiles} = await build({
  stdin: {
    contents: "export * from './src/studio/curve-viewport'; export {sampleMonotoneBezier,samplePiecewiseCurve} from './src/response-curve';",
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const {entireCurve, maxZoom, zoomAt, panBy, project, unproject, inView, reveal, pointerFraction,
  hoverAnchor, gapMidpoint, sampleMonotoneBezier, samplePiecewiseCurve} =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const near = (value, expected) => assert.ok(Math.abs(value-expected)<1e-8, value+' vs '+expected);

test('zoom at the pointer preserves an off-center input and output, including after panning', () => {
  const cursor = pointerFraction({left:15, bottom:230, width:400, height:200}, 135, 80);
  assert.deepEqual(cursor, [.3,.75]);
  const panned = panBy(zoomAt(entireCurve, 2, [.5,.5]), -.12, .22);
  const before = unproject(panned, ...cursor);
  const view = zoomAt(panned, 8, cursor);
  const after = project(view, ...before);
  near(after[0],cursor[0]);
  near(after[1],cursor[1]);
  const back = unproject(view, ...after);
  near(back[0],before[0]);
  near(back[1],before[1]);
  assert.deepEqual(entireCurve, {x:0,y:0,zoom:1});
});

test('pan and zoom stay within both axes, including the corners and reset', () => {
  const view = zoomAt(entireCurve, 100, [0,1]);
  assert.equal(view.zoom, maxZoom);
  assert.equal(maxZoom, 32);
  const limit = 1-1/maxZoom;
  assert.equal(view.x,0);
  assert.equal(view.y,limit);
  assert.deepEqual(panBy(view,-1,1), {x:1/maxZoom,y:limit-1/maxZoom,zoom:maxZoom});
  assert.deepEqual(panBy(view,-maxZoom,maxZoom), {x:limit,y:0,zoom:maxZoom});
  assert.deepEqual(panBy(view,10,-10), view);
  assert.equal(zoomAt(view,.1,[.1,.8]),entireCurve);
  assert.equal(panBy(entireCurve,1,1),entireCurve);
});

test('revealing a selection only moves the viewport when needed', () => {
  const view = zoomAt(entireCurve, 4, [.5,.5]);
  assert.equal(reveal(view,.6,.5), view);
  assert.equal(inView(project(view,.11,.99)),false);
  const next = reveal(view,.11,.99);
  assert.equal(inView(project(next,.11,.99)),true);
  assert.equal(next.zoom,4);
  assert.deepEqual(project(next,0,1),[0,1]);
});

test('hover chooses the nearest visible anchor in screen pixels at any magnification', () => {
  const anchors = [[.5,.5],[.505,.505]];
  assert.equal(hoverAnchor(entireCurve,anchors,[.504,.504],400,200), anchors[1]);
  const view = zoomAt(entireCurve, 4, [.5,.5]);
  assert.equal(hoverAnchor(view,anchors,[.5001,.501],400,200), anchors[0]);
  assert.equal(hoverAnchor(view,anchors,[.519,.52],400,200), anchors[1]);
  assert.equal(hoverAnchor(view,anchors,[.55,.52],400,200), undefined);
  assert.equal(hoverAnchor(view,[[.3749,.5]],[0,.5],400,200),undefined);
});

test('the add button finds a gap inside the zoomed interval and supports flat tails', () => {
  const view = zoomAt(entireCurve,4,[.5,.5]);
  near(gapMidpoint(view,[0,.2,.4,.45,.5,.9,1]), .5625);
  near(gapMidpoint(view,[0,20,30],200), 100);
  near(gapMidpoint(entireCurve,[0,.1,.3,1]), .65);
  near(gapMidpoint(view,[0,.5,1]),.4375);
});

test('a hover samples the plotted function at its input even on a descending or flat segment', () => {
  const curve = [[0,1],[1/6,1],[1/3,1],[.5,.5],[2/3,.5],[5/6,.5],[1,.5]];
  const view = zoomAt(entireCurve,4,[.25,.9375]);
  const [x] = unproject(view,.25,.15);
  const y = sampleMonotoneBezier(curve,x);
  near(x,.25);
  near(y,.9375);
  near(project(view,x,y)[1],.9375);
  near(sampleMonotoneBezier(curve,.73),.5);
  near(samplePiecewiseCurve([[0,0,2],[.5,.5],[1,1]],x),.125);
});
