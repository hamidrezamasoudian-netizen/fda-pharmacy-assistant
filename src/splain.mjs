#!/usr/bin/env node
import http from 'http';
import https from 'https';
import path from 'path';
import { URL, fileURLToPath } from 'url';

export const SPLAIN_API_BASE = 'https://splain.it/api/v1';

// Synthetic input only. Do not add project, pharmacy, personal or credential data here.
export const SYNTHETIC_QUESTION = [
  'Explain this synthetic code example for beginners.',
  '',
  '```js',
  'function add(a, b) {',
  '  return a + b;',
  '}',
  '',
  'console.log(add(2, 3));',
  '```',
  '',
  'What does the function do, and why does it print 5?',
  'This is a made-up example for a smoke test. It contains no real project or personal data.',
].join('\n');

const IDEMPOTENCY_KEY = 'splain-smoke-synthetic-code-v1';
const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export class SplainError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'SplainError';
    details = details || {};
    this.statusCode = details.statusCode || null;
    this.code = details.code || null;
    this.retryAfterSeconds = details.retryAfterSeconds || null;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function usableHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname) {
      return parsed.href;
    }
  } catch (e) {}
  return null;
}

export function requestJson(options) {
  const method = options.method || 'GET';
  const baseUrl = options.baseUrl || SPLAIN_API_BASE;
  const apiKey = String(options.apiKey || '').trim();
  const body = options.body;
  const extraHeaders = options.headers || {};
  const timeoutMs = options.timeoutMs || REQUEST_TIMEOUT_MS;

  if (!apiKey) return Promise.reject(new SplainError('SPLAIN_API_KEY is not set in the environment.'));

  let url;
  try {
    url = new URL(baseUrl.replace(/\/+$/, '') + options.pathname);
  } catch (e) {
    return Promise.reject(new SplainError('Splain API URL is not valid.'));
  }
  const transport = url.protocol === 'https:' ? https : url.protocol === 'http:' ? http : null;
  if (!transport) return Promise.reject(new SplainError('Splain API URL must use HTTP or HTTPS.'));

  const headers = Object.assign(
    {
      Authorization: 'Bearer ' + apiKey,
      Accept: 'application/json',
    },
    extraHeaders
  );

  let payload = null;
  if (body !== undefined) {
    payload = Buffer.from(JSON.stringify(body), 'utf8');
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = payload.length;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };

    const req = transport.request(url, { method: method, headers: headers }, (res) => {
      const statusCode = res.statusCode || 0;
      const chunks = [];
      let size = 0;

      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          req.destroy(new SplainError('Splain response is too large.', { statusCode: statusCode }));
          return;
        }
        chunks.push(chunk);
      });
      res.on('error', (e) => finish(reject, e instanceof SplainError ? e : new SplainError('Splain network error: ' + String((e && e.message) || e))));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try {
          parsed = raw ? JSON.parse(raw) : null;
        } catch (e) {
          if (statusCode >= 200 && statusCode < 300) {
            return finish(reject, new SplainError('Splain returned invalid JSON.', { statusCode: statusCode }));
          }
        }

        if (statusCode < 200 || statusCode >= 300) {
          const apiError = parsed && parsed.error && typeof parsed.error === 'object' ? parsed.error : {};
          const code = typeof apiError.code === 'string' ? apiError.code : null;
          const message = typeof apiError.message === 'string' ? apiError.message : 'HTTP ' + statusCode;
          let retryAfter = null;
          if (res.headers && res.headers['retry-after']) {
            const seconds = Number(res.headers['retry-after']);
            if (isFinite(seconds) && seconds > 0) retryAfter = Math.ceil(seconds);
          }
          const prefix =
            'Splain API error ' +
            statusCode +
            (code ? ' (' + code + ')' : '') +
            ': ';
          return finish(
            reject,
            new SplainError(prefix + message, {
              statusCode: statusCode,
              code: code,
              retryAfterSeconds: retryAfter,
            })
          );
        }

        finish(resolve, parsed);
      });
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy(new SplainError('Splain request timed out.', { code: 'timeout' }));
    });
    req.on('error', (e) => {
      if (e instanceof SplainError) return finish(reject, e);
      finish(reject, new SplainError('Splain network error: ' + String((e && e.message) || e)));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

export async function createExplainer(options) {
  const apiKey = String(options.apiKey || '').trim();
  const idempotencyKey = options.idempotencyKey || IDEMPOTENCY_KEY;
  if (!/^[\x21-\x7E]{1,255}$/.test(idempotencyKey)) {
    throw new SplainError('Idempotency-Key must be 1 to 255 ASCII characters without spaces.');
  }

  const explainer = await requestJson({
    method: 'POST',
    baseUrl: options.baseUrl || SPLAIN_API_BASE,
    pathname: '/explainers',
    apiKey: apiKey,
    body: {
      question: SYNTHETIC_QUESTION,
      audience: 'restricted',
      length: 0.5,
    },
    headers: {
      'Idempotency-Key': idempotencyKey,
    },
  });

  if (!explainer || typeof explainer !== 'object') {
    throw new SplainError('Splain returned an empty create response.');
  }
  if (typeof explainer.id !== 'string' || !explainer.id.trim()) {
    throw new SplainError('Splain create response has no explainer id.');
  }
  return explainer;
}

export function validateReadyExplainer(explainer) {
  if (!explainer || typeof explainer !== 'object') {
    throw new SplainError('Splain returned an empty explainer.');
  }
  if (explainer.status !== 'ready') {
    throw new SplainError('Splain explainer is not ready (status: ' + String(explainer.status || 'missing') + ').');
  }
  if (explainer.error) {
    throw new SplainError('Splain reported an error: ' + String(explainer.error));
  }
  if (!Array.isArray(explainer.problems)) {
    throw new SplainError('Splain response has no problems list.');
  }
  if (explainer.problems.length > 0) {
    const slides = explainer.problems
      .map((item) => (item && item.slide != null ? String(item.slide) : ''))
      .filter(Boolean);
    throw new SplainError(
      'Splain reported ' +
        explainer.problems.length +
        ' problem(s)' +
        (slides.length ? ' on slide(s) ' + slides.join(', ') : '') +
        '.'
    );
  }

  const videoUrl = usableHttpUrl(explainer.video_url) || usableHttpUrl(explainer.url);
  if (!videoUrl) {
    throw new SplainError('Splain explainer has no usable video URL.');
  }
  const pageUrl = usableHttpUrl(explainer.url);
  return {
    id: typeof explainer.id === 'string' ? explainer.id : null,
    status: 'ready',
    videoUrl: videoUrl,
    pageUrl: pageUrl,
    videoIsMp4: Boolean(usableHttpUrl(explainer.video_url)),
    problems: [],
  };
}

export async function waitForExplainer(options) {
  const id = String(options.id || '').trim();
  const apiKey = String(options.apiKey || '').trim();
  if (!id) throw new SplainError('No explainer id to poll.');
  const baseUrl = options.baseUrl || SPLAIN_API_BASE;
  const intervalMs = options.pollIntervalMs || POLL_INTERVAL_MS;
  const timeoutMs = options.pollTimeoutMs || POLL_TIMEOUT_MS;
  const onStatus = typeof options.onStatus === 'function' ? options.onStatus : () => {};
  const deadline = Date.now() + timeoutMs;
  let lastStatus = null;

  while (true) {
    let explainer;
    try {
      explainer = await requestJson({
        method: 'GET',
        baseUrl: baseUrl,
        pathname: '/explainers/' + encodeURIComponent(id),
        apiKey: apiKey,
      });
    } catch (e) {
      const remaining = deadline - Date.now();
      if (e instanceof SplainError && e.statusCode === 429 && remaining > 0) {
        const waitMs = Math.min(Math.max((e.retryAfterSeconds || 5) * 1000, 1000), remaining);
        await sleep(waitMs);
        continue;
      }
      throw e;
    }

    if (!explainer || typeof explainer !== 'object') {
      throw new SplainError('Splain returned an empty poll response.');
    }
    const status = explainer.status;
    if (status !== lastStatus) {
      lastStatus = status;
      onStatus(status, explainer);
    }

    if (status === 'failed') {
      const reason = explainer.error ? String(explainer.error) : 'no error message';
      throw new SplainError('Splain generation failed for ' + id + ': ' + reason);
    }
    if (status === 'ready') {
      if (explainer.changing !== true) {
        return validateReadyExplainer(explainer);
      }
    } else if (status !== 'generating') {
      throw new SplainError('Splain returned an unknown status for ' + id + ': ' + String(status));
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new SplainError(
        'Timed out waiting for Splain explainer ' + id + ' (last status: ' + String(status) + ').'
      );
    }
    await sleep(Math.min(intervalMs, remaining));
  }
}

export async function runSplainSmoke(options) {
  options = options || {};
  const apiKey = String(
    options.apiKey != null ? options.apiKey : process.env.SPLAIN_API_KEY || ''
  ).trim();
  if (!apiKey) {
    throw new SplainError('SPLAIN_API_KEY در محیط تنظیم نشده است.');
  }
  const baseUrl = options.baseUrl || SPLAIN_API_BASE;
  const log = typeof options.log === 'function' ? options.log : console.log;

  log('Splain: ارسال یک توضیح‌گر محدود با متن نمونه...');
  const created = await createExplainer({
    apiKey: apiKey,
    baseUrl: baseUrl,
    idempotencyKey: options.idempotencyKey || IDEMPOTENCY_KEY,
  });
  log(
    'Splain: توضیح‌گر ساخته شد: ' +
      created.id +
      ' (وضعیت: ' +
      String(created.status || 'نامشخص') +
      ')'
  );

  const ready = await waitForExplainer({
    id: created.id,
    apiKey: apiKey,
    baseUrl: baseUrl,
    pollIntervalMs: options.pollIntervalMs,
    pollTimeoutMs: options.pollTimeoutMs,
    onStatus: (status) => {
      if (status === 'generating') log('Splain: وضعیت generating — در انتظار آماده شدن...');
      else if (status === 'ready') log('Splain: وضعیت ready');
      else if (status === 'failed') log('Splain: وضعیت failed');
      else log('Splain: وضعیت ' + String(status));
    },
  });

  log('Splain پاسخ داد: ویدیو آماده است.');
  log('نشانی ویدیو: ' + ready.videoUrl);
  if (ready.pageUrl && ready.pageUrl !== ready.videoUrl) {
    log('صفحه پخش: ' + ready.pageUrl);
  }
  return ready;
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runSplainSmoke().catch((e) => {
    console.error('❌ Splain: ' + String((e && e.message) || e));
    process.exitCode = 1;
  });
}
