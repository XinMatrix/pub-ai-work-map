import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const home = path.dirname(fileURLToPath(import.meta.url));
export const types = {
  document: ['文档', 'md txt rst doc docx odt pdf xls xlsx csv tsv ppt pptx odp rtf'],
  design: ['设计', 'svg psd ai fig sketch xd afdesign blend glb obj dwg dxf step stl'],
  image: ['图片', 'png jpg jpeg webp avif gif bmp tif tiff heic ico'],
  video: ['视频', 'mp4 webm mov mkv avi m4v'],
  audio: ['音频', 'mp3 wav flac m4a ogg aac'],
  page: ['网页', 'html htm'],
  archive: ['压缩包', 'zip 7z rar'],
};
const byExtension = new Map(Object.entries(types).flatMap(([kind, [, list]]) =>
  list.split(' ').map(extension => [extension, kind])));
const skipped = new Set(['node_modules', 'dist', 'dist-offline', 'build', 'out', 'venv',
  '__pycache__', 'cache', 'caches', 'coverage', 'backups', 'test-results', 'playwright-report']);
// 资料索引的三个大类。改这里就改根节点下面的分支。
const sections = [
  ['reference', '参考资料', '文档、说明与交接材料'],
  ['creation', '创作素材', '脚本、影像与整理稿'],
  ['materials', '项目原件', '底稿、实验与设计素材'],
];
const json = filename => JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
const guard = (root, target) => {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};
const sortName = (a, b) => a.localeCompare(b, 'zh-CN', { numeric: true });
const shortNames = new Set(['readme.md', 'agents.md']);
const hidden = name => name.startsWith('.') || skipped.has(name.toLowerCase());

function* files(root, warn, directory = root) {
  let entries;
  try {
    entries = fs.readdirSync(directory, {withFileTypes: true});
  } catch (error) {
    warn.push(`无法读取 ${directory}（${error.code ?? error.message}）`);
    return;
  }
  for (const entry of entries.sort((a, b) => sortName(a.name, b.name))) {
    if (hidden(entry.name) || entry.isSymbolicLink()) continue;
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* files(root, warn, filename);
    if (entry.isFile()) yield [filename, path.relative(root, filename).split(path.sep).join('/')];
  }
}

export function buildCatalog(configPath = path.join(home, 'sources.json')) {
  const config = json(configPath);
  const sourcePath = value => path.resolve(path.dirname(configPath), value);
  const records = new Map();
  const details = new Map();
  const paths = new Map();
  const sources = [];
  const warnings = [];
  const related = new Map();

  function add(id, parent, title, kind = 'group', extra = {}, detail = {}) {
    if (records.has(id)) throw new Error(`索引 ID 重复：${id}`);
    records.set(id, {id, parent, title, kind, ...extra});
    details.set(id, detail);
  }

  function connect(from, to) {
    if (from === to || !records.has(from) || !records.has(to)) return;
    for (const [a, b] of [[from, to], [to, from]]) {
      if (!related.has(a)) related.set(a, new Set());
      related.get(a).add(b);
    }
  }

  add('root', null, config.title ?? '资料', 'root', {summary: '从一个地方找回散落的文件'});
  for (const [id, title, summary] of sections) add(id, 'root', title, 'group', {summary});

  for (const collection of config.collections ?? []) {
    const folder = sourcePath(collection.path);
    if (!records.has(collection.under)) {
      warnings.push(`资料源 ${collection.title} 的上级不存在：${collection.under}`);
      continue;
    }
    let root;
    try {
      root = fs.realpathSync(folder);
      if (!fs.statSync(root).isDirectory()) throw new Error('路径不是文件夹');
    } catch (error) {
      warnings.push(`无法读取 ${collection.title}（${error.code ?? error.message}）`);
      continue;
    }
    const branch = `collection:${collection.id}`;
    const source = {title: collection.title, path: folder, total: 0};
    sources.push(source);
    add(branch, collection.under, collection.title, 'group', {}, {path: folder});
    for (const [filename, relative] of files(root, warnings)) {
      const extension = path.extname(filename).slice(1).toLowerCase();
      const kind = byExtension.get(extension);
      if (!kind) continue;
      const parts = relative.split('/');
      const topic = collection.groupBy === 'topic' && parts.length > 1 ? parts[0] : '';
      const topicId = topic ? `topic:${collection.id}:${topic}` : branch;
      if (!records.has(topicId)) add(topicId, branch, topic);
      const title = types[kind][0];
      const groupId = `type:${collection.id}:${topic}:${kind}`;
      if (!records.has(groupId)) add(groupId, topicId, title);
      const id = `file:${collection.id}:${relative}`;
      const basename = path.basename(filename);
      const label = title === '文档' && shortNames.has(basename.toLowerCase()) && parts.length > 1
        ? `${parts.at(-2)} · ${basename}` : basename;
      add(id, groupId, label, kind, {source: collection.title, location: relative, extension},
        {path: filename});
      paths.set(id, {root, filename, extension, kind});
      source.total++;
    }
  }

  for (const [id, list] of Object.entries(config.links ?? {})) {
    for (const target of list) {
      if (!records.has(id) || !records.has(target)) warnings.push(`关联节点不存在：${id} → ${target}`);
      else connect(id, target);
    }
  }

  return {
    index: {nodes: [...records.values()].map(record => related.has(record.id)
      ? {...record, related: [...related.get(record.id)]} : record), sources, warnings},
    detail(id) {
      const detail = details.get(id);
      if (!detail) return null;
      const file = this.file(id);
      if (paths.has(id) && !file) return null;
      const data = {...detail, related: [...(related.get(id) ?? [])]};
      if (file && ['md', 'txt', 'rst', 'csv', 'tsv'].includes(file.extension)) {
        const size = fs.statSync(file.filename).size;
        const limit = 128 * 1024;
        const buffer = Buffer.alloc(Math.min(size, limit));
        const fd = fs.openSync(file.filename, 'r');
        try {
          const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
          data.text = buffer.subarray(0, read).toString('utf8');
        } finally {
          fs.closeSync(fd);
        }
        data.truncated = size > limit;
      }
      return data;
    },
    file(id) {
      const entry = paths.get(id);
      if (!entry) return null;
      try {
        const filename = fs.realpathSync(entry.filename);
        if (guard(entry.root, filename) && fs.statSync(filename).isFile()) return {...entry, filename};
      } catch {
        // An indexed file may have been moved since the last refresh.
      }
      return null;
    },
    workMap: config.workMap ? sourcePath(config.workMap) : null,
  };
}
