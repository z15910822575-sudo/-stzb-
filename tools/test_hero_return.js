/**
 * 1240 CHECK_HERO_RETURN 单测 + 拆解链路主键一致性
 *
 * 背景：客户端「拆解武将得战法」不是直接发 75，而是先发 1240 预校验：
 *   SEND 1240 [75, [heroUid, skillId, false, 1]]
 *   RECV 1240 [75, []]        ← 必须回子协议号 75 + 空数组
 *   然后才 SEND 75 [heroUid, skillId, false]
 * 之前没有 1240 handler，走 cmd_samples 静态样本，恒回
 *   [76, [[520143,0,0,0], [289017,0,0,0]]]
 * → 子协议号错、还带两张不存在的卡，客户端认为材料不可用，不发 75，
 *   玩家看到的就是「武将没办法拆解战法」。
 *
 * 本测试只读代码逻辑，不动存档。
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0;
let fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (extra ? '  → ' + extra : '')); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const { heroReturnPayload } = require(path.join(ROOT, 'lib', 'tcp'));

console.log('== 1. 75 拆解/研习：必须回 [75, []] ==');
{
  const r = heroReturnPayload([75, [1318687, 200724, false, 1]]);
  ok(eq(r, [75, []]), '75 回 [75,[]]', JSON.stringify(r));
  ok(r[0] === 75, '子协议号是 75 而不是 76（静态样本的致命点）', String(r[0]));
}

console.log('\n== 2. 73 觉醒：原服也回空数组 ==');
{
  const r = heroReturnPayload([73, [948507, [1027888, 1298396], 1]]);
  ok(eq(r, [73, []]), '73 回 [73,[]]', JSON.stringify(r));
}

console.log('\n== 3. 76 战法进阶：逐卡 [uid,0,0,0] ==');
{
  const cards = [1318685, 1318659, 1318688];
  const r = heroReturnPayload([76, [200658, cards, 1]]);
  ok(r[0] === 76, '子协议号 76', String(r[0]));
  ok(r[1].length === cards.length, '每张材料卡一行', `rows=${r[1].length}`);
  ok(eq(r[1][0], [1318685, 0, 0, 0]), '行形状 [uid,0,0,0]', JSON.stringify(r[1][0]));
}

console.log('\n== 4. 611：同样逐卡 ==');
{
  const r = heroReturnPayload([611, [1292759, 2341, [1016930], 1]]);
  ok(eq(r, [611, [[1016930, 0, 0, 0]]]), '611 逐卡', JSON.stringify(r));
}

console.log('\n== 5. 未知子协议不阻断、畸形入参不抛异常 ==');
{
  ok(eq(heroReturnPayload([999, [1, 2, 3]]), [999, []]), '未知子协议回空数组');
  ok(eq(heroReturnPayload([]), [0, []]), '空入参');
  ok(eq(heroReturnPayload(null), [0, []]), 'null 入参');
  ok(eq(heroReturnPayload([76]), [76, []]), '76 缺卡列表');
  ok(eq(heroReturnPayload([76, [200658, null, 1]]), [76, []]), '卡列表为 null');
}

console.log('\n== 6. Tb_user_skill 全量主键 == 增量主键（拆解后重登不换 id）==');
{
  const fs = require('fs');
  const src = fs.readFileSync(path.join(ROOT, 'lib', 'schema99991.js'), 'utf8');
  ok(!/900000000 \+ \(usSeq\+\+\)/.test(src), '全量不再用 900000000+序号');
  ok(/skill_id_u: world\.researchedSkillUid\(sidNum\)/.test(src), '全量改用 researchedSkillUid(skillId)');
  ok(/seenSkill\.has\(sidNum\)\) continue/.test(src), '同一战法多武将携带时只下一行（防主键重复）');

  const world = require(path.join(ROOT, 'lib', 'world'));
  const a = world.researchedSkillUid(200724);
  const b = world.researchedSkillUid(200724);
  ok(a === b, '同一战法主键稳定', `${a} / ${b}`);
  ok(a === 910000000 + 200724, '主键 = 910000000 + skillId', String(a));
  ok(world.researchedSkillUid(200724) !== world.researchedSkillUid(200725), '不同战法主键不撞');
}

console.log('\n== 7. 实际下发的战法库无重复行（用本机存档抽查）==');
{
  const world = require(path.join(ROOT, 'lib', 'world'));
  const schema = require(path.join(ROOT, 'lib', 'schema99991'));
  const all = JSON.parse(require('fs').readFileSync(path.join(ROOT, 'data', 'characters.json'), 'utf8'));
  const key = Object.keys(all).find((k) => (all[k].heroes || []).length > 3);
  if (!key) {
    console.log('  跳过：本机存档没有足够武将');
  } else {
    const [uid, sid] = key.split(':').map(Number);
    const rows = (schema.tableIndex(world.getCharacter(uid, sid)).Tb_user_skill) || [];
    const seenUid = new Set();
    const seenSid = new Set();
    let dup = 0;
    for (const r of rows) {
      if (seenUid.has(Number(r[0]))) dup++;
      if (seenSid.has(Number(r[1]))) dup++;
      seenUid.add(Number(r[0]));
      seenSid.add(Number(r[1]));
    }
    ok(rows.length > 0, `战法库非空（${rows.length} 行，角色 ${key}）`);
    ok(dup === 0, '主键与 skill_id 都无重复', `重复 ${dup}`);
    ok(rows.every((r) => Number(r[0]) === world.researchedSkillUid(Number(r[1]))), '每行主键都等于 910000000+skillId');
  }
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
