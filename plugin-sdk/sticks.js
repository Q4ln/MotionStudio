const points = [[], []];
MS.ui.onClick('reset', () => points.forEach(list => list.length = 0));
MS.device.subscribe(device => MS.ui.text('title', device?.name || 'Stick trails'));
MS.input.subscribe(input => {
  const shapes = [];
  if (!input) points.forEach(list => list.length = 0);
  points.forEach((list, i) => {
    const x = 150 + 300 * i, color = i ? '#ffbd6a' : '#61dabe';
    shapes.push(['circle', x, 120, 106, '#23384b'], ['circle', x, 120, 104, '#111f2f']);
    if (!input) return;
    const stick = i ? input.sticks.right : input.sticks.left;
    list.push([x + 100 * stick.x, 120 + 100 * stick.y]);
    if (list.length > 70) list.shift();
    list.forEach(([px, py], n) => shapes.push(['circle', px, py, 1 + n / 22, color]));
  });
  MS.ui.draw('plot', shapes);
  MS.ui.text('value', input ? input.axes.slice(0, 4).map(v => v.toFixed(2)).join('   ') : 'Waiting for input');
});
