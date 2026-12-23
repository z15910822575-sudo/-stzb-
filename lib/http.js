'use strict';
/**
 * 极简 HTTP 路由 + 请求/响应捕获（用于日志面板）
 */

const logger = require('./logger');

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 12 * 1024 * 1024) {
        req.destroy();
        resolve('');
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}

function parseBody(raw, contentType = '') {
  if (!raw) return null;
  if (/json/i.test(contentType)) {
    try {
      return JSON.parse(raw);
    } catch (_) {
      return { _raw: raw, _error: 'JSON 解析失败' };
    }
  }
  if (/x-www-form-urlencoded/i.test(contentType)) {
    const out = {};
    for (const [k, v] of new URLSearchParams(raw)) out[k] = v;
    return out;
  }
  return { _raw: raw };
}

const truncate = (v, max = 4000) => {
  if (v == null) return v;
  if (typeof v === 'string') return v.length > max ? v.slice(0, max) + `…(+${v.length - max}字)` : v;
  try {
    const s = JSON.stringify(v);
    if (s && s.length > max) return { _truncated: true, _size: s.length, preview: s.slice(0, max) + '…' };
    return v;
  } catch (_) {
    return String(v);
  }
};

class Router {
  constructor(name) {
    this.name = name;
    this.routes = [];
  }

  add(method, pattern, handler, meta = {}) {
    const keys = [];
    const re = new RegExp(
      '^' +
        pattern
          .replace(/\/$/, '')
          .replace(/:([A-Za-z_]\w*)/g, (_, k) => {
            keys.push(k);
            return '([^/]+)';
          })
          .replace(/\*/g, '(.*)') +
        '/?$'
    );
    this.routes.push({ method: method.toUpperCase(), re, keys, handler, meta, pattern });
    return this;
  }

  get(p, h, m) {
    return this.add('GET', p, h, m);
  }
  post(p, h, m) {
    return this.add('POST', p, h, m);
  }

  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method.toUpperCase()) continue;
      const m = r.re.exec(pathname);
      if (m) {
        const params = {};
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
        return { route: r, params };
      }
    }
    return null;
  }
}

/**
 * 把 router 挂到 http server 上，并自动记日志
 * @param {import('http').Server} server
 * @param {Router} router
 * @param {{side:string, port:number, label:string}} info
 */
function attach(server, router, info) {
  server.on('request', async (req, res) => {
    const t0 = process.hrtime.bigint();

    // 允许跨域调用（方便在别的页面/工具里直接打这套 mock 接口）
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-Client-Sign, X-Common-SDK, X-Gas-Nonce, X-Gas-Timestamp, X-TASK-ID'
    );
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }

    // 面板可选 Basic Auth（公网部署时用 ADMIN_USER / ADMIN_PASS 开启）
    if (info.basicAuth) {
      const m = /^Basic\s+(.+)$/i.exec(req.headers.authorization || '');
      let ok = false;
      if (m) {
        const [u, p] = Buffer.from(m[1], 'base64').toString('utf8').split(':');
        ok = u === info.basicAuth.user && p === info.basicAuth.pass;
      }
      if (!ok) {
        res.writeHead(401, {
          'WWW-Authenticate': 'Basic realm="stzb-admin", charset="UTF-8"',
          'Content-Type': 'text/plain; charset=utf-8',
        });
        res.end('需要登录才能访问面板');
        return;
      }
    }

    let url;
    try {
      // 客户端的模板请求可能没有 Host 头，旧写法会 new URL(..., 'http://') 抛
      // ERR_INVALID_URL。HTTP 路由只使用 pathname/query，固定基址即可。
      url = new URL(req.url, 'http://127.0.0.1');
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('bad request url');
      return;
    }
    const rawBody =
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : '';
    const reqBody = parseBody(rawBody, req.headers['content-type'] || '');
    const hit = router.match(req.method, url.pathname);

    const capture = {
      status: 200,
      body: null,
      type: 'text/html; charset=utf-8',
      note: null,
    };

    const ctx = {
      req,
      res,
      url,
      params: hit ? hit.params : {},
      query: Object.fromEntries(url.searchParams),
      body: reqBody,
      rawBody,
      side: info.side,
      port: info.port,
      note(msg) {
        capture.note = msg;
      },
      json(obj, status = 200) {
        const buf = Buffer.from(JSON.stringify(obj), 'utf8');
        capture.status = status;
        capture.body = truncate(obj);
        capture.type = 'application/json; charset=utf-8';
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': buf.length,
          'Access-Control-Allow-Origin': '*',
        });
        res.end(buf);
      },
      html(str, status = 200) {
        const buf = Buffer.from(str, 'utf8');
        capture.status = status;
        capture.body = truncate(str, 600);
        capture.type = 'text/html; charset=utf-8';
        res.writeHead(status, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': buf.length,
        });
        res.end(buf);
      },
      text(str, type = 'text/plain; charset=utf-8', status = 200) {
        const buf = Buffer.from(str, 'utf8');
        capture.status = status;
        capture.body = truncate(str, 600);
        capture.type = type;
        res.writeHead(status, {
          'Content-Type': type,
          'Content-Length': buf.length,
        });
        res.end(buf);
      },
      buffer(buf, type, status = 200, filename) {
        capture.status = status;
        capture.body = `<binary ${buf.length} bytes>`;
        capture.type = type;
        const headers = {
          'Content-Type': type,
          'Content-Length': buf.length,
        };
        if (filename) headers['Content-Disposition'] = `attachment; filename="${filename}"`;
        res.writeHead(status, headers);
        res.end(buf);
      },
      redirect(loc, status = 302) {
        capture.status = status;
        capture.body = `<redirect → ${loc}>`;
        capture.type = 'text/html';
        res.writeHead(status, { Location: loc, 'Content-Length': 0 });
        res.end();
      },
      noContent(status = 204) {
        capture.status = status;
        capture.body = '';
        res.writeHead(status);
        res.end();
      },
    };

    let error = null;
    try {
      if (!hit) {
        capture.status = 404;
        capture.body = '404 not found';
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 not found: ' + url.pathname);
        capture.note = capture.note || '未实现该接口';
      } else {
        await hit.route.handler(ctx);
      }
    } catch (e) {
      error = e;
      capture.status = 500;
      capture.body = e.stack || e.message;
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ code: 500, msg: e.message }));
      }
    }

    const ms = Number(process.hrtime.bigint() - t0) / 1e6;

    // 面板自身的请求不进日志（否则会被 /style.css、/api/logs/stream 刷屏）
    if (info.side === 'admin' && !error && capture.status < 400) return;

    // 需要展示的请求头（文档里点名的几个签名头）
    const headers = {};
    for (const k of [
      'host',
      'user-agent',
      'content-type',
      'x-client-sign',
      'x-common-sdk',
      'x-gas-nonce',
      'x-gas-timestamp',
      'x-task-id',
      'x-requested-with',
      'x-ntes-orbit-id',
      'referer',
    ]) {
      if (req.headers[k]) headers[k] = req.headers[k];
    }

    // 登录链路全量 HTTP 追踪（排查“第一次登录失败”用）：游戏侧所有非 dev 请求都记一行
    try {
      if (info.side === 'game' && !/^\/api\/(dev|bridge_probe)\b/.test(url.pathname)
          && !/^\/portrait-assets\//.test(url.pathname)) {
        logger.trace('HTTP', {
          m: req.method,
          p: (url.pathname + (url.search || '')).slice(0, 130),
          st: capture.status,
          ms: Math.round(ms),
          ip: (req.socket.remoteAddress || '').replace('::ffff:', ''),
        });
      }
    } catch (_) {}

    // Login forms and responses can contain passwords, session IDs and device
    // credentials. Keep their bodies out of the shared log dashboard.
    const privateAuth = /^\/trade(?:\/|$)/.test(url.pathname) || /^\/api\/(shujie(?:\/|$)|wallet(?:\/|$)|auth\/(login|register|remembered|forget)|agent-portal\/|agents(?:\/|$)|pay\/agent-confirm)/.test(url.pathname);
    logger.http({
      side: info.side,
      port: info.port,
      label: info.label,
      method: req.method,
      path: privateAuth ? url.pathname : url.pathname + (url.search || ''),
      route: hit ? hit.route.pattern : null,
      status: capture.status,
      ms: Math.round(ms * 100) / 100,
      ip: (req.socket.remoteAddress || '').replace('::ffff:', ''),
      headers: privateAuth ? {} : headers,
      query: !privateAuth && Object.keys(ctx.query).length ? truncate(ctx.query) : undefined,
      // 上传大文件（客户端日志）时 requestBody 有 MB 级，必须截断，否则日志面板被撑爆
      requestBody: privateAuth ? undefined : (reqBody ? truncate(reqBody) : undefined),
      responseBody: privateAuth ? '[认证响应已隐藏]' : capture.body,
      responseType: capture.type,
      note: capture.note || undefined,
      level: error ? 'error' : capture.status >= 400 ? 'warn' : 'info',
    });
  });
}

module.exports = { Router, attach, readBody, truncate, parseBody };
