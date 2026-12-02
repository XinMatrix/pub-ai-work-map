import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const [action, target, ...args] = process.argv.slice(2);
const supported = ['connect', 'where', 'check', 'mark', 'state', 'add', 'complete'];
if (!supported.includes(action) || !target) {
  console.error('用法：workmap.mjs connect <项目目录> [--init-only] 或 workmap.mjs <命令> <地图路径> [参数]');
  process.exit(1);
}
const connecting = action === 'connect';
const runtime = fileURLToPath(new URL(connecting ? '../../../connect.mjs' : '../../../coding.mjs', import.meta.url));
const result = spawnSync(process.execPath, [runtime, ...(connecting ? [target, ...args] : [target, action, ...args])],
  {stdio: 'inherit', windowsHide: true});
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
