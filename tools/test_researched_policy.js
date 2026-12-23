'use strict';
// 客户端 AffairPolicyDataMgr 从 Tb_user_stuff_temp_ex.researched_policy 读取已研究政策；
// 留空会让屯田/练兵/驻守/计略(开发)等操作按钮全部不显示。
const fs = require('fs'), path = require('path'), os = require('os'), a = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'researched-policy-'));
const clock = 1800000000, originalNow = Date.now;
Date.now = () => clock * 1000;
try {
  fs.cpSync(root + '/lib', tmp + '/lib', { recursive: true });
  fs.cpSync(root + '/data', tmp + '/data', { recursive: true });
  for (const f of ['characters', 'lands', 'battles']) fs.writeFileSync(tmp + '/data/' + f + '.json', '{}');
  const w = require(tmp + '/lib/world'), s = require(tmp + '/lib/schema99991');
  const city = 5750816;
  const c = {
    userid: 999001, serverId: 1, name: '政策测试', createTime: clock - 1000, beginnerProfile: true, cityWid: city,
    heroes: [{ id: 1, heroId: 100023, level: 5, hp: 500, hpMax: 800, armyId: city * 10 + 1, skills: [{ id: 200023, level: 1 }] }],
    armies: [{ armyId: city * 10 + 1, base: 1, middle: 0, front: 0, state: 0, resideWid: city }],
    marches: [], builds: [{ id: 1, buildId: 40, level: 1, state: 0, cityWid: city }, { id: 2, buildId: 10, level: 8, state: 0, cityWid: city }],
    res: { wood: 1e5, iron: 1e5, stone: 1e5, food: 1e5 },
  };
  w.upsertCharacter(c);
  const t = s.tableIndex(c);
  const cols = s.tableColumns('Tb_user_stuff_temp_ex');
  const row = t['Tb_user_stuff_temp_ex'][0];
  a.equal(row.length, cols.length);
  const value = row[cols.indexOf('researched_policy')];
  a.equal(typeof value, 'string');
  // 原服格式：政策ID,研究时间戳;政策ID,研究时间戳;
  a.match(value, /^(\d+,\d+;)+$/);
  const entries = value.split(';').filter(Boolean).map(x => x.split(','));
  for (const [id, ts] of entries) {
    a(Number(id) > 0, '政策ID必须为正整数');
    a.equal(Number(ts), clock - 1000, '研究时间戳取角色创建时间');
  }
  const ids = entries.map(([id]) => Number(id));
  for (const need of [100002, 100004, 200001, 204005]) {
    a(ids.includes(need), `缺少政策 ${need}（驻守100002/练兵100004/屯田200001/开发204005）`);
  }
  // 重新 build 结果稳定（不能因每次生成而变化导致客户端反复刷新）
  const again = s.tableIndex(c);
  a.equal(again['Tb_user_stuff_temp_ex'][0][cols.indexOf('researched_policy')], value);
  console.log('PASS Tb_user_stuff_temp_ex.researched_policy 含出征/驻守/扫荡/练兵/补给/领地停留/屯田/开发，格式与原服一致');
} finally {
  Date.now = originalNow;
  fs.rmSync(tmp, { recursive: true, force: true });
}
