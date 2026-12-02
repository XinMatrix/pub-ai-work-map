import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const allowed = {
  document: 'md txt rst pdf doc docx xlsx csv tsv pptx',
  image: 'png jpg jpeg svg gif webp avif bmp',
  design: 'fig sketch psd ai xd',
  video: 'mp4 webm mov',
  audio: 'mp3 wav ogg m4a flac',
};
const extensions = new Map(Object.entries(allowed).flatMap(([kind, values]) =>
  values.split(' ').map(extension => [extension, kind])));
const states = ['todo', 'doing', 'done', 'discarded'];
const completionFields = ['input', 'output', 'verification', 'limitations'];
const containers = new Set(['section', 'module', 'group', 'people', 'resources']);

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function visibleNodes(nodes, current) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const incoming = new Map();
  for (const node of nodes) {
    for (const id of node.related ?? []) {
      if (!incoming.has(id)) incoming.set(id, []);
      incoming.get(id).push(node.id);
    }
  }
  const pending = nodes.filter(node => !containers.has(node.kind) || node.id === current ||
    node.described || node.href || node.location || node.state ||
    (node.kind !== 'resources' && node.kind !== 'people' && typeof node.summary === 'string' && node.summary.trim()))
    .map(node => node.id);
  const visible = new Set();
  for (let i = 0; i < pending.length; i++) {
    const id = pending[i];
    if (visible.has(id)) continue;
    visible.add(id);
    const node = byId.get(id);
    if (node.parent) pending.push(node.parent);
    pending.push(...(incoming.get(id) ?? []));
  }
  return visible;
}

function readCompletion(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const completion = {};
  for (const field of completionFields) {
    if (typeof value[field] === 'string' && value[field].trim()) completion[field] = value[field].trim();
  }
  if (Array.isArray(value.evidence)) {
    completion.evidence = value.evidence.filter(id => typeof id === 'string' && id.trim());
  }
  return Object.keys(completion).length ? completion : undefined;
}

function projectFile(root, relative) {
  if (!relative || path.isAbsolute(relative)) return null;
  if (relative.split(/[\\/]/).some(part => part.startsWith('.') || part.toLowerCase() === 'node_modules')) return null;
  const extension = path.extname(relative).slice(1).toLowerCase();
  const kind = extensions.get(extension);
  if (!kind) return null;
  try {
    const filename = fs.realpathSync(path.resolve(root, relative));
    const location = path.relative(root, filename);
    if (path.isAbsolute(location) || location === '..' || location.split(path.sep).some(part => part.startsWith('.'))) return null;
    if (fs.statSync(filename).isFile()) return {filename, extension, kind};
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) throw error;
  }
  return null;
}

export function openCoding(filename) {
  const map = JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
  if (!map.root || typeof map.root !== 'object') throw new Error('工作地图缺少根节点 root');
  const root = fs.realpathSync(path.dirname(filename));
  const nodes = [];
  const byId = new Map();
  const byName = new Map();
  const byRef = new Map();
  const details = new Map();
  const warnings = [];

  function visit(node, parent) {
    const data = node.data ?? {};
    const title = data.text;
    if (typeof title !== 'string' || !title.trim()) throw new Error('节点缺少名称 data.text');
    if (node.children != null && !Array.isArray(node.children)) throw new Error(`节点 ${title} 的 children 必须是数组`);
    const ref = data.id ?? title;
    if (typeof ref !== 'string' || !ref.trim()) throw new Error(`节点 ${title} 的标识必须是非空字符串`);
    const id = parent ? `work:${ref}` : 'root';
    if (byRef.has(ref)) throw new Error(`节点标识重复：${ref}。同名节点可设置不同的 data.id。`);
    if (data.state && !states.includes(data.state)) throw new Error(`节点 ${title} 的状态无效`);
    if (data.discardedOn !== undefined && !isCalendarDate(data.discardedOn)) throw new Error(`节点 ${title} 的废弃日期无效`);
    if (data.weight && !['core', 'opt'].includes(data.weight)) throw new Error(`节点 ${title} 的重要性无效`);
    byId.set(id, node);
    byRef.set(ref, id);
    const peers = byName.get(title) ?? [];
    peers.push(id);
    byName.set(title, peers);

    const file = projectFile(root, data.file);
    if (data.file && !file) warnings.push(`${title}的附件无法读取：${data.file}`);
    let href;
    if (data.url) {
      try {
        const url = new URL(data.url);
        if (['https:', 'http:'].includes(url.protocol)) href = url.href;
      } catch {
        // A malformed link remains plain text in the details panel.
      }
      if (!href) warnings.push(`${title}的链接无效：${data.url}`);
    }
    const kind = parent ? file?.kind ?? (data.kind || (href ? 'repo' : 'task')) : 'root';
    nodes.push({id, parent, title, kind, summary: data.summary,
      role: kind === 'person' && typeof data.role === 'string' ? data.role : undefined, date: data.date,
      state: data.state ?? (kind === 'task' ? 'todo' : undefined), weight: data.weight,
      discardedOn: data.state === 'discarded' ? data.discardedOn : undefined,
      level: data.level, gap: Boolean(data.gap), extension: file?.extension, described: typeof data.note === 'string' && Boolean(data.note.trim()),
      href, location: data.file, aliases: data.url});
    const contacts = data.contacts && typeof data.contacts === 'object' && !Array.isArray(data.contacts)
      ? Object.entries(data.contacts).filter(([, value]) => typeof value === 'string' && value.trim()) : [];
    const profile = kind === 'person' ? {
      contacts,
      responsibilities: Array.isArray(data.responsibilities)
        ? data.responsibilities.filter(value => typeof value === 'string' && value.trim()) : [],
    } : {};
    details.set(id, {note: data.note, path: file?.filename, related: [],
      completion: readCompletion(data.completion), ...profile});
    for (const child of node.children ?? []) visit(child, id);
  }
  visit(map.root, null);

  function lookup(ref) {
    if (byRef.has(ref)) return byRef.get(ref);
    const candidates = byName.get(ref);
    if (candidates?.length === 1) return candidates[0];
    return null;
  }

  const reported = map.current ? lookup(map.current) : null;
  const current = byId.get(reported)?.data.state === 'discarded' ? null : reported;
  if (map.current && !reported) warnings.push(`当前位置「${map.current}」没有对应节点`);
  if (reported && !current) warnings.push(`当前位置「${map.current}」已废弃，请重新报位`);
  const nodeIndex = new Map(nodes.map(record => [record.id, record]));
  const assets = nodes.filter(record => record.location || record.href || ['document', 'design'].includes(record.kind));
  function alreadyBelow(child, ancestor) {
    for (let item = child; item?.parent; item = nodeIndex.get(item.parent)) {
      if (item.parent === ancestor) return true;
    }
    return false;
  }
  for (const record of nodes) {
    const refs = byId.get(record.id).data.related ?? [];
    if (!Array.isArray(refs)) throw new Error(`${record.title}的关联标识必须写成数组`);
    const related = new Set();
    for (const ref of refs) {
      const id = lookup(ref);
      if (!id) warnings.push(`${record.title}的关联节点不存在：${ref}`);
      else if (id !== record.id && !alreadyBelow(nodeIndex.get(id), record.id)) related.add(id);
    }
    if (record.kind === 'resources') {
      for (const asset of assets) if (asset.id !== record.id && !alreadyBelow(asset, record.id)) related.add(asset.id);
    }
    if (related.size) record.related = [...related];
    const detail = details.get(record.id);
    detail.related = record.related ?? [];
    if (detail.completion?.evidence) {
      const evidence = new Set();
      for (const ref of detail.completion.evidence) {
        const id = lookup(ref);
        if (!id) warnings.push(`${record.title}的完成依据不存在：${ref}`);
        else if (id !== record.id) evidence.add(id);
      }
      detail.completion.evidence = [...evidence];
    }
  }
  const visible = visibleNodes(nodes, current);
  const shown = nodes.filter(record => visible.has(record.id));
  for (const record of shown) {
    const detail = details.get(record.id);
    detail.related = detail.related.filter(id => visible.has(id));
    if (record.related) record.related = detail.related;
    if (detail.completion?.evidence) {
      detail.completion.evidence = detail.completion.evidence.filter(id => visible.has(id));
    }
  }
  return {
    map, byId, lookup,
    index: {nodes: shown, sources: [], warnings, live: {current, updatedAt: map.updatedAt,
      demo: map.demo === true, project: map.app || nodes[0].title}},
    detail(id) {
      if (!visible.has(id)) return null;
      const result = {...details.get(id)};
      const file = this.file(id);
      if (file && ['md', 'txt', 'rst', 'csv', 'tsv'].includes(file.extension)) {
        const limit = 128 * 1024;
        const fd = fs.openSync(file.filename, 'r');
        try {
          const length = fs.fstatSync(fd).size;
          const bytes = Buffer.alloc(Math.min(length, limit));
          const read = bytes.length ? fs.readSync(fd, bytes, 0, bytes.length, 0) : 0;
          result.text = bytes.subarray(0, read).toString('utf8');
          result.truncated = length > limit;
        } finally {
          fs.closeSync(fd);
        }
      }
      return result;
    },
    file(id) {
      return projectFile(root, byId.get(id)?.data.file);
    },
  };
}

function main([name, action, ref, value, date]) {
  if (!name || !['where', 'check', 'mark', 'state', 'add', 'complete'].includes(action)) {
    throw new Error('用法：node coding.mjs <work-map.json> where|check|mark <节点>|state <节点> <状态>|add <父节点> <新节点>|complete <节点> <完成记录 JSON>');
  }
  const filename = path.resolve(name);
  if (['where', 'check'].includes(action)) {
    const view = openCoding(filename);
    console.log(view.index.live.project, '·', view.map.current || '等待 AI 报位', '·', view.index.nodes.length, '个节点');
    for (const warning of view.index.warnings) console.warn(warning);
    return;
  }
  const lock = `${filename}.lock`;
  const tmp = `${filename}.${process.pid}.tmp`;
  const fd = fs.openSync(lock, 'wx');
  try {
    const view = openCoding(filename);
    const id = view.lookup(ref);
    const node = view.byId.get(id);
    if (!node) throw new Error(`节点不存在或名称不唯一：${ref}`);
    if (node.data.state === 'discarded' && (action === 'mark' || action === 'complete')) {
      throw new Error(`节点「${node.data.text}」已废弃，请先用 state 明确恢复其状态`);
    }
    if (action === 'mark') {
      view.map.current = node.data.id ?? node.data.text;
      if (node.data.state !== 'done') node.data.state = 'doing';
    }
    if (action === 'state') {
      if (!states.includes(value)) throw new Error(`状态必须是 ${states.join('、')}`);
      if (date !== undefined && (value !== 'discarded' || !isCalendarDate(date))) {
        throw new Error('废弃日期必须是有效的 YYYY-MM-DD，且仅用于 discarded 状态');
      }
      node.data.state = value;
      if (value === 'discarded') {
        if (date) node.data.discardedOn = date;
        if (view.lookup(view.map.current) === id) delete view.map.current;
      } else delete node.data.discardedOn;
    }
    if (action === 'complete') {
      if (!value) throw new Error('请提供完成记录 JSON 文件');
      const completion = readCompletion(JSON.parse(fs.readFileSync(path.resolve(value), 'utf8').replace(/^\uFEFF/, '')));
      if (!completion?.input || !completion.output || !completion.verification) {
        throw new Error('完成记录需填写 input、output 和 verification');
      }
      for (const ref of completion.evidence ?? []) {
        const sourceId = view.lookup(ref);
        if (!sourceId || view.byId.get(sourceId) === node) throw new Error(`无效的完成依据：${ref}`);
      }
      node.data.completion = completion;
      node.data.state = 'done';
    }
    if (action === 'add') {
      if (!value?.trim() || view.lookup(value)) throw new Error('请输入唯一的新节点名称');
      (node.children ??= []).push({data: {text: value, state: 'todo'}});
    }
    view.map.updatedAt = new Date().toISOString();
    fs.writeFileSync(tmp, JSON.stringify(view.map, null, 2) + '\n', {flag: 'wx'});
    fs.renameSync(tmp, filename);
    console.log(action === 'add' ? value : node.data.text, '·', action === 'state' ? value : action);
  } finally {
    fs.closeSync(fd);
    fs.rmSync(lock, {force: true});
    fs.rmSync(tmp, {force: true});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.code === 'EEXIST' ? '地图正在写入，稍后重试。若上次运行中断，请确认写入已停止再清理 .lock 文件。' : error.message);
    process.exitCode = 1;
  }
}
