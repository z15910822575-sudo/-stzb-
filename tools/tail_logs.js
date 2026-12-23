/**
 * 打印远端日志面板的帧序列（方向 / 命令 / payload 摘要 / note），
 * 用来定位客户端卡在哪个协议上反复重试。
 *
 * 用法：
 *   node tools/tail_logs.js [条数] [过滤命令号或关键字]
 *   node tools/tail_logs.js 150
 *   node tools/tail_logs.js 300 4968
 */
const http = require('http');

const limit = Number(process.argv[2] || 120);
const filter = process.argv[3] || '';
const auth = 'Basic ' + Buffer.from('admin:FzfXtjWpFTP2').toString('base64');

const req = http.request(
  { host: '127.0.0.1', port: 9000, path: `/api/logs?limit=${limit}`, headers: { Authorization: auth } },
  (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => {
      let j;
      try { j = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) {
        console.log('解析失败:', Buffer.concat(chunks).toString('utf8').slice(0, 300));
        return;
      }
      const rows = (j.logs || []).slice().sort((a, b) => a.ts - b.ts);
      const counter = new Map();
      for (const l of rows) {
        if (l.channel !== 'tcp') {
          console.log(`${new Date(l.ts).toTimeString().slice(0, 8)} [${l.channel}/${l.level}] ${String(l.message || '').slice(0, 200)}`);
          continue;
        }
        const k = `${l.direction}:${l.cmd}`;
        counter.set(k, (counter.get(k) || 0) + 1);
        if (filter && String(l.cmd) !== filter && !String(l.cmdName || '').includes(filter)) continue;
        const t = new Date(l.ts).toTimeString().slice(0, 8);
        const p = String(l.payload || '').replace(/\s+/g, ' ');
        const shown = p.length > 180 ? p.slice(0, 180) + '…' : p;
        console.log(`${t} ${l.direction === 'in' ? '→' : '←'} ${l.cmd} ${l.cmdName || ''} ${shown}   ${l.note ? '// ' + String(l.note).slice(0, 60) : ''}`);
      }
      console.log('--- 帧统计（方向:命令 = 次数）---');
      for (const [k, v] of [...counter.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${k} = ${v}`);
      if (j.stats) console.log('stats', JSON.stringify(j.stats));
    });
  }
);
req.on('error', (e) => console.log('请求失败:', e.message));
req.end();
