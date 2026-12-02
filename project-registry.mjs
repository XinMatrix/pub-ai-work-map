import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export const dashboardPort = Number(process.env.WORK_MAP_PORT || 8917);
const registryFile = path.resolve(process.env.WORK_MAP_REGISTRY
  || fileURLToPath(new URL('./project-registry.json', import.meta.url)));
const home = fileURLToPath(new URL('./', import.meta.url));
// 登记表里的 file 可以是绝对路径，也可以是相对包目录的路径——后者才能跟着仓库走。
const resolveFile = file => path.isAbsolute(file) ? file : path.resolve(home, file);
const storeFile = file => file.startsWith(home)
  ? path.relative(home, file).split(path.sep).join('/') : file;
export const slugPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const validSlug = slug => typeof slug === 'string' && slug.length <= 48 && slugPattern.test(slug);

export function projectKey(filename) {
  const absolute = fs.realpathSync(filename);
  return createHash('sha256').update(process.platform === 'win32' ? absolute.toLowerCase() : absolute).digest('hex');
}

export function readProjects() {
  try {
    const projects = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
    if (!Array.isArray(projects)) throw new Error('项目列表必须为数组');
    const slugs = new Set();
    const resolved = [];
    for (const {slug, title, file} of projects) {
      if (!validSlug(slug) || slugs.has(slug) || typeof file !== 'string' || !file) {
        throw new Error(`项目登记无效：${slug}`);
      }
      slugs.add(slug);
      resolved.push({slug, title, file: resolveFile(file)});
    }
    return resolved;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export function registerProject(filename, title, requestedSlug) {
  const file = fs.realpathSync(filename);
  const key = projectKey(file);
  if (requestedSlug !== undefined && !validSlug(requestedSlug)) {
    throw new Error('项目短链接须以英文字母开头，可用小写英文字母、数字和连字符，最长 48 字符');
  }
  const lock = `${registryFile}.lock`;
  const temp = `${registryFile}.${process.pid}.tmp`;
  const fd = fs.openSync(lock, 'wx');
  try {
    const projects = readProjects();
    const existing = projects.find(project => {
      try { return projectKey(project.file) === key; }
      catch { return false; }
    });
    if (existing) {
      if (requestedSlug && requestedSlug !== existing.slug) {
        throw new Error(`该项目已登记为 /p/${existing.slug}/`);
      }
      return existing;
    }
    const directory = path.basename(path.dirname(file)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const base = validSlug(directory) ? directory : `project-${key.slice(0, 8)}`;
    const occupied = new Set(projects.map(project => project.slug));
    if (requestedSlug && occupied.has(requestedSlug)) throw new Error(`项目短链接已占用：${requestedSlug}`);
    let slug = requestedSlug ?? base;
    for (let count = 2; occupied.has(slug); count++) {
      const suffix = `-${count}`;
      slug = base.slice(0, 48 - suffix.length).replace(/-+$/, '') + suffix;
    }
    const project = {slug, title, file: storeFile(file)};
    projects.push(project);
    fs.writeFileSync(temp, JSON.stringify(projects, null, 2) + '\n', {flag: 'wx'});
    fs.renameSync(temp, registryFile);
    return project;
  } finally {
    fs.closeSync(fd);
    fs.rmSync(lock, {force: true});
    fs.rmSync(temp, {force: true});
  }
}
