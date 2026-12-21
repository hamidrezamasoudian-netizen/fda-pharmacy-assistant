import { chromium } from 'playwright';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const START_URL = 'https://my.fda.gov.ir/';
export const SITE_HOST = 'my.fda.gov.ir';

// Android (Termux): the launcher run-android.sh sets BF_ANDROID=1 and BF_CHROMIUM=<system chromium>.
// Android has no downloaded Playwright browser, so headless is the default there.
// BF_HEADLESS=0 shows the browser window (needs Termux:X11 on Android).
export const IS_ANDROID = process.platform === 'android' || process.env.BF_ANDROID === '1';

// 32-bit Windows: Playwright only downloads 64-bit browsers, so the project uses an
// already installed 32-bit Google Chrome 109 (the last Chrome for Windows 7) instead.
export const IS_WIN32_X86 = process.platform === 'win32' && process.arch === 'ia32';

export function findWindowsChrome() {
  if (!IS_WIN32_X86) return '';
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA];
  for (const root of roots) {
    if (!root) continue;
    const exe = path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return '';
}

function headlessMode() {
  const v = process.env.BF_HEADLESS;
  if (v != null && v !== '') return !(v === '0' || v.toLowerCase() === 'false');
  return IS_ANDROID;
}

export function sitePaths() {
  return {
    profile: path.join(ROOT, '.browser-profile'),
    siteMap: path.join(ROOT, 'site-map'),
    docs: path.join(ROOT, 'docs'),
    config: path.join(ROOT, 'config'),
  };
}

function bundledChromiumExists() {
  try {
    return fs.existsSync(chromium.executablePath());
  } catch (e) {
    return false;
  }
}

export async function openBrowser() {
  const dir = sitePaths().profile;
  fs.mkdirSync(dir, { recursive: true });
  const headless = headlessMode();
  let extChromium = process.env.BF_CHROMIUM || '';
  if (!extChromium && IS_WIN32_X86 && !bundledChromiumExists()) extChromium = findWindowsChrome();
  if (IS_WIN32_X86 && !extChromium) {
    console.log('\n❌ روی ویندوز 32 بیتی مرورگر خودکار Playwright کار نمی‌کند (مرورگر آن فقط 64 بیتی است).');
    console.log('   این دو کار را انجام بده:');
    console.log('   ۱) Google Chrome 109 نسخه 32 بیتی را نصب کن (آخرین نسخه Chrome برای ویندوز 7):');
    console.log('      https://dl.google.com/release2/chrome/acihtkcueyye3ymoj2afvv7ulzxa_109.0.5414.120/109.0.5414.120_chrome_installer.exe');
    console.log('   ۲) دوباره run.bat را اجرا کن. برنامه خودش Chrome را پیدا می‌کند.');
    console.log('   اگر Chrome را در جای دیگری نصب کردی، مسیر chrome.exe را در متغیر BF_CHROMIUM بگذار.');
    throw new Error('Chrome 32 بیتی پیدا نشد');
  }
  const options = {
    headless,
    locale: 'fa-IR',
    timezoneId: 'Asia/Tehran',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    args: ['--lang=fa-IR'],
  };
  if (extChromium) options.executablePath = extChromium;
  if (IS_ANDROID || extChromium) options.args.push('--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu');
  const context = await chromium.launchPersistentContext(dir, options);
  context.setDefaultTimeout(15000);
  context.setDefaultNavigationTimeout(60000);
  if (headless) {
    console.log('ℹ مرورگر بدون پنجره (headless) اجرا می‌شود؛ عکس و ساختار صفحه‌ها در پوشه site-map ذخیره می‌شود.');
    if (IS_ANDROID) {
      console.log('  برای دیدن مرورگر و ورود دستی، Termux:X11 را روشن کن و این را بزن:');
      console.log('  DISPLAY=:0 BF_HEADLESS=0 ./run-android.sh');
    }
  }
  return context;
}

export async function gotoOrWarn(page, url) {
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2500);
    return true;
  } catch (e) {
    console.log('\n❌ سامانه باز نشد: ' + url);
    console.log('   علت: ' + String((e && e.message) || e).split('\n')[0]);
    console.log('   اینترنت را بررسی کن. اگر فیلترشکن یا وی‌پی‌ان روشن است خاموش کن؛ سامانه معمولاً فقط از داخل ایران باز می‌شود.');
    console.log('   می‌توانی آدرس را خودت در پنجره مرورگر باز کنی و بعد در همین پنجره Enter بزنی.');
    return false;
  }
}
