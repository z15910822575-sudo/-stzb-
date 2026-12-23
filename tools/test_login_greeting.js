'use strict';

const assert = require('assert');
const net = require('net');
const { FrameParser, encodeUp } = require('../lib/protocol');

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function main() {
  const loginTcp = await availablePort();
  let gameTcp = await availablePort();
  while (gameTcp === loginTcp) gameTcp = await availablePort();
  process.env.GAME_TCP_COUNT = '1';
  const servers = require('../lib/tcp').startTcpServers({ host: '127.0.0.1', loginTcp, gameTcp });
  await new Promise((resolve, reject) => {
    servers.login.once('listening', resolve);
    servers.login.once('error', reject);
  });
  await new Promise((resolve, reject) => {
    const parser = new FrameParser('down');
    const socket = net.connect(gameTcp, '127.0.0.1');
    socket.setTimeout(3000, () => { socket.destroy(); reject(new Error('游戏服握手超时')); });
    socket.on('error', reject);
    socket.on('data', data => {
      try {
        const frames = parser.push(data);
        if (!frames.length) return;
        assert.strictEqual(frames[0].cmd, 98888);
        assert.strictEqual(frames[0].total, 56);
        socket.end();
        resolve();
      } catch (error) { socket.destroy(); reject(error); }
    });
  });
  await new Promise((resolve, reject) => {
    const parser = new FrameParser('down');
    const socket = net.connect(loginTcp, '127.0.0.1');
    const seen = [];
    socket.setTimeout(3000, () => { socket.destroy(); reject(new Error('登录握手超时')); });
    socket.on('error', reject);
    socket.on('data', data => {
      try {
        for (const frame of parser.push(data)) {
          seen.push(frame.cmd);
          if (seen.length === 1) {
            assert.strictEqual(frame.cmd, 98888);
            assert.strictEqual(frame.total, 56);
            socket.write(encodeUp(20003, { plain: '["8.1.1603670","zh_Hans",0]' }));
          } else {
            assert.deepStrictEqual(seen, [98888, 20003]);
            assert.strictEqual(JSON.parse(frame.plainText)[0], 0);
            socket.end();
            resolve();
          }
        }
      } catch (error) { socket.destroy(); reject(error); }
    });
  });
  servers.login.close();
  servers.games.forEach(server => server.close());
  console.log('PASS 登录服和游戏服先发握手，区服列表正常返回');
}

main().catch(error => { console.error(error); process.exit(1); });
