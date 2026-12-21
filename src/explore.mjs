import fs from 'fs';
import path from 'path';
import { ROOT, START_URL, SITE_HOST, gotoOrWarn } from './browser.mjs';
import { dumpPage } from './dump.mjs';

const skipRe =
  /(logout|signout|sign-out|log-out|exit|خروج|delete|remove|حذف|download|دانلود|\.(?:pdf|zip|rar|7z|docx?|xlsx?|pptx?|jpe?g|png|gif|svg|mp4)(?:$|\?))/i;

// Node 12/13 do not have fs.rmSync.
function removeDirSync(dir) {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.lstatSync(p);
    if (st.isDirectory()) removeDirSync(p);
    else fs.unlinkSync(p);
  }
  fs.rmdirSync(dir);
}

function normalize(u) {
  try {
    const x = new URL(u);
    const s = x.href.replace(/\/+$/, '');
    return s || x.origin;
  } catch {
    return u;
  }
}

export async function explore(page, { maxPages = 25 } = {}) {
  const outRoot = path.join(ROOT, 'site-map');
  const pagesDir = path.join(outRoot, 'pages');
  removeDirSync(pagesDir);
  fs.mkdirSync(pagesDir, { recursive: true });

  if (!page.url().includes(SITE_HOST)) {
    const ok = await gotoOrWarn(page, START_URL);
    if (!ok) return { ok: false };
  }
  await page.waitForTimeout(1500);

  const origin = new URL(page.url()).origin.includes(SITE_HOST) ? new URL(page.url()).origin : 'https://' + SITE_HOST;
  const queue = [normalize(page.url())];
  const seen = new Set();
  const pages = [];
  const started = Date.now();
  const timeLimitMs = 8 * 60 * 1000;

  console.log(`\nشروع شناسایی سامانه (حداکثر ${maxPages} صفحه). اگر صفحه ورود باز است، اول وارد شو؛ اسکریپت صبر می‌کند...`);
  await page.waitForTimeout(4000);

  while (queue.length && pages.length < maxPages && Date.now() - started < timeLimitMs) {
    const url = queue.shift();
    if (!url || seen.has(url) || !url.startsWith(origin)) continue;
    seen.add(url);
    try {
      if (normalize(page.url()) !== url) {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      }
      await page.waitForTimeout(2500);
      const idx = pages.length + 1;
      const { record } = await dumpPage(page, pagesDir, `page-${idx}`, { index: idx });
      pages.push(record);
      console.log(`  [${idx}/${maxPages}] ${record.title || '(بدون عنوان)'} — ${url}`);

      for (const l of record.links || []) {
        if (!l.href) continue;
        let u;
        try {
          u = new URL(l.href);
        } catch {
          continue;
        }
        if (u.origin !== origin) continue;
        if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
        if (skipRe.test(u.pathname + u.search + u.hash + ' ' + (l.text || ''))) continue;
        if (/\/(login|signin|auth|sso|logout)/i.test(u.pathname)) continue;
        const n = normalize(u.href);
        if (!seen.has(n) && !queue.includes(n)) queue.push(n);
      }
    } catch (e) {
      console.log(`  ⚠ خطا در ${url}: ${String((e && e.message) || e).split('\n')[0]}`);
    }
  }

  const now = new Date();
  const pad = (i) => String(i).padStart(2, '0');
  const summary = {
    generatedAt: now.toISOString(),
    startUrl: normalize(page.url()),
    visited: pages.length,
    remainingInQueue: queue.length,
    pages: pages.map((p, i) => ({
      index: i + 1,
      title: p.title,
      url: p.url,
      headings: (p.headings || []).map((h) => h.text).slice(0, 8),
      buttons: (p.buttons || []).map((b) => b.text).slice(0, 20),
      fields: (p.fields || []).length,
      screenshot: `pages/${pad(i + 1)}-page-${i + 1}.png`,
      detail: `pages/${pad(i + 1)}-page-${i + 1}.md`,
    })),
  };
  fs.writeFileSync(path.join(outRoot, 'site-map.json'), JSON.stringify(summary, null, 2));

  const L = [];
  L.push('# نقشه سامانه ' + SITE_HOST);
  L.push('');
  L.push(`- تاریخ: ${now.toLocaleString('fa-IR')}`);
  L.push(`- تعداد صفحه بررسی‌شده: ${pages.length}`);
  L.push(`- صفحه‌های باقی‌مانده در صف: ${queue.length}`);
  L.push('');
  L.push('## فهرست صفحه‌ها');
  pages.forEach((p, i) => L.push(`${i + 1}. ${p.title || '(بدون عنوان)'} — ${p.url} — جزئیات: pages/${pad(i + 1)}-page-${i + 1}.md`));
  L.push('');
  pages.forEach((p, i) => {
    L.push(`## صفحه ${i + 1}: ${p.title || '(بدون عنوان)'}`);
    L.push(`- نشانی: ${p.url}`);
    L.push(`- تصویر: pages/${pad(i + 1)}-page-${i + 1}.png`);
    if (p.headings && p.headings.length) L.push('- سرتیترها: ' + p.headings.map((h) => h.text).join(' | '));
    if (p.buttons && p.buttons.length) L.push('- دکمه‌ها: ' + p.buttons.map((b) => b.text).join(' | ').slice(0, 1200));
    if (p.fields && p.fields.length)
      L.push(
        '- فیلدها: ' +
          p.fields
            .map((f) => `${f.label || f.name || f.placeholder || f.id} (${f.tag}${f.type ? '/' + f.type : ''})`)
            .join(' | ')
            .slice(0, 1500)
      );
    if (p.dialogs && p.dialogs.length) L.push('- پنجره باز: ' + p.dialogs.join(' | ').slice(0, 500));
    if (p.text) L.push('- متن خلاصه: ' + p.text.replace(/\n+/g, ' ').slice(0, 500));
    L.push('');
  });
  fs.writeFileSync(path.join(outRoot, 'site-map.md'), L.join('\n'));

  return { ok: true, count: pages.length, remaining: queue.length };
}
