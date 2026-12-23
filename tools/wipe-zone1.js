/**
 * 格式化 1 区（serverId=1）游戏数据，让玩家重新落地。
 * 保留：账号(accounts.json)、充值流水(mall-orders.json)、免登录(remember_logins.json)、
 *       地图模板/实例、配置类 json、分销与支付密钥。
 * 用法：systemctl stop stzb-mock && node tools/wipe-zone1.js && systemctl start stzb-mock
 */
const fs = require('fs');
const path = require('path');

const D = path.join(__dirname, '..', 'data');
const read = (f, d) => {
  try { return JSON.parse(fs.readFileSync(path.join(D, f), 'utf8')); } catch (e) { return d; }
};
const write = (f, obj) => {
  fs.writeFileSync(path.join(D, f), JSON.stringify(obj), 'utf8');
  console.log('[wipe]', f);
};

// 角色 / 领地 / 同盟 / 国家
write('characters.json', {});
write('lands.json', {});
write('unions.json', { seq: 1000, unions: {} });

const nat = read('nations.json', {}) || {};
write('nations.json', { v: nat.v || 1, seq: 0, nations: [], invites: [], marks: [], events: [] });

const ns = read('npc_sieges.json', {}) || {};
write('npc_sieges.json', { version: ns.version || 1, states: {} });

// 城池首占奖励记录 / 同盟城池产出
write('city-first-rewards.json', {});
const acp = read('alliance-city-production.json', {}) || {};
write('alliance-city-production.json', { source: acp.source || '', params: acp.params || {}, cities: {} });

// 战报 / 待结算战斗 / 聊天 / 邮件 / 举报 / 市场
write('battles.json', {});
write('battles.json.prev', {});
write('pending_battles.json', []);
write('chat_messages.json', { v: 3, lastId: 0, customSeq: 0, messages: [] });
write('mail.json', {});
const den = read('denunciations.json', {}) || {};
write('denunciations.json', { v: den.v || 1, seq: den.seq || 1001, commentSeq: den.commentSeq || 900000, items: [] });
write('economy_market.json', {});

// 登录痕迹 / 登录奖励 / 会话令牌
write('last_login.json', {});
write('login_rewards.json', {});
write('uid_by_ip.json', {});
write('tcp_session_state.json', { tokens: {}, seen: {} });

console.log('[wipe] done zone1');
