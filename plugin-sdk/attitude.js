let neutral = 0, roll = 0;
MS.ui.text('title', 'Motion • roll');
MS.ui.onClick('reset', () => neutral = roll);
MS.motion.subscribe(m => {
  if (!m?.orientation) {
    MS.ui.draw('plot', []);
    MS.ui.text('value', 'Waiting for orientation');
    return;
  }
  const [x,y,z,w] = m.orientation;
  roll = Math.atan2(2*(w*x+y*z), 1-2*(x*x+y*y));
  const a = roll-neutral, dx = 100*Math.cos(a), dy = 100*Math.sin(a);
  MS.ui.draw('plot', [
    ['circle', 300, 120, 112, '#203c59'], ['line',180,120,420,120,'#8199b3',1],
    ['line',300-dx,120-dy,300+dx,120+dy,'#61dabe',4], ['circle',300,120,6,'#ffffff']
  ]);
  MS.ui.text('value', (a*180/Math.PI).toFixed(1)+'°   /   '+m.gyro.map(v=>v.toFixed(1)).join('  ')+' °/s');
});
