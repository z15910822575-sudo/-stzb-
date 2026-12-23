# 经典赛季结算展示

客户端资源中，`transfer_season/transfer_reward/season_reward_ui_base.py`
的 `SeasonRewardUIBase._playVideoContent` 使用原生 VideoLayer 和文字动画。
征服、割据、乱世分别使用客户端内置的
`cg/season_reward/zhengfu.mp4`、`geju.mp4`、`luanshi.mp4`。
建安风云的 JafySeasonSettlementUI 使用另一套结果类型，本次不接入该赛季。

结算确认并完成奖励落盘后，服务端为符合资格的角色生成展示记录。
在线角色通过 90005 接收系统配置行，离线角色登录时从结算快照生成该行。
热更新读取该行并打开继承原生窗口的播放界面。播放或跳过后，通过
3758 扩展请求确认，服务端校验区服、角色和结算令牌后写入
`data/season_animation_seen.log`，并清除客户端展示行。确认失败时客户端重试。
当前区服当前赛季已完成的结算也可补播一次。其他赛季的历史记录不会触发播放。
奖励仍通过邮件发放，动画窗口不承担领取操作。

部署后客户端需完整退出并重新登录以获取热更新。窗口先实例化并初始化，
再调用无参数的实例方法 `showWindow()`。客户端通过 `SEASON_ANIM` 上报调度、
读取展示行、窗口打开、视频启动及异常阶段，日志不包含角色 ID 和令牌。
原生播放调用 `_recordCgPlayStatus(bannerType)`。热更新保留该参数，
并防止同一展示令牌在播放失败后反复开窗及重复关闭。
自动测试覆盖记录生成、区服与角色隔离、持久化、去重及实例调用。
原生视频画面、音效和窗口交互需要实机验证。
