import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { buildCatalog, home } from './catalog.mjs';
import { openCoding } from './coding.mjs';
import { dashboardPort, projectKey, readProjects, validSlug } from './project-registry.mjs';

const port = dashboardPort;
const origin = `http://127.0.0.1:${port}`;
const mapOption = process.argv.indexOf('--map');
if (mapOption >= 0 && !process.argv[mapOption + 1]) throw new Error('--map 需要工作地图文件路径');
const codingPath = mapOption < 0
  ? path.join(home, 'demo', 'jog-log', 'work-map.json')
  : path.resolve(process.argv[mapOption + 1]);
const sessionKey = projectKey(codingPath);
let catalog;
const library = () => (catalog ??= buildCatalog());
const codingCache = new Map();
function coding(filename = codingPath) {
  const {mtimeMs, ctimeMs, size} = fs.statSync(filename);
  const version = `${mtimeMs}:${ctimeMs}:${size}`;
  const cached = codingCache.get(filename);
  if (cached?.index.revision === version) return cached;
  const map = openCoding(filename);
  map.index.revision = version;
  codingCache.set(filename, map);
  return map;
}

function projectList() {
  return readProjects().map(({slug, title, file}) => {
    const href = `/p/${slug}/`;
    try {
      const {nodes, live} = coding(file).index;
      const current = nodes.find(node => node.id === live.current);
      return {slug, href, title: live.project, updatedAt: live.updatedAt,
        current: current?.title, state: current?.state, completed: nodes.filter(node => node.state === 'done').length};
    } catch {
      return {slug, href, title, unavailable: true};
    }
  });
}
if (process.argv.includes('--check')) {
  console.log(coding().index.live.project, '·', coding().index.nodes.length, '个工作节点');
  catalog = library();
  console.table(catalog.index.sources);
  console.log(`索引节点：${catalog.index.nodes.length}`);
  for (const message of catalog.index.warnings) console.warn(message);
  process.exit(0);
}

const contentTypes = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  svg: 'image/svg+xml', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
  pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav',
  ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac',
};
const inlineTypes = new Set(['png', 'jpg', 'jpeg', 'svg', 'gif', 'webp', 'avif', 'bmp',
  'pdf', 'mp4', 'webm', 'mp3', 'wav', 'ogg', 'm4a', 'flac']);
const staticRoutes = new Map([
  ['/', 'index.html'], ['/library/', 'index.html'], ['/map.js', 'map.js'], ['/style.css', 'style.css'],
  ['/projects/', 'projects.html'], ['/projects.js', 'projects.js'], ['/fullscreen.js', 'fullscreen.js'],
  ['/work/', 'prototype/index.html'],
  ...['simpleMindMap.esm.min.js', 'simpleMindMap.esm.min.css', 'themes.esm.min.js']
    .map(file => [`/vendor/${file}`, `prototype/vendor/${file}`]),
]);

function send(res, status, body) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(body));
}

function serveFile(req, res, filename, extension, download = false) {
  const {size} = fs.statSync(filename);
  const headers = {
    'Content-Type': download ? 'application/octet-stream' : contentTypes[extension] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
  };
  if (download) {
    const name = encodeURIComponent(path.basename(filename)).replace(/'/g, '%27');
    headers['Content-Disposition'] = `attachment; filename*=UTF-8''${name}`;
  } else if (extension === 'svg') {
    headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
  }
  let start = 0;
  let end = size - 1;
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(Number(match[2]), end);
    } else if (match?.[2]) {
      start = Math.max(0, size - Number(match[2]));
    }
    if (!match || (!match[1] && !match[2]) || start > end) {
      res.writeHead(416, {'Content-Range': `bytes */${size}`});
      return res.end();
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD' || !size) return res.end();
  const stream = fs.createReadStream(filename, {start, end});
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

const server = http.createServer((req, res) => {
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) {
    return send(res, 403, {error: '请从本机地址打开资料导图'});
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  try {
    const url = new URL(req.url, origin);
    if (req.method === 'POST' && url.pathname === '/api/refresh') {
      if (![origin, `http://localhost:${port}`].includes(req.headers.origin)) {
        return send(res, 403, {error: '请从资料导图发起刷新'});
      }
      catalog = buildCatalog();
      return send(res, 200, catalog.index);
    }
    if (!['GET', 'HEAD'].includes(req.method)) return send(res, 405, {error: '请求方法不支持'});
    const id = url.searchParams.get('id');
    let route = url.pathname;
    let projectFile;
    let projectSlug;
    if (route.startsWith('/p/')) {
      const match = /^\/p\/([^/]+)(\/.*)?$/.exec(route);
      const slug = match?.[1];
      const project = validSlug(slug) && readProjects().find(entry => entry.slug === slug);
      if (!project) return send(res, 404, {error: '项目未登记'});
      if (!match[2]) {
        res.writeHead(308, {Location: `/p/${slug}/${url.search}`});
        return res.end();
      }
      projectFile = project.file;
      projectSlug = slug;
      route = match[2];
      if (!['/', '/api/coding', '/api/coding-detail', '/api/coding-file'].includes(route)) {
        return send(res, 404, {error: '项目页面不存在'});
      }
    }
    if (route === '/projects') {
      res.writeHead(308, {Location: '/projects/'});
      return res.end();
    }
    if (route === '/api/session') return send(res, 200, {key: sessionKey, dashboard: mapOption < 0});
    if (route === '/api/projects') return send(res, 200, projectList());
    if (route === '/api/catalog') return send(res, 200, library().index);
    if (route === '/api/coding') return send(res, 200, coding(projectFile).index);
    if (['/api/detail', '/api/coding-detail'].includes(route)) {
      const detail = (route === '/api/coding-detail' ? coding(projectFile) : library()).detail(id);
      return send(res, detail ? 200 : 404, detail ?? {error: '找不到该节点'});
    }
    if (['/api/file', '/api/coding-file'].includes(route)) {
      const file = (route === '/api/coding-file' ? coding(projectFile) : library()).file(id);
      if (!file) return send(res, 404, {error: '文件已经移动或未被索引，请刷新资料'});
      return serveFile(req, res, file.filename, file.extension,
        url.searchParams.has('download') || !inlineTypes.has(file.extension));
    }
    if (route === '/work-map.json') {
      const legacyMap = library().workMap;
      const filename = legacyMap && fs.existsSync(legacyMap)
        ? legacyMap : path.join(home, 'prototype', 'work-map.json');
      return serveFile(req, res, filename, 'json');
    }
    if (staticRoutes.has(route)) {
      const filename = path.join(home, staticRoutes.get(route));
      return serveFile(req, res, filename, path.extname(filename).slice(1));
    }
    return send(res, 404, {error: '页面不存在'});
  } catch (error) {
    console.error(error);
    if (res.headersSent) return res.destroy();
    return send(res, 500, {error: '读取失败，请检查本地服务终端'});
  }
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已占用。若导图已启动，打开 ${origin}/ 即可。` : error.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log(`AI 编码工作地图 · ${origin}/projects/`);
  console.log(`跟踪 ${codingPath} · Ctrl+C 停止`);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const browserUrl = mapOption < 0 ? `${origin}/projects/` : origin;
    const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', browserUrl], {
      windowsHide: true, stdio: 'ignore',
    });
    browser.on('error', error => console.warn(`请手动打开页面（${error.message}）`));
  }
});
