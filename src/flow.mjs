import fs from 'fs';
import path from 'path';
import { ROOT, gotoOrWarn } from './browser.mjs';
import { dumpPage, stamp, slugify, normFa } from './dump.mjs';
import { loadProfile, getPath } from './data.mjs';
import { waitEnter } from './input.mjs';

// Click the first visible button/link that contains one of the given texts.
// (Works with Playwright 1.21: no locator.filter, no getByText.)
export async function clickByTexts(page, texts) {
  const scopeSel =
    'button, a, [role="button"], [role="tab"], [role="menuitem"], input[type="submit"], input[type="button"], .btn';
  const clear = () =>
    page
      .evaluate(() => document.querySelectorAll('[data-bf-click]').forEach((e) => e.removeAttribute('data-bf-click')))
      .catch(() => {});
  for (const text of texts) {
    if (!text) continue;
    let count = 0;
    try {
      count = await page.evaluate(
        (arg) => {
          const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
          const want = norm(arg.text);
          document.querySelectorAll('[data-bf-click]').forEach((e) => e.removeAttribute('data-bf-click'));
          const els = [...document.querySelectorAll(arg.scopeSel)];
          let idx = 0;
          for (const el of els) {
            const r = el.getBoundingClientRect();
            const st = getComputedStyle(el);
            if (!(r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0'))
              continue;
            if (el.disabled) continue;
            const t = norm(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title'));
            if (!t.includes(want)) continue;
            if (t.length > arg.text.length + 80) continue; // skip big container cards
            el.setAttribute('data-bf-click', String(idx));
            idx++;
          }
          return idx;
        },
        { scopeSel, text }
      );
    } catch (e) {
      count = 0;
    }
    for (let i = 0; i < Math.min(count, 8); i++) {
      const el = page.locator('[data-bf-click="' + i + '"]').first();
      if (!(await el.isVisible().catch(() => false))) continue;
      if (!(await el.isEnabled().catch(() => true))) continue;
      const t = ((await el.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
      await el.click({ timeout: 5000 }).catch(async () => {
        await el.click({ timeout: 3000, force: true }).catch(() => {});
      });
      await clear();
      await page.waitForTimeout(700);
      return t || text;
    }
    await clear();
  }
  return null;
}

// Find a form field by its label/placeholder/name and mark it with data-bf-target.
export async function markField(page, label) {
  return page.evaluate(
    ({ label }) => {
      const norm = (s) =>
        String(s || '')
          .replace(/ي/g, 'ی')
          .replace(/ك/g, 'ک')
          .replace(/[\u200c\u200d\u200e\u200f]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      const target = norm(label);
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return (
          r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0'
        );
      };
      const metaOf = (el) => {
        const parts = [];
        if (el.id) {
          const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (l) parts.push(l.innerText);
        }
        const wrap = el.closest('label');
        if (wrap) parts.push(wrap.innerText);
        const group = el.closest(
          '.form-group, .form-field, .field, .input-group, .ant-form-item, .mat-form-field, .formItem, td, li'
        );
        if (group) {
          const lbl = group.querySelector('label, legend, .label, .ant-form-item-label');
          if (lbl && !lbl.contains(el)) parts.push(lbl.innerText);
          if (group.tagName === 'TD') {
            const prev = group.previousElementSibling;
            if (prev) parts.push(prev.innerText);
          }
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
      document.querySelectorAll('[data-bf-target]').forEach((e) => e.removeAttribute('data-bf-target'));
      const all = [...document.querySelectorAll('input, select, textarea')].filter((el) => el.type !== 'hidden');
      const cands = all.map((el) => ({ el, meta: metaOf(el), vis: visible(el) })).filter((c) => c.meta.includes(target));
      const visibleCands = cands.filter((c) => c.vis);
      const chosen = visibleCands.length ? visibleCands : cands;
      if (!chosen.length) return { ok: false, count: 0 };
      chosen.forEach((c, i) => c.el.setAttribute('data-bf-target', String(i)));
      return {
        ok: true,
        count: chosen.length,
        info: chosen.map((c) => ({
          tag: c.el.tagName.toLowerCase(),
          type: c.el.type || '',
          name: c.el.name || '',
          id: c.el.id || '',
          meta: c.meta.slice(0, 180),
        })),
      };
    },
    { label }
  );
}

export async function markFileInput(page, label) {
  return page.evaluate(
    ({ label }) => {
      const norm = (s) =>
        String(s || '')
          .replace(/ي/g, 'ی')
          .replace(/ك/g, 'ک')
          .replace(/[\u200c\u200d\u200e\u200f]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      const target = norm(label);
      document.querySelectorAll('[data-bf-file]').forEach((e) => e.removeAttribute('data-bf-file'));
      const inputs = [...document.querySelectorAll('input[type="file"]')];
      const metaOf = (el) => {
        const parts = [];
        if (el.id) {
          const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (l) parts.push(l.innerText);
        }
        const wrap = el.closest('label');
        if (wrap) parts.push(wrap.innerText);
        const group = el.closest(
          '.form-group, .form-field, .field, .input-group, .ant-form-item, .mat-form-field, .formItem, td, li'
        );
        if (group) parts.push(group.innerText);
        const p = el.parentElement;
        if (p && !group) parts.push(p.innerText);
        parts.push(el.getAttribute('aria-label') || '', el.getAttribute('name') || '', el.id || '');
        return norm(parts.join(' | '));
      };
      let chosen = target ? inputs.filter((el) => metaOf(el).includes(target)) : [];
      if (!chosen.length && inputs.length === 1) chosen = inputs;
      if (!chosen.length) return { ok: false, total: inputs.length };
      chosen.forEach((el, i) => el.setAttribute('data-bf-file', String(i)));
      return { ok: true, total: inputs.length, matched: chosen.length };
    },
    { label: label || '' }
  );
}

async function selectByText(locator, value) {
  const optVal = await locator.evaluate(
    (el, want) => {
      const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
      const w = norm(want);
      const opts = [...el.options];
      const o =
        opts.find((o) => norm(o.textContent) === w) ||
        opts.find((o) => norm(o.textContent).includes(w)) ||
        opts.find((o) => norm(o.value) === w);
      return o ? o.value : null;
    },
    String(value)
  );
  if (optVal == null) throw new Error('گزینه «' + value + '» پیدا نشد');
  await locator.selectOption(optVal);
}

export async function runFlow(page, { confirm = false } = {}) {
  const flowPath = path.join(ROOT, 'config', 'flow.json');
  if (!fs.existsSync(flowPath)) {
    console.log('فایل config/flow.json پیدا نشد.');
    return;
  }
  let flow;
  try {
    flow = JSON.parse(fs.readFileSync(flowPath, 'utf8'));
  } catch (e) {
    console.log('config/flow.json معتبر نیست: ' + e.message);
    return;
  }
  const steps = Array.isArray(flow.steps) ? flow.steps : [];
  if (!steps.length) {
    console.log('\nconfig/flow.json هنوز مرحله‌ای ندارد.');
    console.log('اول «شناسایی محیط سامانه» و بعد «recon» را اجرا کن و خروجی را برایم بفرست.');
    console.log('بعد مراحل تمدید را در همین فایل می‌نویسم.');
    return;
  }

  const profile = loadProfile() || {};
  const outDir = path.join(ROOT, 'site-map', 'request');
  const runId = stamp();
  console.log(`\nاجرای «${flow.name || 'درخواست'}» — ${steps.length} مرحله${confirm ? ' (با تأیید مراحل نهایی)' : ' (بدون مراحل نهایی)'}`);

  if (flow.startUrl) {
    const ok = await gotoOrWarn(page, flow.startUrl);
    if (!ok) await waitEnter('صفحه را باز کن و Enter بزن');
  }

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const n = i + 1;
    const title = step.title || step.text || step.label || step.name || step.type;

    if (step.danger && !confirm) {
      console.log(`\n⏸ مرحله ${n} («${title}») نهایی یا حساس است. بدون تأیید اجرا نشد.`);
      console.log('   برای اجرای آن: از منو گزینه ۶ را بزن، یا: npm run request -- --confirm');
      return;
    }

    console.log(`\n▶ ${n}/${steps.length} — ${step.type}: ${title}`);
    try {
      switch (step.type) {
        case 'goto': {
          const ok = await gotoOrWarn(page, step.url);
          if (!ok) await waitEnter('Enter = ادامه');
          await page.waitForTimeout(step.waitMs != null ? step.waitMs : 1500);
          break;
        }
        case 'click': {
          let clicked = null;
          if (step.selector) {
            const loc = page.locator(step.selector).first();
            if (await loc.isVisible().catch(() => false)) {
              await loc.click({ timeout: 6000 }).catch(async () => loc.click({ timeout: 3000, force: true }));
              clicked = step.selector;
            }
          } else if (step.text) {
            clicked = await clickByTexts(page, [step.text, ...(step.texts || [])]);
          }
          if (!clicked) {
            if (step.optional) {
              console.log('   (پیدا نشد — اختیاری، رد شد)');
              break;
            }
            console.log('   ⚠ موردی برای کلیک پیدا نشد. لطفاً خودت در مرورگر انجامش بده.');
            await waitEnter('بعد از انجام دستی Enter بزن');
          } else {
            console.log('   ✔ کلیک شد: ' + clicked);
          }
          await page.waitForTimeout(step.waitMs != null ? step.waitMs : 900);
          break;
        }
        case 'fill': {
          const value = step.valueFrom ? getPath(profile, step.valueFrom) : step.value;
          if (value == null || value === '') {
            console.log(`   ⚠ مقدار «${step.valueFrom || step.label || '?'}» در profile.json نیست.`);
            await waitEnter('خودت در مرورگر پر کن و Enter بزن');
            break;
          }
          let ok = false;
          if (step.selector) {
            try {
              await page.locator(step.selector).first().fill(String(value), { timeout: 5000 });
              ok = true;
            } catch (e) {
              console.log('   علت: ' + String(e.message).split('\n')[0]);
            }
          } else if (step.label) {
            const m = await markField(page, step.label);
            if (m.ok) {
              try {
                await page.locator('[data-bf-target="0"]').fill(String(value), { timeout: 5000 });
                ok = true;
              } catch (e) {
                console.log('   علت: ' + String(e.message).split('\n')[0]);
              }
            }
          }
          await page.evaluate(() => document.querySelectorAll('[data-bf-target]').forEach((e) => e.removeAttribute('data-bf-target')));
          if (ok) console.log('   ✔ پر شد: ' + String(value));
          else {
            console.log('   ⚠ فیلد پیدا نشد یا پر نشد.');
            await waitEnter('خودت در مرورگر پر کن و Enter بزن');
          }
          break;
        }
        case 'select': {
          const value = step.valueFrom ? getPath(profile, step.valueFrom) : step.value;
          if (value == null || value === '') {
            console.log(`   ⚠ مقدار «${step.valueFrom || step.label || '?'}» در profile.json نیست.`);
            await waitEnter('خودت در مرورگر انتخاب کن و Enter بزن');
            break;
          }
          let ok = false;
          let targetLoc = null;
          if (step.selector) targetLoc = page.locator(step.selector).first();
          else if (step.label) {
            const m = await markField(page, step.label);
            if (m.ok) targetLoc = page.locator('[data-bf-target="0"]');
          }
          if (targetLoc) {
            try {
              await selectByText(targetLoc, value);
              ok = true;
            } catch (e) {
              console.log('   علت: ' + String(e.message).split('\n')[0]);
            }
          }
          await page.evaluate(() => document.querySelectorAll('[data-bf-target]').forEach((e) => e.removeAttribute('data-bf-target')));
          if (ok) console.log('   ✔ انتخاب شد: ' + value);
          else {
            console.log('   ⚠ انتخاب خودکار نشد.');
            await waitEnter('خودت در مرورگر انتخاب کن و Enter بزن');
          }
          break;
        }
        case 'upload': {
          const rel = step.fileFrom ? getPath(profile, step.fileFrom) : step.file;
          if (!rel) {
            console.log('   ⚠ مسیر فایل تعیین نشده.');
            await waitEnter('خودت فایل را انتخاب کن و Enter بزن');
            break;
          }
          const abs = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
          if (!fs.existsSync(abs)) {
            console.log(`   ⚠ فایل پیدا نشد: ${abs}`);
            await waitEnter('فایل را در پوشه docs بگذار و خودت در مرورگر انتخاب کن؛ Enter بزن');
            break;
          }
          let ok = false;
          try {
            let inputLoc = null;
            if (step.selector) inputLoc = page.locator(step.selector).first();
            else {
              const m = await markFileInput(page, step.label);
              if (m.ok) inputLoc = page.locator('[data-bf-file="0"]');
            }
            if (inputLoc) {
              await inputLoc.setInputFiles(abs, { timeout: 8000 });
              ok = true;
            }
          } catch (e) {
            console.log('   علت: ' + String(e.message).split('\n')[0]);
          }
          await page.evaluate(() => document.querySelectorAll('[data-bf-file]').forEach((e) => e.removeAttribute('data-bf-file')));
          if (ok) console.log('   ✔ بارگذاری شد: ' + path.basename(abs));
          else {
            console.log('   ⚠ بارگذاری خودکار نشد.');
            await waitEnter('خودت فایل را در مرورگر انتخاب کن و Enter بزن');
          }
          break;
        }
        case 'wait': {
          await page.waitForTimeout(step.ms || 1000);
          break;
        }
        case 'waitText': {
          const want = normFa(step.text);
          const deadline = Date.now() + (step.timeoutMs || 15000);
          let found = false;
          while (Date.now() < deadline) {
            const has = await page
              .evaluate((t) => {
                const body = document.body ? document.body.innerText || '' : '';
                return String(body).replace(/\s+/g, ' ').includes(t);
              }, want)
              .catch(() => false);
            if (has) {
              found = true;
              break;
            }
            await page.waitForTimeout(500);
          }
          if (found) console.log('   ✔ متن پیدا شد: ' + step.text);
          else {
            console.log('   ⚠ متن پیدا نشد: ' + step.text);
            if (!step.optional) await waitEnter('Enter = ادامه');
          }
          break;
        }
        case 'pause':
        case 'check': {
          console.log('   ' + (step.message || ''));
          await dumpPage(page, outDir, `${runId}-${String(n).padStart(2, '0')}-${slugify(step.name || title)}`, {}).catch(() => {});
          await waitEnter('Enter = ادامه');
          break;
        }
        case 'snapshot': {
          const { base } = await dumpPage(page, outDir, `${runId}-${String(n).padStart(2, '0')}-${step.name || 'step'}`, {});
          console.log('   ذخیره شد: site-map/request/' + base + '.md');
          break;
        }
        case 'note': {
          console.log('   ' + (step.message || ''));
          if (step.pause) await waitEnter('Enter = ادامه');
          break;
        }
        default:
          console.log('   ⚠ نوع مرحله ناشناخته: ' + step.type);
      }
    } catch (e) {
      console.log('   ⚠ خطا در این مرحله: ' + String((e && e.message) || e).split('\n')[0]);
      await waitEnter('Enter = ادامه بده (یا Ctrl+C برای توقف)');
    }
  }

  await dumpPage(page, outDir, `${runId}-zz-final`, {}).catch(() => {});
  console.log('\n✔ مراحل flow تمام شد. عکس و ساختار صفحه آخر در site-map/request ذخیره شد.');
  if (!confirm) console.log('   مراحل نهایی/پرداخت (danger) اجرا نشدند.');
}
