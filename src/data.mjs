import fs from 'fs';
import path from 'path';
import { ROOT } from './browser.mjs';

export function loadProfile() {
  const p = path.join(ROOT, 'profile.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    console.log('⚠ profile.json معتبر نیست: ' + e.message);
    return null;
  }
}

export function getPath(obj, dotted) {
  if (!dotted) return undefined;
  return String(dotted)
    .split('.')
    .reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
