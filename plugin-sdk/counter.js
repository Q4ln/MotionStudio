let totals = MS.storage.get('counts', {});
function show() {
  const entries = Object.entries(totals).sort((a,b) => b[1] - a[1]);
  MS.ui.text('title', 'Button counter');
  MS.ui.text('value', entries.reduce((sum, item) => sum + item[1], 0) + ' presses');
  MS.ui.draw('plot', entries.slice(0, 7).flatMap(([key, n], i) => [
    ['text', 5, 24 + i*33, key + '   ' + n, '#dfeeff', 14],
    ['rect', 220, 10 + i*33, 350*n/entries[0][1], 16, '#61dabe']
  ]));
}
MS.input.onButtonDown(({button}) => {
  totals[button] = (totals[button] || 0) + 1;
  MS.storage.set('counts', totals);
  show();
});
MS.ui.onClick('reset', () => { totals = {}; MS.storage.remove('counts'); show(); });
show();
