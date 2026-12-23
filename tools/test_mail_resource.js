'use strict';
/**
 * GM 邮件发放四项资源（1木 2石 3铁 4粮）集成测试。
 * 覆盖：接口校验、附件编码、raiseCap 上限提升、领取全额到账、截断防护、普通邮件隔离、批量领取、重复领取、持久化。
 *   node tools/test_mail_resource.js [线上代码目录]
 * 第二参数可选：把该目录的 lib/tcp.js 与 lib/routes-admin.js 覆盖到隔离目录，用于验证线上部署版本。
 */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
// 隔离目录由外部 shell 预先搭建并作为 argv[2] 传入（规避沙箱对脚本内 fs.cpSync 的拦截）。
// argv[3] 可选：线上代码目录，覆盖 lib/tcp.js 与 lib/routes-admin.js 以验证部署版本。
const extDir = !!process.argv[2];
const tmp = path.resolve(process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'mail-res-test-')));
try {
  const online = process.argv[3];
  if (online) for (const f of ['lib/tcp.js', 'lib/routes-admin.js']) fs.copyFileSync(path.join(online, f), path.join(tmp, f));
  fs.writeFileSync(path.join(tmp, 'data/servers.json'), JSON.stringify([{ id: 1, name: '测试服', status: 'smooth' }]));

  const chars = JSON.parse(fs.readFileSync(path.join(tmp, 'data/characters.json')));
  const base = Object.values(chars)[0];
  // 四项资源给一个较低的初始值和上限（98.5 万），验证发 500 万是否被截断
  const c = {
    ...base, userid: 990002, serverId: 1, name: '资源邮件测试', unionId: 0, items: [],
    res: { ...base.res, wood: 100000, stone: 200000, iron: 300000, food: 400000,
           woodMax: 985000, stoneMax: 985000, ironMax: 985000, foodMax: 985000, hufu: 0, yufu: 0 },
  };
  fs.writeFileSync(path.join(tmp, 'data/characters.json'), JSON.stringify({ '990002:1': c }));
  fs.writeFileSync(path.join(tmp, 'data/mail.json'), JSON.stringify({ '990002:1': { mails: [], seq: 1 } }));

  const file = path.join(tmp, 'lib/tcp.js'), mod = new Module(file, module);
  mod.filename = file; mod.paths = Module._nodeModulePaths(path.dirname(file));
  mod._compile(fs.readFileSync(file, 'utf8') + '\nmodule.exports.testHandlers=gameHandlers;', file);
  const world = require(path.join(tmp, 'lib/world')), mail = require(path.join(tmp, 'lib/mail'));
  const h = mod.exports.testHandlers({ sdkuid: 990002, serverId: 1, nickname: '资源邮件测试' });
  const router = require(path.join(tmp, 'lib/routes-admin')).buildAdminRouter({});
  function send(body) {
    let out;
    router.match('POST', '/api/gm/mail').route.handler({ body: { userid: 990002, serverId: 1, ...body }, json: (data, status = 200) => out = { data, status }, note() {} });
    return out;
  }
  const res = () => world.getCharacter(990002, 1).res;

  // --- 1. 数量校验：负数 / 小数 / 超大 / 非数字都拒绝 ---
  for (const bad of [-1, 1.5, Infinity, 1e13]) {
    const r = send({ wood: bad });
    assert.equal(r.status, 400, `wood=${bad} 应被拒绝`);
  }

  // --- 2. 发资源邮件：附件编码 + raiseCap 上限提升 ---
  const sent = send({ wood: 5000000, stone: 5000000, iron: 5000000, food: 5000000, title: '资源包' });
  assert(sent.data.ok, '发送应成功');
  assert.equal(sent.data.status, undefined);
  assert.deepEqual(sent.data.resAmount, { wood: 5000000, stone: 5000000, iron: 5000000, food: 5000000 });
  const id = sent.data.mailId;
  // 204 [2] 附件串必须是资源域 id 1/2/3/4
  const rewardStr = mail.info(990002, 1, id)[2];
  assert(rewardStr.includes('1,5000000;'), '木材附件应为 1,5000000');
  assert(rewardStr.includes('2,5000000;'), '石料附件应为 2,5000000');
  assert(rewardStr.includes('3,5000000;'), '铁矿附件应为 3,5000000');
  assert(rewardStr.includes('4,5000000;'), '粮草附件应为 4,5000000');
  // 附件元数据保留在服务端，正文不显示协议标签。
  const bodyStr = mail.info(990002, 1, id)[1];
  assert(!bodyStr.includes('grant_mail_attachments'), '正文不能显示附件标签');
  assert(mail.list(990002, 1).find(m => m.id === id).body.includes('resource,1,5000000;'));
  // raiseCap 已把上限提到 当前值+发放量
  assert.equal(res().woodMax, 100000 + 5000000, 'woodMax 应提升');
  assert.equal(res().foodMax, 400000 + 5000000, 'foodMax 应提升');
  // 发信时资源不提前到账
  assert.equal(res().wood, 100000, '发信时不应提前加资源');
  assert.equal(res().food, 400000);

  // --- 3. 领取：四项资源全额到账，不被原 98.5 万上限截断 ---
  h[208]([id]);
  assert.equal(res().wood, 5100000, '木材应全额到账 510 万');
  assert.equal(res().stone, 5200000);
  assert.equal(res().iron, 5300000);
  assert.equal(res().food, 5400000);
  const ar = world.getCharacter(990002, 1);
  assert(!(ar.items || []).some(i => [1, 2, 3, 4].includes(i.itemId || i.item_id)), '资源不能进背包');

  // --- 4. 重复领取不得重复到账 ---
  h[208]([id]);
  assert.equal(res().wood, 5100000, '重复领取不得加资源');

  // --- 5. raiseCap=false：上限不提升，领取时按原上限截断 ---
  const noCap = send({ iron: 9000000, title: '不提上限', raiseCap: false });
  assert(noCap.data.ok);
  assert.equal(noCap.data.capRaised && Object.keys(noCap.data.capRaised).length, 0, 'raiseCap=false 不应提上限');
  h[208]([noCap.data.mailId]);
  // iron 上限仍是 5300000+? → 发信前 iron=5300000, ironMax=5300000（上次提到），+9000000 被截断在 5300000
  assert.equal(res().iron, res().ironMax, 'raiseCap=false 领取应被上限截断');

  // --- 6. 普通虎符邮件不受影响 ---
  const hufu = send({ hufu: 888, title: '虎符邮件' });
  assert(hufu.data.ok);
  assert.deepEqual(hufu.data.resAmount, {}, '无资源时 resAmount 应为空');
  h[208]([hufu.data.mailId]);
  assert.equal(res().hufu, 888, '虎符应正常到账');

  // --- 7. 批量领取：多封资源邮件一起领 ---
  const a = send({ wood: 1000, title: 'A' });
  const b = send({ stone: 2000, title: 'B' });
  assert(require(path.join(tmp, 'lib/mail')).claimAllQuery(990002, 1)[2] >= 2);
  const woodBefore = res().wood, stoneBefore = res().stone;
  h[221]([]);
  assert.equal(res().wood, woodBefore + 1000);
  assert.equal(res().stone, stoneBefore + 2000);

  // --- 8. 持久化：重置 world 缓存后资源保留 ---
  world.reset();
  assert.equal(res().wood, woodBefore + 1000, '重读存档必须保留');

  console.log('PASS：资源邮件接口校验、资源域附件编码、raiseCap 上限提升、单领全额到账、重复领取防重、截断防护、虎符隔离、批量领取、持久化');
} finally {
  if (!extDir) fs.rmSync(tmp, { recursive: true, force: true });
}
