import fs from 'fs';
import path from 'path';

export function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function slugify(s) {
  return String(s || 'page')
    .replace(/[\u200c\u200d\u200e\u200f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'page';
}

export function normFa(s) {
  return String(s || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200d\u200e\u200f\u202a-\u202e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function esc(s) {
  return String(s == null ? '' : s).replace(/\|/g, '/').replace(/\n+/g, ' ');
}

function renderMarkdown(rec, base) {
  const L = [];
  L.push(`# ${rec.title || '(بدون عنوان)'}`);
  L.push('');
  L.push(`- نشانی: ${rec.url}`);
  L.push(`- تصویر: ${base}.png`);
  L.push(`- HTML: ${base}.html`);
  if (rec.dialogs && rec.dialogs.length) {
    L.push('', '## پنجره‌های باز (modal)');
    rec.dialogs.forEach((d) => L.push('- ' + d));
  }
  if (rec.headings && rec.headings.length) {
    L.push('', '## سرتیترها');
    rec.headings.forEach((h) => L.push(`- ${h.tag}: ${h.text}`));
  }
  if (rec.navText) {
    L.push('', '## متن منو / ناوبری', rec.navText);
  }
  if (rec.buttons && rec.buttons.length) {
    L.push('', '## دکمه‌ها');
    rec.buttons.forEach((b) =>
      L.push(`- ${b.text}${b.id ? ` (id=${b.id})` : ''}${b.name ? ` (name=${b.name})` : ''}`)
    );
  }
  if (rec.fields && rec.fields.length) {
    L.push('', '## فیلدهای فرم');
    L.push('| برچسب / راهنما | نوع | name | id | اجباری | گزینه‌ها |');
    L.push('|---|---|---|---|---|---|');
    rec.fields.forEach((f) =>
      L.push(
        `| ${esc(f.label)} | ${f.tag}${f.type ? '/' + f.type : ''} | ${esc(f.name)} | ${esc(f.id)} | ${
          f.required ? 'بله' : ''
        } | ${esc((f.options || []).join('، '))} |`
      )
    );
  }
  if (rec.fileInputs && rec.fileInputs.length) {
    L.push('', '## ورودی فایل');
    rec.fileInputs.forEach((f) =>
      L.push(`- name=${f.name} id=${f.id} accept=${f.accept} برچسب=${f.label || '-'}`)
    );
  }
  if (rec.tables && rec.tables.length) {
    L.push('', '## جدول‌ها');
    rec.tables.forEach((t) => L.push(`- ستون‌ها: ${t.headers.join(' | ')} (${t.rows} سطر)`));
  }
  if (rec.links && rec.links.length) {
    L.push('', '## لینک‌های همین صفحه (حداکثر ۶۰ مورد)');
    rec.links.slice(0, 60).forEach((l) => L.push(`- ${l.text || '(بدون متن)'} → ${l.href}`));
  }
  if (rec.text) {
    L.push('', '## متن صفحه (خلاصه)', '```', rec.text.slice(0, 2000), '```');
  }
  return L.join('\n') + '\n';
}

export async function dumpPage(page, outDir, name, { index } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  const base = index != null ? `${String(index).padStart(2, '0')}-${slugify(name)}` : slugify(name || 'page');

  let data;
  try {
    data = await page.evaluate(() => {
      const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
      const isVisible = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return (
          r.width > 0 &&
          r.height > 0 &&
          st.visibility !== 'hidden' &&
          st.display !== 'none' &&
          st.opacity !== '0'
        );
      };
      const uniq = (arr) => {
        const seen = new Set();
        const out = [];
        for (const x of arr) {
          const k = JSON.stringify(x);
          if (!seen.has(k)) {
            seen.add(k);
            out.push(x);
          }
        }
        return out;
      };

      const headings = uniq(
        [...document.querySelectorAll('h1,h2,h3,h4')]
          .filter(isVisible)
          .map((el) => ({ tag: el.tagName.toLowerCase(), text: clean(el.innerText).slice(0, 200) }))
          .filter((h) => h.text)
      );

      const navText = clean(
        [...document.querySelectorAll('header, nav, aside, [role="navigation"], .sidebar, .menu, .navbar')]
          .filter(isVisible)
          .map((el) => el.innerText)
          .join(' \n ')
      ).slice(0, 3000);

      const buttons = uniq(
        [
          ...document.querySelectorAll(
            'button, [role="button"], [role="tab"], [role="menuitem"], a.btn, .btn, input[type="submit"], input[type="button"]'
          ),
        ]
          .filter(isVisible)
          .map((el) => ({
            text: clean(
              el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title')
            ).slice(0, 120),
            id: el.id || '',
            name: el.getAttribute('name') || '',
          }))
          .filter((b) => b.text)
      );

      const links = uniq(
        [...document.querySelectorAll('a[href]')]
          .filter(isVisible)
          .map((el) => ({
            text: clean(el.innerText || el.getAttribute('title') || el.getAttribute('aria-label')).slice(0, 120),
            href: el.href,
          }))
          .filter((l) => l.text || l.href)
      ).slice(0, 150);

      const fieldLabel = (el) => {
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
        return clean(parts.join(' | ')).slice(0, 220);
      };

      const fields = [...document.querySelectorAll('input, select, textarea')]
        .filter((el) => el.type !== 'hidden' && isVisible(el))
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute('type') || '',
          label: fieldLabel(el),
          name: el.getAttribute('name') || '',
          id: el.id || '',
          placeholder: el.getAttribute('placeholder') || '',
          required: el.required || el.getAttribute('aria-required') === 'true' || false,
          disabled: el.disabled || false,
          options: el.tagName === 'SELECT' ? [...el.options].map((o) => clean(o.textContent)).slice(0, 40) : undefined,
          accept: el.getAttribute('accept') || undefined,
        }));

      const fileInputs = [...document.querySelectorAll('input[type="file"]')].map((el) => ({
        name: el.getAttribute('name') || '',
        id: el.id || '',
        accept: el.getAttribute('accept') || '',
        label: fieldLabel(el),
      }));

      const tables = [...document.querySelectorAll('table')]
        .filter(isVisible)
        .slice(0, 10)
        .map((t) => ({
          headers: [...t.querySelectorAll('th')].slice(0, 20).map((th) => clean(th.innerText)),
          rows: t.rows.length,
        }));

      const dialogs = uniq(
        [...document.querySelectorAll('[role="dialog"], .modal, .ant-modal, .mat-dialog-container, .swal2-popup')]
          .filter(isVisible)
          .map((el) => clean(el.innerText).slice(0, 1200))
          .filter(Boolean)
      );

      const text = clean(document.body ? document.body.innerText : '').slice(0, 6000);

      return { headings, navText, buttons, links, fields, fileInputs, tables, dialogs, text };
    });
  } catch (e) {
    data = { error: String((e && e.message) || e), headings: [], buttons: [], links: [], fields: [], text: '' };
  }

  let title = data.title || '';
  if (!title) title = await page.title().catch(() => '');
  const pngPath = path.join(outDir, base + '.png');
  try {
    await page.screenshot({ path: pngPath, fullPage: true });
  } catch {}
  let html = '';
  try {
    html = await page.content();
  } catch {}
  fs.writeFileSync(path.join(outDir, base + '.html'), html.slice(0, 400000));

  const record = { ...data, url: page.url(), title, capturedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(outDir, base + '.json'), JSON.stringify(record, null, 2));
  const md = renderMarkdown(record, base);
  fs.writeFileSync(path.join(outDir, base + '.md'), md);
  return { record, md, base };
}
