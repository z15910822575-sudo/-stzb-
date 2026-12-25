'use strict';

/**
 * 90005 DB 增量推送合并器。
 *
 * 安全约束：
 *  1. 只在相邻 90005 之间合并；中间只要隔着任意非 90005 协议或不同的正延迟就断开，
 *     绝不跨越可能影响业务顺序的其他协议。
 *  2. 第 3 位混装了数字 delay 与字符串 note：发送端原本就是「正数字才 setTimeout，
 *     其余一律立即 fire」，因此 normDelay 把非正数字统一归为 0，发送时机完全不变。
 *  3. 只对 op=2 的扁平稀疏列对 [col, val, ...] 做「同表同主键」列合并：
 *     - 保留第一次出现的 op 位置，同列取最后一次写入的值，最终结果与依次执行等价；
 *     - 绝不跨同主键的 op=1（插入）或 op=3（删除）合并（遇到 insert/delete 立即断开该主键合并链）；
 *     - op=1、op=3 原样保留、顺序不变，绝不丢弃或合并删除操作；
 *     - 遇到无法识别格式的 op 保守断开合并链，原样保留。
 *  4. 不修改调用方传入的原始 op/数组引用（内部 slice 拷贝后再合并）。
 */

function normDelay(d) {
  return (typeof d === 'number' && Number.isFinite(d) && d > 0) ? d : 0;
}

function sparseMeta(op) {
  if (!Array.isArray(op) || op[0] !== 2 || typeof op[1] !== 'string') return null;
  const ch = op[2];
  if (!Array.isArray(ch) || ch.length < 4 || ch.length % 2 !== 0) return null;
  let rowId;
  for (let i = 0; i < ch.length; i += 2) {
    if (ch[i] === 0) { rowId = ch[i + 1]; break; }
  }
  if ((typeof rowId !== 'number' && typeof rowId !== 'string') || rowId === '') return null;
  return { key: op[1] + ':' + String(rowId), tbl: op[1], ch };
}

function rowKeyOf(op) {
  if (!Array.isArray(op) || typeof op[1] !== 'string') return null;
  if (op[0] === 1 && Array.isArray(op[2]) && op[2].length) return op[1] + ':' + String(op[2][0]);
  if (op[0] === 3 && (typeof op[2] === 'number' || typeof op[2] === 'string')) return op[1] + ':' + String(op[2]);
  return null;
}

/** 合并同一批（相邻且同延迟）90005 的多个 payload 数组为一个 payload 数组 */
function mergeSegment(payloads) {
  const out = [];
  const pending = new Map(); // key -> { flat, colPos }

  for (const payload of payloads) {
    if (!Array.isArray(payload)) continue;
    for (const op of payload) {
      const sp = sparseMeta(op);
      if (sp) {
        const prev = pending.get(sp.key);
        if (prev) {
          const { flat, colPos } = prev;
          for (let i = 0; i < sp.ch.length; i += 2) {
            const col = sp.ch[i], val = sp.ch[i + 1];
            const pos = colPos.get(col);
            if (pos !== undefined) flat[pos + 1] = val;
            else { colPos.set(col, flat.length); flat.push(col, val); }
          }
          continue;
        }
        const flat = sp.ch.slice();
        const colPos = new Map();
        for (let i = 0; i < flat.length; i += 2) colPos.set(flat[i], i);
        pending.set(sp.key, { flat, colPos });
        out.push([2, sp.tbl, flat]);
        continue;
      }
      // op=1 / op=3 或无法识别的格式：原样保留并打断对应主键（或全部）的后续合并链
      const rk = rowKeyOf(op);
      if (rk) pending.delete(rk);
      else pending.clear();
      out.push(op);
    }
  }
  return out;
}

/** 合并 push 列表中的相邻同延迟 90005；不跨非 90005 协议合并 */
function mergePushList(frames) {
  if (!Array.isArray(frames) || frames.length < 2) return frames;
  const out = [];
  let segOps = null;
  let segDelay = 0;

  const flush = () => {
    if (!segOps) return;
    const ops = segOps.length === 1 ? segOps[0] : mergeSegment(segOps);
    if (ops && ops.length) out.push([90005, ops, segDelay]);
    segOps = null;
  };

  for (const f of frames) {
    if (!Array.isArray(f)) { flush(); out.push(f); continue; }
    if (f[0] === 90005 && Array.isArray(f[1])) {
      const d = normDelay(f[2]);
      if (segOps && segDelay === d) {
        segOps.push(f[1]);
      } else {
        flush();
        segOps = [f[1]];
        segDelay = d;
      }
    } else {
      flush();
      out.push(f);
    }
  }
  flush();
  return out;
}

module.exports = { mergePushList, mergeSegment, normDelay };
