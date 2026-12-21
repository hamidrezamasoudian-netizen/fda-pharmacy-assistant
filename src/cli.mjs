#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { ROOT, START_URL, SITE_HOST, gotoOrWarn, openBrowser } from './browser.mjs';
import { dumpPage, stamp } from './dump.mjs';
import { ask, waitEnter } from './input.mjs';
import { loadProfile } from './data.mjs';
import { runFlow, clickByTexts } from './flow.mjs';
import { explore } from './explore.mjs';

let activeContext = null;
process.on('SIGINT', async () => {
  console.log('\nخروج...');
  try {
    if (activeContext) await activeContext.close();
  } catch {}
  process.exit(0);
});

async function withBrowser(fn) {
  console.log('\nدر حال باز کردن مرورگر...');
  let context;
  try {
    context = await openBrowser();
  } catch (e) {
    console.log('❌ مرورگر باز نشد: ' + String((e && e.message) || e).split('\n')[0]);
    console.log('   یک پنجره دیگر از این برنامه باز نباشد. اگر لازم شد پوشه .browser-profile را پاک کن (باعث خروج از حساب می‌شود).');
    return;
  }
  activeContext = context;
  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.bringToFront().catch(() => {});
    await fn({ context, page });
  } finally {
    activeContext = null;
    await context.close().catch(() => {});
  }
}

async function runLogin({ page }) {
  await gotoOrWarn(page, START_URL);
  console.log('\nدر پنجره مرورگر وارد سامانه شو:');
  console.log('  • کد ملی و کد پیامکی، یا «ورود از طریق دولت من» (my.gov.ir) با شماره موبایلی که به نام خودت است.');
  console.log('  • اگر حساب نداری، اول از منو گزینه ۱ (ثبت‌نام شهروند) را اجرا کن.');
  await waitEnter('بعد از اینکه وارد سامانه شدی، Enter بزن');
  const outDir = path.join(ROOT, 'site-map');
  const { base } = await dumpPage(page, outDir, 'after-login');
  console.log('\nوضعیت صفحه ذخیره شد: site-map/' + base + '.md');
  console.log('حالا از منو گزینه ۳ (شناسایی محیط سامانه) را بزن.');
}

async function prefillRegistration(page, profile) {
  if (!profile.nationalId && !profile.mobile) return [];
  const matches = await page.evaluate(
    ({ nationalId, mobile }) => {
      const norm = (s) =>
        String(s || '')
          .replace(/ي/g, 'ی')
          .replace(/ك/g, 'ک')
          .replace(/[\u200c\u200d\u200e\u200f]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
      };
      const labelOf = (el) => {
        const parts = [];
        if (el.id) {
          const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (l) parts.push(l.innerText);
        }
        const wrap = el.closest('label');
        if (wrap) parts.push(wrap.innerText);
        const group = el.closest('.form-group, .form-field, .field, .input-group, .ant-form-item, .mat-form-field, td');
        if (group) {
          const l = group.querySelector('label, .label, .ant-form-item-label, legend');
          if (l && !l.contains(el)) parts.push(l.innerText);
        }
        parts.push(
          el.getAttribute('aria-label') || '',
          el.getAttribute('placeholder') || '',
          el.getAttribute('title') || '',
          el.getAttribute('name') || '',
          el.id || ''
        );
        return norm(parts.join(' | '));
      };
      const inputs = [...document.querySelectorAll('input')].filter(
        (el) =>
          visible(el) &&
          !el.disabled &&
          !el.readOnly &&
          !['hidden', 'checkbox', 'radio', 'file', 'submit', 'button', 'password', 'date'].includes(el.type)
      );
      const out = [];
      const used = new Set();
      if (nationalId) {
        const el = inputs.find((i) => !used.has(i) && /(melli|melicode|national|کد ملی|کدملی|شماره ملی)/.test(labelOf(i)));
        if (el) {
          used.add(el);
          out.push({ el, value: nationalId, kind: 'کد ملی' });
        }
      }
      if (mobile) {
        const el = inputs.find((i) => !used.has(i) && /(mobile|phone|cell|موبایل|همراه|تلفن)/.test(labelOf(i)));
        if (el) {
          used.add(el);
          out.push({ el, value: mobile, kind: 'شماره همراه' });
        }
      }
      out.forEach((o, i) => o.el.setAttribute('data-bf-reg', String(i)));
      return out.map((o, i) => ({ i, kind: o.kind, value: o.value }));
    },
    { nationalId: profile.nationalId || '', mobile: profile.mobile || '' }
  );
  const filled = [];
  for (const m of matches) {
    try {
      await page.locator(`[data-bf-reg="${m.i}"]`).fill(String(m.value), { timeout: 4000 });
      filled.push(`${m.kind} = ${m.value}`);
    } catch {}
  }
  await page.evaluate(() => document.querySelectorAll('[data-bf-reg]').forEach((el) => el.removeAttribute('data-bf-reg')));
  return filled;
}

async function runRegister({ page }) {
  const outDir = path.join(ROOT, 'site-map', 'register');
  const ok = await gotoOrWarn(page, START_URL);
  if (!ok) await waitEnter('اگر خودت آدرس را در مرورگر باز کردی، Enter بزن');
  await dumpPage(page, outDir, 'start', { index: 1 });

  console.log('\nثبت‌نام شهروند در my.fda.gov.ir:');
  console.log('  • اگر صفحه ورود باز است، نوع کاربر «حقیقی» را انتخاب کن.');
  console.log('  • اسکریپت تلاش می‌کند «ثبت نام شهروند» را پیدا و کلیک کند.');
  await clickByTexts(page, ['کاربر حقیقی', 'ورود کاربر حقیقی', 'حقیقی']);
  await page.waitForTimeout(800);
  const clicked = await clickByTexts(page, ['ثبت نام شهروند', 'ثبت‌نام شهروند', 'ثبت نام', 'ثبت‌نام', 'ثبتنام']);
  if (clicked) console.log('✔ روی «' + clicked + '» کلیک شد.');
  else console.log('⚠ دکمه ثبت‌نام خودکار پیدا نشد؛ خودت در مرورگر روی «ثبت نام شهروند» کلیک کن.');
  await page.waitForTimeout(2500);
  await dumpPage(page, outDir, 'form', { index: 2 });

  const profile = loadProfile();
  if (profile) {
    const filled = await prefillRegistration(page, profile);
    if (filled.length) {
      console.log('✔ این فیلدها از profile.json پر شد:');
      filled.forEach((f) => console.log('   - ' + f));
    } else {
      console.log('فیلد کد ملی یا موبایل در صفحه پیدا نشد؛ خودت در مرورگر پر کن.');
    }
  } else {
    console.log('فایل profile.json نیست؛ فیلدها را خودت در مرورگر پر کن.');
    console.log('(برای پرکردن خودکار کد ملی و موبایل: profile.example.json را کپی کن به profile.json و پر کن.)');
  }

  console.log('\nادامه کار در مرورگر (دستی):');
  console.log('  ۱) تاریخ تولد و بقیه فیلدها را پر کن.');
  console.log('  ۲) کد پیامکی را که به موبایلت می‌آید وارد کن.');
  console.log('  ۳) ثبت‌نام را تمام کن.');
  await waitEnter('بعد از پایان ثبت‌نام، Enter بزن');
  await dumpPage(page, outDir, 'after-register', { index: 3 });
  console.log('\nوضعیت صفحه ذخیره شد. حالا از منو گزینه ۳ (شناسایی محیط سامانه) را بزن.');
}

async function runRecon({ page }, url) {
  const target = url || START_URL;
  const ok = await gotoOrWarn(page, target);
  if (!ok) console.log('صفحه را خودت در مرورگر باز کن و ادامه بده.');
  console.log('\nهر صفحه‌ای از سامانه را که باز کنی، ساختار و عکسش را ذخیره می‌کنم.');
  console.log('مثلاً: خانه ← داروخانه ← پروانه صلاحیت مسئول فنی ← تمدید.');
  const name = 'recon-' + stamp();
  const outDir = path.join(ROOT, 'site-map', name);
  let i = 0;
  while (true) {
    if (i === 0) await waitEnter('وقتی صفحه موردنظر باز است، Enter بزن');
    else {
      const a = (await ask('Enter = ثبت صفحه بعدی (اول در مرورگر به آن صفحه برو) | q = پایان: ')).toLowerCase();
      if (a === 'q' || a === '0') break;
    }
    const { base } = await dumpPage(page, outDir, `page-${i + 1}`, { index: i + 1 });
    i++;
    console.log(`✔ ثبت شد: site-map/${name}/${base}.md`);
  }
  if (i) {
    console.log(`\n${i} صفحه در پوشه site-map/${name} ذخیره شد.`);
    console.log('فایل‌های این پوشه (page.md، page.png، page.json و page.html) را برایم بفرست تا مراحل درخواست را بنویسم.');
  }
}

function runStatus() {
  console.log('\n— وضعیت —');
  const profile = loadProfile();
  if (!profile) console.log('profile.json: نیست (از profile.example.json بساز)');
  else {
    const keys = ['nationalId', 'mobile', 'firstName', 'lastName', 'province', 'city'];
    console.log('profile.json: هست — ' + keys.map((k) => `${k}=${profile[k] ? '✔' : '—'}`).join('  '));
  }

  const docsDir = path.join(ROOT, 'docs');
  const docs = fs.existsSync(docsDir) ? fs.readdirSync(docsDir).filter((f) => f.toLowerCase() !== 'readme.md') : [];
  console.log('مدارک در پوشه docs: ' + (docs.length ? '' : 'خالی'));
  docs.forEach((f) => {
    const st = fs.statSync(path.join(docsDir, f));
    console.log(`   - ${f} (${Math.round(st.size / 1024)} KB)`);
  });

  const flowPath = path.join(ROOT, 'config', 'flow.json');
  if (fs.existsSync(flowPath)) {
    try {
      const flow = JSON.parse(fs.readFileSync(flowPath, 'utf8'));
      console.log(`config/flow.json: «${flow.name || '—'}» — ${(flow.steps || []).length} مرحله`);
    } catch {
      console.log('config/flow.json: معتبر نیست');
    }
  }

  const smDir = path.join(ROOT, 'site-map');
  if (fs.existsSync(smDir)) {
    const items = fs.readdirSync(smDir);
    console.log('خروجی‌های site-map: ' + (items.length ? items.join('، ') : 'خالی'));
  } else console.log('site-map: هنوز ساخته نشده');
  console.log('پروفایل مرورگر: ' + (fs.existsSync(path.join(ROOT, '.browser-profile')) ? 'هست (قبلاً مرورگر باز شده)' : 'نیست'));
  console.log('');
}

async function runCommand(cmd, rest) {
  const has = (f) => rest.includes('--' + f);
  const argOf = (name) => {
    const i = rest.indexOf('--' + name);
    return i >= 0 ? rest[i + 1] : undefined;
  };

  switch (cmd) {
    case 'login':
      return withBrowser(({ page }) => runLogin({ page }));
    case 'register':
      return withBrowser(({ page }) => runRegister({ page }));
    case 'explore':
      return withBrowser(async ({ page }) => {
        const r = await explore(page, { maxPages: Number(argOf('max')) || 25 });
        if (r && r.ok) {
          console.log(`\n✔ نقشه سایت ساخته شد: ${r.count} صفحه (${r.remaining} صفحه در صف ماند).`);
          console.log('فایل‌های site-map/site-map.md و پوشه pages را برایم بفرست.');
        }
      });
    case 'recon': {
      const url = argOf('url') || rest.find((a) => /^https?:\/\//.test(a));
      return withBrowser(({ page }) => runRecon({ page }, url));
    }
    case 'request':
      return withBrowser(({ page }) => runFlow(page, { confirm: has('confirm') }));
    case 'status':
      return runStatus();
    case 'docs':
      console.log('پوشه docs را باز کن و مدارک را همان‌جا بگذار؛ بعد در profile.json مسیرشان را بنویس.');
      return;
    default:
      console.log('دستور ناشناخته: ' + cmd);
      console.log('دستورها: menu | login | register | explore | recon | request [--confirm] | status');
  }
}

const BANNER = `
============================================================
  دستیار سامانه امور داروخانه‌ها  (${SITE_HOST})
  تمدید پروانه مسئول فنی — دانشگاه علوم پزشکی سمنان
============================================================
 1) ثبت‌نام شهروند در سامانه (ساخت حساب)
 2) ورود به سامانه (دستی، با کد پیامکی)
 3) شناسایی محیط سامانه و ساخت نقشه سایت (بعد از ورود)
 4) ثبت ساختار صفحه فعلی (recon) — وقتی وارد بخش تمدید شدی
 5) آماده‌سازی درخواست طبق config/flow.json (بدون ارسال نهایی)
 6) اجرای کامل flow با مراحل نهایی (فقط با تأیید تو)
 7) بررسی وضعیت پوشه‌ها و مدارک
 0) خروج
`;

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (cmd && cmd !== 'menu') {
    return runCommand(cmd, argv.slice(1));
  }
  const map = {
    '1': 'register',
    '2': 'login',
    '3': 'explore',
    '4': 'recon',
    '5': 'request',
    '6': 'request-confirm',
    '7': 'status',
  };
  while (true) {
    console.log(BANNER);
    const choice = (await ask('انتخاب: ')).trim();
    if (choice === '0' || choice === 'خروج') break;
    const c = map[choice];
    if (!c) {
      console.log('گزینه نامعتبر است.');
      continue;
    }
    if (c === 'status') {
      runStatus();
      await waitEnter('Enter = بازگشت به منو');
      continue;
    }
    if (c === 'request-confirm') {
      console.log('\n⚠ این گزینه مراحل نهایی (ارسال/پرداخت) را هم اجرا می‌کند.');
      const a = (await ask('فقط وقتی مطمئنی «بله» را بنویس: ')).trim();
      if (a !== 'بله' && a.toLowerCase() !== 'yes') {
        console.log('لغو شد.');
        continue;
      }
      await runCommand('request', ['--confirm']);
    } else {
      await runCommand(c, []);
    }
    await waitEnter('Enter = بازگشت به منو');
  }
}

main().catch((e) => {
  console.error('\nخطای پیش‌بینی‌نشده: ' + ((e && e.stack) || e));
  process.exit(1);
});
