import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
export const launch = () =>
  chromium.launch({
    executablePath: [
      process.env.CHROME_PATH,
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      '/usr/bin/chromium',
      '/usr/bin/google-chrome',
    ].find((p) => p && existsSync(p)),
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
