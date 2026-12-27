import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { noteRepo } from '../webui/home/webui-repos.mjs';
import { remoteControl, writeSetting } from '../webui/server/webui-remote.mjs';
import { startServer } from '../webui/server/webui-server.mjs';
import { writeState } from '../webui/setup/setup-state.mjs';
import { tailscaleStandIn } from './tailscale-stand-in.mjs';

const FASTER = 15;
const AS_DEMO = ['-c', 'user.name=Pat Example', '-c', 'user.email=pat@example.test'];
const RECIPES = {
  'package.json': `${JSON.stringify({ name: 'recipes', version: '1.0.0', type: 'module' }, null, 2)}\n`,
  'README.md': '# Recipes\n\nA list of recipes, by season.\n',
  'src/recipes.js': "export const recipes = ['Soup', 'Pie'];\n",
};

const awakeChild = () => Object.assign(new EventEmitter(), { kill: () => true, unref: () => {} });

function writeRecipes(dir) {
  const root = path.join(dir, 'recipes');
  for (const [file, text] of Object.entries(RECIPES)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore', windowsHide: true });
  writeState(root, { closed: true });
  git('init', '--quiet', '--initial-branch', 'main');
  git('add', '.');
  git(...AS_DEMO, 'commit', '--quiet', '--no-gpg-sign', '-m', 'Recipes');
  return root;
}

export async function startRemotePair({ root, dir, on = false, tailscale = {}, options = {} }) {
  const home = path.join(dir, 'user');
  mkdirSync(home, { recursive: true });
  const standIn = tailscaleStandIn({ proxy: true, ...tailscale });
  const gate = await standIn.ready;
  writeSetting(home, { on });
  const servers = [];
  const start = async (repo) => {
    let server = null;
    const remote = remoteControl({
      home,
      root: repo,
      port: () => Number(new URL(server.url).port),
      run: standIn.run,
      spawn: awakeChild,
      now: () => Date.now() * FASTER,
    });
    server = await startServer({ root: repo, home, port: 0, remote, ...options });
    servers.push(server);
    noteRepo({ home, root: repo, port: Number(new URL(server.url).port) });
    await server.loaded();
    return server;
  };
  const own = await start(root);
  const other = await start(writeRecipes(dir));
  return {
    home,
    standIn,
    gate,
    url: own.url,
    otherUrl: other.url,
    address: `${standIn.address(443)}/`,
    otherAddress: `${standIn.address(8443)}/`,
    close: async () => {
      await Promise.all(servers.map((server) => server.close()));
      await standIn.close();
    },
  };
}
