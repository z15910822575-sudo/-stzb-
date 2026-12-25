'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = path.join(os.tmpdir(), `map_event_comments_test_${process.pid}.json`);
process.env.MAP_EVENT_COMMENTS_FILE = tmp;
try { fs.unlinkSync(tmp); } catch (_) {}

const world = require('../lib/world');
const unions = require('../lib/union');
const now = Math.floor(Date.now() / 1000);
const chars = {};
function mk(uid, sid, name, force, hufu) {
  chars[`${uid}:${sid}`] = {
    userid: uid, serverId: sid, name, force: force || 100,
    headIcon: 301, headFrame: '11,0', unionId: 0, hufu,
    res: { hufu: hufu || 0, yufu: 0, money: 0 },
  };
  return chars[`${uid}:${sid}`];
}
const alice = mk(900001, 3, '测试甲', 123, 100);
const bob = mk(900002, 3, '测试乙', 456, 0);
const carol = mk(900003, 3, '测试丙', 789, 0);
const dave = mk(900004, 3, '测试丁', 10, 0);
const saves = { n: 0 };
world.getCharacter = (uid, sid) => chars[`${uid}:${sid}`] || null;
world.ensureRes = c => (c.res ||= { hufu: 0, yufu: 0, money: 0 });
world.saveChars = () => { saves.n++; };
unions.unionOfChar = c => (c.unionId ? { id: c.unionId, name: '测试同盟' } : null);

const cm = require('../lib/map-event-comments');
const SID = 3, EID = 70001;

// 1) 主评论
let r = cm.addComment(900001, SID, [EID, 0, '第一条评论', 0]);
assert.strictEqual(r.ok, true);
const mainId = r.payload[1][0];
assert.strictEqual(r.payload[0], 1);
assert.strictEqual(r.payload[1].length, 20);
assert.strictEqual(r.payload[1][4], '第一条评论');
assert.strictEqual(r.payload[1][7], 900001);
assert.strictEqual(r.payload[1][8], '测试甲');
assert.strictEqual(r.payload[1][9], 123);
assert.strictEqual(r.payload[1][10], 301);
assert.strictEqual(r.payload[1][11], '11,0');
assert.strictEqual(r.payload[1][17], 0);
assert.strictEqual(r.hufuSpent, 0);
assert.strictEqual(r.freeUsed, 1);
assert.strictEqual(Number(alice.lastWorldEventCommentTime), r.lastCommentTime);
assert.strictEqual(Number(alice.freeWorldEventComment), 1);

// 2) 回复主评论
r = cm.addComment(900002, SID, [EID, mainId, '回复第一条', 1]);
assert.strictEqual(r.ok, true);
const replyId = r.payload[1][0];
assert.strictEqual(r.payload[1][17], mainId, 'reply_id 归属主评论');
assert.strictEqual(r.payload[1][2], mainId, 'quote_id 指向被回复评论');
assert.strictEqual(r.payload[1][19], 1, 'silence');
assert.strictEqual(r.payload[0], 2);

// 3) 拉取：按主评论分页并带回复
let list = cm.getComments(900001, SID, [EID, 1, 0, 10]);
assert.strictEqual(list.ok, true);
assert.strictEqual(list.payload[0], 2);
assert.strictEqual(list.payload[1].length, 2);
assert.strictEqual(list.payload[1][0][0], mainId);
assert.strictEqual(list.payload[1][0][18], 1, '主评论 reply_count');
assert.strictEqual(list.payload[1][1][0], replyId);
assert.strictEqual(list.payload[1][1][17], mainId);

// 分页 num=1 只返回第一条主评论及其回复，客户端 get_num 按主评论数计算
list = cm.getComments(900001, SID, [EID, 1, 0, 1]);
assert.strictEqual(list.payload[1].length, 2);
list = cm.getComments(900001, SID, [EID, 1, 1, 1]);
assert.strictEqual(list.payload[1].length, 0);

// 4) 第二条主评论 + 3 人点赞变热评，排序热评置顶
r = cm.addComment(900003, SID, [EID, 0, '第二条评论', 0]);
assert.strictEqual(r.ok, true);
const secondId = r.payload[1][0];
for (const uid of [900001, 900002, 900003]) {
  const lr = cm.likeComment(uid, SID, [secondId]);
  assert.strictEqual(lr.ok, true);
  assert.strictEqual(lr.row.length, 3);
  assert.strictEqual(lr.row[1], uid);
  assert.strictEqual(lr.row[2], secondId);
}
let dup = cm.likeComment(900001, SID, [secondId]);
assert.strictEqual(dup.ok, true);
assert.strictEqual(dup.count, 3, '重复点赞不增加');
assert.strictEqual(dup.changed, false);
assert.ok(dup.row[0] > 0);
list = cm.getComments(900001, SID, [EID, 2, 0, 10]);
assert.strictEqual(list.payload[1][0][0], secondId, '热评排在最前');
assert.strictEqual(list.payload[1][0][6], 1, 'is_hot');
assert.strictEqual(list.payload[1][0][5], 3, 'like_num');
list = cm.getComments(900001, SID, [EID, 1, 0, 10]);
assert.strictEqual(list.payload[1][0][0], secondId, '热评优先于时间排序');
assert.strictEqual(list.payload[1][1][0], mainId);

// 已赞记录下发（登录 99991 恢复 m_likedList）
const rows = cm.likeRowsFor(900001, SID);
assert.strictEqual(rows.length, 1);
assert.strictEqual(rows[0][1], 900001);
assert.strictEqual(rows[0][2], secondId);

// 列表角标统计
const st = cm.stats(SID, EID);
assert.strictEqual(st.commentCount, 3);
assert.strictEqual(st.zanCount, 3);

// 5) 每日免费 10 次耗尽后扣 5 虎符
alice.freeWorldEventComment = 10;
alice.lastWorldEventCommentTime = now;
alice.res.hufu = 12;
const before = alice.res.hufu;
r = cm.addComment(900001, SID, [EID, 0, '第十一次付费评论', 0]);
assert.strictEqual(r.ok, true);
assert.strictEqual(r.hufuSpent, 5);
assert.strictEqual(alice.res.hufu, before - 5);
assert.strictEqual(r.freeUsed, 10);
alice.freeWorldEventComment = 10;
alice.lastWorldEventCommentTime = now;
alice.res.hufu = 3;
r = cm.addComment(900001, SID, [EID, 0, '虎符不足', 0]);
assert.strictEqual(r.ok, false);
assert.strictEqual(r.error, 'hufu_not_enough');

// 6) 超长/空内容拒绝
alice.freeWorldEventComment = 0;
assert.strictEqual(cm.addComment(900001, SID, [EID, 0, '', 0]).ok, false);
assert.strictEqual(cm.addComment(900001, SID, [EID, 0, 'x'.repeat(61), 0]).ok, false);

try { fs.unlinkSync(tmp); } catch (_) {}
console.log('test_map_event_comments PASS');
