const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const root = document.documentElement;
$('#theme').onclick = () => {
  root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
  try {
    localStorage.msTheme = root.dataset.theme;
  } catch {}
};
$('#menu').onclick = () =>
  $('#menu').setAttribute('aria-expanded', String($('#nav').classList.toggle('open')));
const finder = $<HTMLDialogElement>('#finder'),
  input = $<HTMLInputElement>('#finder input'),
  hits = $('#hits');
let index: string[][][] | undefined;
const clean = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s·、/。_-]+/g, '');
function search() {
  if (!index) return;
  const words = input.value.trim().split(/\s+/).map(clean).filter(Boolean);
  const results = index
    .map(([item, [name, body]]) => ({
      item,
      score: words.map((w) => (name.includes(w) ? 6 : body.includes(w) ? 1 : 0)),
    }))
    .filter((x) => x.score.every(Boolean))
    .sort((a, b) => b.score.join('').localeCompare(a.score.join('')));
  hits.replaceChildren();
  if (!results.length) hits.textContent = '没有匹配结果。试试「体感」「背键」或「扳机」。';
  for (const {
    item: [name, url, , type],
  } of results) {
    const a = document.createElement('a'),
      label = document.createElement('small');
    label.textContent = type;
    a.href = url;
    a.append(label, name);
    a.onclick = () => finder.close();
    hits.append(a);
  }
  hits.scrollTop = 0;
}
async function openSearch() {
  if (!finder.open) finder.showModal();
  input.select();
  if (!index) {
    hits.textContent = '正在加载索引…';
    try {
      const data: string[][] = await (await fetch('/search.json')).json();
      index = data.map((row) => [row, [clean(row[0]), clean(row[2])]]);
    } catch {
      hits.textContent = '暂时无法加载索引，请关闭后重试。';
      return;
    }
  }
  search();
}
document.querySelectorAll('[data-search]').forEach((el) => el.addEventListener('click', openSearch));
input.oninput = search;
finder.onkeydown = (e) => {
  if (e.isComposing) return;
  if (e.key === 'Enter' && e.target === input) hits.querySelector('a')?.click();
  if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
    e.preventDefault();
    const active = document.activeElement;
    const next =
      active === input
        ? hits.firstElementChild
        : e.key === 'ArrowDown'
          ? active?.nextElementSibling
          : active?.previousElementSibling;
    ((next || input) as HTMLElement).focus();
  }
};
const photo = $<HTMLDialogElement>('#photo');
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !photo.open) {
    e.preventDefault();
    openSearch();
  }
  if (e.key === 'Escape') {
    $('#nav').classList.remove('open');
    $('#menu').setAttribute('aria-expanded', 'false');
  }
});
$('#finder button').onclick = () => finder.close();
finder.onclick = (e) => {
  if (e.target === finder) finder.close();
};
photo.onclick = () => photo.close();
document.querySelectorAll('.zoom').forEach((el) =>
  el.addEventListener('click', () => {
    $('#photo div').replaceChildren(el.cloneNode(true));
    photo.showModal();
    photo.scrollTo(0, 0);
  }),
);
document.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach(
  (b) =>
    (b.onclick = async () => {
      const link = b.dataset.copy || location.href;
      try {
        await navigator.clipboard.writeText(link);
        const old = b.textContent;
        b.textContent = '已复制';
        b.disabled = true;
        setTimeout(() => {
          b.textContent = old;
          b.disabled = false;
        }, 1600);
      } catch {
        window.prompt('复制链接', link);
      }
    }),
);

async function latest() {
  const base = root.dataset.base!;
  const res = await fetch(base + '/latest.json', { cache: 'no-store', signal: AbortSignal.timeout(6500) });
  if (!res.ok) throw Error();
  const { version: v, platforms, pub_date, notes } = await res.json();
  if (typeof v !== 'string' || !/^\d+\.\d+\.\d+$/.test(v)) throw Error();
  const prefix = base + '/v' + v + '/';
  const zip = prefix + 'MotionStudio-' + v + '-windows-x64.zip',
    exe = prefix + 'MotionStudio-' + v + '-x64-setup.exe';
  if (
    platforms?.['windows-x86_64-nsis']?.url !== exe ||
    platforms?.['windows-x86_64-portable']?.url !== zip
  )
    throw Error();
  for (const [name, href] of Object.entries({
    zip,
    exe,
    sha: prefix + 'SHA256SUMS.txt',
    notes: 'https://github.com/hotuns/MotionStudio/releases/tag/v' + v,
  })) {
    document
      .querySelectorAll<HTMLAnchorElement>('[data-file="' + name + '"]')
      .forEach((a) => (a.href = href));
  }
  document.querySelectorAll('[data-ver]').forEach((el) => (el.textContent = 'v' + v));
  const live = $('#live-notes');
  if (live && !document.getElementById('v' + v) && typeof notes === 'string') {
    live.querySelector('p')!.textContent = notes;
    const q = $<HTMLInputElement>('#changes');
    const update = () => {
      live.hidden = !live.textContent!.toLowerCase().includes(q.value.trim().toLowerCase());
    };
    q.addEventListener('input', update);
    update();
  }
  const status = $('#status');
  if (status)
    status.textContent =
      '稳定版 · ' + new Date(pub_date).toLocaleDateString('zh-CN') + ' 发布 · Sealos 下载';
  const sums = $('#sums');
  if (!sums) return;
  const text = await (await fetch(prefix + 'SHA256SUMS.txt', { signal: AbortSignal.timeout(6000) })).text();
  for (const path of [zip, exe]) {
    const name = path.slice(prefix.length);
    const hash = text
      .split(/\r?\n/)
      .find((s) => s.endsWith('  ' + name))
      ?.split(' ')[0];
    if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) continue;
    const p = document.createElement('p'),
      code = document.createElement('code');
    code.textContent = hash;
    p.append(name, document.createElement('br'), code);
    sums.append(p);
  }
}
if ($('[data-file]'))
  latest().catch(() => {
    /* Static links still lead to GitHub Releases. */
  });
