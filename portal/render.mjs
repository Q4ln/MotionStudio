import { launch } from './browser.mjs';
import { writeFile } from 'node:fs/promises';
const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => console.error(e.message));
  await page.goto(process.argv[2] || 'http://127.0.0.1:4351/');
  await page.locator('#reset').waitFor({ timeout: 12000 });
  const image = await page.evaluate(() => {
    document.querySelector('#reset').click();
    return document.querySelector('#model canvas').toDataURL('image/webp', 0.94);
  });
  await writeFile('public/controller.webp', Buffer.from(image.split(',')[1], 'base64'));
} finally {
  await browser.close();
}
