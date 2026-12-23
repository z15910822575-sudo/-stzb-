'use strict';
// 统一 2200 NOTIFY_SEND_NOTICE 跑马灯出口：tcp 启动时注册真正发送器，world 等模块运行时调用 send。
let sender = null;
function setSender(fn) { sender = fn; }
function send(serverId, payload, label) {
  if (typeof sender !== 'function') return 0;
  try { return sender(serverId, payload, label); } catch (_) { return 0; }
}
module.exports = { setSender, send };
