import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {openCoding} from './coding.mjs';
import {dashboardPort, registerProject} from './project-registry.mjs';

function init(filename, title) {
  const branch = (id, text, kind = 'section', children = []) => ({data: {id, text, kind}, children});
  const map = {
    _protocol: 'work-map/1', app: title, current: null,
    root: {data: {text: title}, children: [
      branch('project-context', '项目概况', 'section', [
        branch('background', '背景与目标用途'), branch('customer', '客户画像'),
      ]),
      branch('delivery', '交付与时间', 'section', [
        branch('acceptance', '交付标准'), branch('schedule', '时间要求与里程碑'),
      ]),
      branch('people', '人员', 'people'),
      branch('meetings', '会议'),
      branch('resources', '项目资料索引', 'resources'),
      branch('development', '研发', 'module'),
    ]},
  };
  try {
    fs.writeFileSync(filename, JSON.stringify(map, null, 2) + '\n', {flag: 'wx'});
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return openCoding(filename);
}

async function probe(origin) {
  try {
    const response = await fetch(`${origin}/api/session`, {signal: AbortSignal.timeout(500)});
    return response.ok ? await response.json() : {};
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return null;
    if (error.name === 'TimeoutError') return {};
    throw error;
  }
}

async function connect() {
  const origin = `http://127.0.0.1:${dashboardPort}`;
  const session = await probe(origin);
  if (session?.dashboard) return origin;
  if (session !== null) throw new Error(`端口 ${dashboardPort} 上没有运行项目总控，请关闭旧版预览后重试。`);
  const server = fileURLToPath(new URL('./server.mjs', import.meta.url));
  const processHandle = spawn(process.execPath, [server], {
    detached: true, windowsHide: true, stdio: 'ignore',
  });
  let startupError;
  processHandle.on('error', error => { startupError = error; });
  processHandle.unref();
  for (let attempt = 0; attempt < 15; attempt++) {
    await delay(120);
    if (startupError) throw startupError;
    if ((await probe(origin))?.dashboard) return origin;
  }
  throw new Error('项目总控未响应。可直接运行 server.mjs 检查启动错误。');
}

async function main([directory = '.', ...options]) {
  if (directory === '--dashboard') {
    if (options.some(option => option !== '--open')) throw new Error('项目总控只接受 --open 选项');
    const url = `${await connect()}/projects/`;
    if (options.includes('--open') && process.platform === 'win32') {
      const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
        windowsHide: true, stdio: 'ignore',
      });
      await once(browser, 'spawn');
      browser.unref();
    }
    console.log(url);
    return;
  }
  let name;
  let slug;
  let initOnly = false;
  for (let i = 0; i < options.length; i++) {
    const option = options[i];
    if (option === '--init-only') initOnly = true;
    else if (option === '--slug' && options[i + 1]) slug = options[++i];
    else if (!option.startsWith('--') && name === undefined) name = option;
    else throw new Error(`未知参数：${option}`);
  }
  const root = fs.realpathSync(directory);
  const filename = path.join(root, 'work-map.json');
  const view = init(filename, name || path.basename(root));
  const project = view.index.live.project;
  if (initOnly) console.log(JSON.stringify({project, file: filename, url: null}));
  else {
    const entry = registerProject(filename, project, slug);
    const origin = await connect();
    console.log(JSON.stringify({project, file: filename, url: `${origin}/p/${entry.slug}/`, dashboard: `${origin}/projects/`}));
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.cause?.message ?? error.message);
    process.exitCode = 1;
  }
}
