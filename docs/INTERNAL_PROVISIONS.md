# 内政募兵与实仓

## 依据与适用范围

- [率土之濱官方日文站 2025-10-28 更新公告](https://www.daisangoku.com/news/official/20251027/31170_1267223.html)说明募兵立即获得所选城池 12 小时预备兵产量，随后 12 小时停止自然恢复，冷却 24 小时。资源急调按当前占领的四类资源最高等级土地计算 24 小时产量，随后 24 小时对应扣减产量，冷却 24 小时。
- [中文版项目组名望系统公告转载](https://bbs.4399.cn/thread-view-tid-49826763)说明常规部队征兵与募兵所的调整，适用经典服 S1、S2 和决战夷陵。该公告没有给出本次两个政务入口的数值。
- [中文版巡察系统公告转载](https://news.17173.com/content/04132026/223330191.shtml)说明日常事务正在分批调整。未找到中文版对这两个入口的完整独立数值公告。不同版本的入口与开放条件可能变化。
- 8.3.8 客户端脚本 RoleForcesRecruitSoldierUI、RoleForcesRealWarehouseUI、UserAffairsData 和 UserCityData 确认了入口、请求、12/24 小时计算、城池选择及暂停标记。客户端只允许选择主城、分城、戍城。主城和分城预备兵分别保存。
- 本项目按已有资源容量限制实际到账，实仓按实际到账量在未来 24 小时分摊扣减。实仓预览按客户端资源配置原值计算。容量边界的原服精确处理、特殊加速赛季倍率及不同赛季的开放条件仍需实机验证。现有分城初始预备兵上限沿用项目主城基线，后续按实际资料校正。

## 实现与验证

服务端保存操作时间、城池、暂停截止及资源扣减量。离线结算只扣与暂停期重叠的时间，在线到期后推送恢复状态。客户端热更新保留原生命令和回调，并携带服务端识别标记。冷却和城池归属由服务端校验。

使用 [Node.js CommonJS 文档](https://nodejs.org/api/modules.html)保持现有模块组织，使用 [Node.js 定时器文档](https://nodejs.org/api/timers.html)实现在线状态刷新。定时器只负责通知，实际结算按时间戳计算。

专项测试位于 `tools/test_internal_provisions.js`、`tools/test_internal_provisions_hotfix.py` 和 `tools/test_internal_provisions_tcp.js`。客户端实际点击、弹窗及原服抓包仍需确认。
