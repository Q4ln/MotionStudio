import { launch } from './browser.mjs';
import { base, staticSite } from './local.mjs';
import { readFileSync, copyFileSync, mkdirSync } from 'node:fs';

const chapters = JSON.parse(readFileSync('dist/search.json', 'utf8')).filter((r) => r[3] === '使用文档');
const browser = await launch();
try {
  const p = await browser.newPage({ viewport: { width: 696, height: 1000 } });
  await staticSite(p);
  await p.goto(base + chapters[0][1]);
  await p.emulateMedia({ media: 'print' });
  await p.evaluate(async (rows) => {
    document.title = 'Motion Studio · 使用手册';
    document.documentElement.dataset.theme = 'light';
    const reader = document.querySelector('.reader');
    const contents = document.createElement('article');
    contents.innerHTML =
      '<div class="eyebrow">Motion Studio / Windows x64</div><h1>Motion Studio 使用手册</h1><p class="intro">配置手柄，调校体感，解决常见问题</p><div class="index"></div><p>截图基于 v0.22.0，操作提示更新至 v0.26.0。使用模拟输入和示例配置。<br>在线演示、手柄型号查询及最新版下载　<a href="https://ms.hotuns.me/">ms.hotuns.me</a></p>';
    reader.replaceChildren(contents);
    for (const [i, [, path]] of rows.entries()) {
      const source = await (await fetch(path)).text();
      const doc = new DOMParser().parseFromString(source, 'text/html');
      const article = doc.querySelector('article');
      article.id = path.split('/')[2];
      const a = document.createElement('a');
      a.href = '#' + article.id;
      a.textContent = String(i + 1).padStart(2, '0') + '　' + article.querySelector('h1').textContent;
      contents.querySelector('.index').append(a);
      article.querySelector('.hint').remove();
      article.querySelectorAll('img').forEach((img) => (img.loading = 'eager'));
      article.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
      article.querySelectorAll('.demo,.pressDemo').forEach((el) => el.remove());
      article
        .querySelectorAll('a[href^="/docs/"]')
        .forEach((el) => (el.href = '#' + el.getAttribute('href').split('/')[2]));
      const chapter = document.createElement('div');
      chapter.className = 'eyebrow';
      chapter.textContent =
        'Motion Studio  /  ' +
        String(i + 1).padStart(2, '0') +
        '  /  ' +
        article.querySelector('.split span').textContent.split('　').at(-1);
      article.prepend(chapter);
      reader.append(article);
    }
    await Promise.all(Array.from(document.images, (img) => img.decode()));
  }, chapters);
  await p.addStyleTag({
    content: `
 @page{size:A4;margin:14mm 13mm 15mm}
   html,body,main,.reader{display:block;min-height:0;background:white}
 article{display:flow-root;break-inside:avoid}
 article .eyebrow{padding-bottom:10px;border-bottom:2px solid var(--accent)}
 .index{display:grid;gap:0;margin:36px 0}
 .index a{border-bottom:1px solid #dde2e5;padding:6px 0;font-size:11pt}
 .index a:first-letter,article a{color:#007554}
 .reader .pair{display:flex}.pair .zoom img{max-height:200px}
 .reader .prose .zoom{display:inline-block;vertical-align:middle;max-width:100%}
 .reader .prose figure{text-align:center}
 .reader .prose .zoom img{width:auto;max-height:285px}
 .reader .prose figcaption{font-size:9pt}
 .reader .prose *.zoom i{font-size:10px}
 .reader .prose li,.reader .prose p,.reader .note p{font-size:11pt}
 `,
  });
  const heights = await p.evaluate(() => {
    return Array.from(document.querySelectorAll('article'), (el) => {
      for (let z = 100; el.getBoundingClientRect().height > 996 && z > 65; z -= 2)
        el.style.zoom = z - 2 + '%';
      return Math.round(el.getBoundingClientRect().height);
    });
  });
  console.log('Chapter heights', heights);
  await p.pdf({
    path: 'dist/manual.pdf',
    preferCSSPageSize: true,
    printBackground: true,
    outline: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate:
      '<div style="width:100%;text-align:center;color:#456068;font:10px Arial">ms.hotuns.me　 ·　<span class="pageNumber"></span> / <span class="totalPages"></span></div>',
  });
  mkdirSync('../output/pdf', { recursive: true });
  copyFileSync('dist/manual.pdf', '../output/pdf/MotionStudio-Portal-Guide-zh-CN.pdf');
} finally {
  await browser.close();
}
