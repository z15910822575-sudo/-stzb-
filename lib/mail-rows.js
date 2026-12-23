'use strict';
/**
 * 邮件表行（Tb_mail_send / Tb_mail_receive）
 *
 * ★ 2026-12-03 根因：客户端「邮件是否已领取」不是看 202/204，而是看
 *   **Tb_mail_receive.award**。这张表由 99991 下发，我们之前没生成，
 *   客户端拿不到自己的行 → 一律渲染成「已领取」，按钮点不动。
 *
 * 原服实抓（data/table_schema_99991.txt）：
 *   Tb_mail_receive 列：id,mail_id,receiver_id,read,award,mail_type,mark,mark_time,
 *                       block_flag,parent_mail_id,is_parent,topic,keep_time,plan_id,chat_id
 *   行：[213944299, 213944299, 12771, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1795325151, 0, 0]
 *       read=1 已读、award=1 有可领取附件；原服 37 封带附件邮件均为 1。
 *
 *   Tb_mail_send 列（服务端 schema 字符串）：id,mail_id,sender_id,mail_type,mark,
 *       mark_time,parent_mail_id,is_parent,union_id,clan_id,plan_id,chat_id
 *   行：[213944299, 213944299, 0, 1, '免费签到礼包', '正文…', 0, 1, 0, 0, 0, 0]
 *   ⚠️ 注意 index4/5 实际是**标题/正文**，与列名对不上，所以这里是照抄原服
 *      行位置构造字面量，不要用 typedRow 按列名映射。
 */

/** Tb_mail_send 行（12 列，位置照抄原服） */
function sendRow(m) {
  return [
    Number(m.id), Number(m.id), 0, 1,
    String(m.title || ''), String(m.body || ''),
    0, 1, 0, 0, 0, 0,
  ];
}

/** Tb_mail_receive 行（15 列） */
function recvRow(m, userid) {
  return [
    Number(m.id), Number(m.id), Number(userid),
    m.read ? 1 : 0,          // [3] read
    !m.claimed && (m.mallDelivery || (m.reward || []).length || (m.heroRewards || []).length) ? 1 : 0, // [4] award：1=可领取，0=无可领附件
    1,                       // [5] mail_type
    0, 0, 0, 0, 0, 0,        // mark/mark_time/block_flag/parent_mail_id/is_parent/topic
    Number(m.time) || 0,     // [12] keep_time
    0, 0,
  ];
}

/** 领取后只更新 award/read 两列（90005 op2 稀疏更新） */
function awardUpdate(mailId) {
  return [[2, 'Tb_mail_receive', [0, Number(mailId), 3, 1, 4, 0]]];
}

module.exports = { sendRow, recvRow, awardUpdate };
