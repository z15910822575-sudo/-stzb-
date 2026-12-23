# HTTP 接口文档

基于服务器 Git 版本 d96ec9f 的路由代码整理。每项的请求字段来自处理器直接读取的字段，辅助函数或动态对象中的字段可能未被静态提取。响应中的 〈…〉 表示运行时值，不能直接作为 JSON 发送。具体分支以所列源码为准。示例均为虚构数据。

## 使用说明

默认监听 11752（游戏 HTTP）、5092（商城）、9000（管理后台，默认仅本机）。端口可通过环境变量调整。JSON 或表单请求需设置相应 Content-Type。后台可配置 ADMIN_USER / ADMIN_PASS 使用 Basic Auth；部分管理接口还要求启用鉴权、同源 Origin、X-Agent-Request: 1 与 JSON。会话与支付接口另有各自校验。静态页面资源通常无需请求体。未匹配路由返回 404。

接口实现使用 Node.js HTTP，见 [官方 HTTP 文档](https://nodejs.org/api/http.html)。业务字段以项目实现为准。路径参数用 :name 表示，查询参数在 URL 中传递。未列字段可能由辅助函数读取。下列请求模板中的 〈字段名〉 仅为待替换的占位符，字段类型与必填条件以源码为准。响应中的多个形态涵盖部分成功与失败分支。

## 常用接口请求与响应

示例使用虚构账号和角色。发送 JSON 时设置 `Content-Type: application/json`。游戏登录如需 JSON 响应也可设置 `Accept: application/json`。后台地址以本机管理端为例，启用鉴权时需携带管理员凭据。以下响应展示关键字段，实际可能包含其他字段。

### 游戏账号登录

`POST http://127.0.0.1:11752/api/auth/login`

入参 `username`、`password` 必填，`device_id`、`remember` 可选。

请求
~~~json
{"username":"example","password":"example-password","device_id":"00000000000000000000000000000001","remember":false}
~~~

成功响应
~~~json
{"code":200,"subcode":0,"sessionid":"<登录票据>","sdkuid":123456,"device_id":"00000000000000000000000000000001"}
~~~

账号或密码错误返回 HTTP 401 和 `{"code":401,"msg":"账号或密码错误"}`。浏览器表单请求也可返回 HTML。

### 商城账号登录

`POST http://127.0.0.1:5092/api/auth/login`

请求
~~~json
{"username":"example","password":"example-password"}
~~~

成功响应
~~~json
{"code":200,"msg":"ok","data":{"token":"<商城票据>","accountId":123456,"nickname":"示例"}}
~~~

失败返回 HTTP 401。游戏登录与商城登录的票据体系分别处理。

### 查询账号角色所在区服

`GET http://127.0.0.1:5092/api/role-servers?accountId=123456`

查询参数 `accountId` 为账号 ID。请求无正文。

成功响应
~~~json
{"code":200,"msg":"ok","data":[{"serverId":1,"serverName":"示例区","serverStatus":"open","roles":[{"roleId":12345,"roleName":"示例","level":1,"union":"无","yufu":0,"lastLogin":1700000000}]}]}
~~~

无角色时对应区服的 `roles` 为空数组。状态值以实际区服配置为准。

### 选择商城角色

`POST http://127.0.0.1:5092/api/role-servers/select`

请求
~~~json
{"serverId":1,"roleId":12345}
~~~

成功响应
~~~json
{"code":200,"msg":"ok","data":{"serverId":1,"roleId":12345,"selected":true}}
~~~

缺少区服或角色 ID 返回 HTTP 400。

### 检索邮件武将附件

`GET http://127.0.0.1:9000/api/gm/heroes?q=马超`

查询参数 `q` 支持名称、别名或武将配置 ID。请求无正文。

成功响应结构
~~~json
{"ok":true,"heroes":[{"id":12345,"name":"示例武将","star":5}],"max":20}
~~~

这里的 ID 仅展示格式，发送邮件前须使用实际检索结果中的 ID。

### 通过邮件发放预备兵或武将

`POST http://127.0.0.1:9000/api/gm/mail`

`userid` 必填，`serverId` 默认为 1。`title`、`body` 为标题和正文。`reserve` 为预备兵数量。`heroes` 为 `[[武将配置ID,数量],…]`，每封最多 20 名。还可传 `wood`、`stone`、`iron`、`food`、`hufu`、`yufu`、`items` 和 `raiseCap`。资源默认提高上限以便领取。

请求
~~~json
{"userid":12345,"serverId":1,"title":"测试补给","body":"请查收","reserve":100000,"heroes":[]}
~~~

成功响应结构
~~~json
{"ok":true,"mailId":123456,"title":"测试补给","resAmount":{},"capRaised":{},"hufu":0,"yufu":0,"reserve":100000,"reward":[],"heroRewards":[],"pushed":0}
~~~

响应中的附件和推送数量按实际情况变化。角色不存在返回 404，参数不合法返回 400。发信会修改线上角色邮件数据，附件由玩家领取。

### 修改角色资源

`POST http://127.0.0.1:9000/api/gm/resource`

`userid` 必填，`serverId` 默认为 1。四项资源至少传一项。默认按增量修改，`absolute:true` 按绝对值设置。

请求
~~~json
{"userid":12345,"serverId":1,"wood":1000,"absolute":false}
~~~

成功响应结构
~~~json
{"ok":true,"userid":12345,"serverId":1,"before":{"wood":500},"after":{"wood":1500},"caps":{"woodMax":5000000},"pushed":0}
~~~

角色不存在返回 404，缺少参数或数量非法返回 400。

## 游戏 HTTP

### sdk-art · palace.jpg

`GET /sdk-art/palace.jpg`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `文本/资源`。
- 实现 `lib/routes-game.js:136`。

### gas3 · g10 · SDK · 服务器时间

`GET /gas3/g10/sdk/server_time`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `〈samples.serverTime()〉`。
- 实现 `lib/routes-game.js:148`。

### gas3 · g10 · SDK · 防沉迷配置

`GET /gas3/g10/sdk/get_sdk_aas_config`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `〈samples.aasConfig()〉`。
- 实现 `lib/routes-game.js:154`。

### ntunisdk · mpay · games · 参数 gid · 配置

`GET /ntunisdk/mpay/games/:gid/config`

- 入参 路径 `gid`。
- 响应 `〈body〉` / `〈samples.sdkConfig()〉`。
- 实现 `lib/routes-game.js:163`。

### ntunisdk · mpay · 配置 · common.json

`GET /ntunisdk/mpay/config/common.json`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"version": 1, "service_url": {"mailbox": "", "urs_find_pwd": "", "urs_appeal": "", "yd_appeal": "", "yd_reg_agreement": "", "yd_privacy_agreement": "", "privacy_agreement": ""}, "nettest": {"limit_time": 0, "limit_interval": 0}, "aas": {}, "one_click_login": {}, "deposit": {}, "escape_dictionary": {}, "polling_interval": 0, "polling_timeout": 0}`。
- 实现 `lib/routes-game.js:180`。

### ntunisdk · mpay · games · 参数 gid · 设备

`POST /ntunisdk/mpay/games/:gid/devices`

- 入参 路径 `gid`。
- 响应 `{"device": {"id": 〈id〉, "key": 〈key〉}}`。
- 实现 `lib/routes-game.js:204`。

### ntunisdk · mpay · 设备 · 上传

`POST /ntunisdk/mpay/api/devices/upload`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"upload_time": 〈Math.floor()〉}`。
- 实现 `lib/routes-game.js:214`。

### 客户端日志

`GET /api/client_log`

- 入参 查询 `msg`、`tag`。
- 响应 `{"ok": true}`。
- 实现 `lib/routes-game.js:220`。

### 开发桥接 · 命令

`POST /api/dev/cmd`

- 入参 请求体 `arg`、`cmd`。
- 请求体模板 `{"arg":"〈arg〉","cmd":"〈cmd〉"}`。
- 响应 `403 {"ok": false, "error": "bad token"}` / `400 {"ok": false, "error": "cmd required"}` / `{"ok": true, "id": 〈item.id〉, "queued": 〈devQueue.length〉}`。
- 实现 `lib/routes-game.js:233`。

### 开发桥接 · 下一条

`GET /api/dev/next`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `403 {"ok": false, "error": "bad token"}` / `{"ok": true, "cmd": "idle"}` / `{"ok": true, "id": 〈item.id〉, "cmd": 〈item.cmd〉, "arg": 〈item.arg〉}`。
- 实现 `lib/routes-game.js:253`。

### 开发桥接 · 结果

`GET /api/dev/result`

- 入参 查询 `data`、`id`。
- 响应 `403 {"ok": false, "error": "bad token"}` / `{"ok": true, "id": 〈id〉, "saved": true}`。
- 实现 `lib/routes-game.js:269`。

### 开发桥接 · 结果 · 参数 id

`GET /api/dev/result/:id`

- 入参 路径 `id`。
- 响应 `403 {"ok": false, "error": "bad token"}` / `{"ok": true, "id": 〈id〉, "ready": false}` / `{"ok": true, "id": 〈id〉, "ready": true, "data": 〈hit.data〉, "ts": 〈hit.ts〉}`。
- 实现 `lib/routes-game.js:286`。

### 开发桥接 · 帮助

`GET /api/dev/help`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `403 {"ok": false, "error": "bad token"}` / `{"ok": true, "token": 〈DEV_TOKEN〉, "commands": ["ping", "dump|module:Class[:attr]", "send|cmd|json", "call|module:Class:method|arg1;arg2", "table|module|attr[|outname]"], "endpoints": ["POST /api/dev/cmd  {cmd,arg,token}", "GET  /api/dev/next?token=...", 〈字符串〉, "GET  /api/dev/result/:id?token=..."]}`。
- 实现 `lib/routes-game.js:295`。

### 桥接探测

`GET /api/bridge_probe`

- 入参 查询 `detail`、`has`、`stage`、`ua`。
- 响应 `{"ok": true}`。
- 实现 `lib/routes-game.js:317`。

### ntunisdk · mpay · games · 参数 gid · 登录方式

`GET /ntunisdk/mpay/games/:gid/login_methods`

- 入参 路径 `gid`。
- 响应 `〈samples.loginMethods()〉`。
- 实现 `lib/routes-game.js:328`。

### ntunisdk · mpay · games · 参数 gid · 设备 · 参数 did · 用户 · 设备登录用户

`GET /ntunisdk/mpay/games/:gid/devices/:did/users/by_oauth2`

- 入参 路径 `did`。
- 响应 `302 → 〈动态值〉`。
- 实现 `lib/routes-game.js:344`。

### 认证 · 登录

`GET /api/auth/login`

- 入参 查询 `device_id`、`switch`。
- 响应 `HTML`。
- 实现 `lib/routes-game.js:350`。

### 认证 · 登录

`POST /api/auth/login`

- 入参 查询 `device_id`；请求体 `device_id`、`password`、`previous_remember_token`、`remember`、`username`。
- 请求体模板 `{"device_id":"〈device_id〉","password":"〈password〉","previous_remember_token":"〈previous_remember_token〉","remember":"〈remember〉","username":"〈username〉"}`。
- 响应 `400 {"code": 400, "msg": "账号密码不能为空"}` / `HTML` / `401 {"code": 401, "msg": "账号或密码错误"}`。
- 实现 `lib/routes-game.js:366`。

### 认证 · 记住的登录

`POST /api/auth/remembered`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `403 {"code": 403, "msg": "请求来源无效"}` / `HTML`。
- 实现 `lib/routes-game.js:414`。

### 认证 · 清除登录记忆

`POST /api/auth/forget`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `403 {"code": 403, "msg": "请求来源无效"}` / `302 → 〈动态值〉`。
- 实现 `lib/routes-game.js:438`。

### 认证 · 注册

`GET /api/auth/register`

- 入参 查询 `device_id`。
- 响应 `HTML`。
- 实现 `lib/routes-game.js:451`。

### 认证 · 注册

`POST /api/auth/register`

- 入参 请求体 `device_id`、`invite_code`、`password`、`phone`、`username`。
- 请求体模板 `{"device_id":"〈device_id〉","invite_code":"〈invite_code〉","password":"〈password〉","phone":"〈phone〉","username":"〈username〉"}`。
- 响应 `HTML`。
- 实现 `lib/routes-game.js:456`。

### gas3 · g10 · SDK · 统一认证

`POST /gas3/g10/sdk/uni_sauth`

- 入参 请求体 `aim_info`、`app_channel`、`client_login_sn`、`deviceid`、`get_access_token`、`hostid`、`ip`、`is_unisdk_guest`、`login_channel`、`platform`、`sdk_version`、`sdklog`、`sdkuid`、`sessionid`、`source_app_channel`、`source_platform`、`step`、`step2`、`udid`。
- 请求体模板 `{"aim_info":"〈aim_info〉","app_channel":"〈app_channel〉","client_login_sn":"〈client_login_sn〉","deviceid":"〈deviceid〉","get_access_token":"〈get_access_token〉","hostid":"〈hostid〉","ip":"〈ip〉","is_unisdk_guest":"〈is_unisdk_guest〉","login_channel":"〈login_channel〉","platform":"〈platform〉","sdk_version":"〈sdk_version〉","sdklog":"〈sdklog〉","sdkuid":"〈sdkuid〉","sessionid":"〈sessionid〉","source_app_channel":"〈source_app_channel〉","source_platform":"〈source_platform〉","step":"〈step〉","step2":"〈step2〉","udid":"〈udid〉"}`。
- 响应 `{"code": 200, "subcode": 0, "status": "ok", "aid": 〈AID〉, "sdkuid": 〈sdkuid〉, "gas_token": 〈token〉, "newtm": 〈now〉, "unisdk_login_json": 〈函数()〉}`。
- 实现 `lib/routes-game.js:496`。

### gas3 · g10 · SDK · 准入检查

`POST /gas3/g10/sdk/check_enter`

- 入参 请求体 `aid`、`client_login_sn`、`hostid`、`login_channel`、`roleid`、`sdkuid`。
- 请求体模板 `{"aid":"〈aid〉","client_login_sn":"〈client_login_sn〉","hostid":"〈hostid〉","login_channel":"〈login_channel〉","roleid":"〈roleid〉","sdkuid":"〈sdkuid〉"}`。
- 响应 `〈samples.checkEnter()〉`。
- 实现 `lib/routes-game.js:562`。

### protocol · template · v89 · latest.json

`GET /protocol/api/template/v89/latest.json`

- 入参 查询 `data`。
- 响应 `{}`。
- 实现 `lib/routes-game.js:571`。

### pl · 热更清单

`GET /pl/patch_list8`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:613`。

### pl · 渠道热更清单

`GET /pl/patch_list:channel`

- 入参 路径 `channel`。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:615`。

### pl · 热更清单

`GET /pl/patch_list`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:616`。

### 画像资源 · *

`GET /portrait-assets/*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:690`。

### 画像修复资源 · *

`GET /portrait-repair/*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:692`。

### 音频资源 · *

`GET /sound-assets/*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:733`。

### 游戏资源 · res · *

`GET /game-assets/res/*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:755`。

### 分包资源 · *

`GET /mini2/*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:776`。

### main.retail*

`GET /main.retail*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:798`。

### retail*

`GET /retail*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:799`。

### 热更包 · *

`GET /hotfix-retail/*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:800`。

### 热更包 · 参数 ver

`GET /hotfix-retail/:ver`

- 入参 路径 `ver`。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:801`。

### pl · 分包地址

`GET /pl/z_new_package_url`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `文本/资源`。
- 实现 `lib/routes-game.js:803`。

### pl · 分包清单

`GET /pl/minifile_list2`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:847`。

### pl · 预下载清单

`GET /pl/preminifile_list2`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:848`。

### real3d · *

`GET /real3d/*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:854`。

### map_ink · *

`GET /map_ink/*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:867`。

### 参数 version.zip

`GET /:version.zip`

- 入参 路径 `version`。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-game.js:923`。

### 支付 · 充值入口

`GET /pay/recharge`

- 入参 查询 `accountId`、`good_id`、`role_id`、`server_id`、`userId`。
- 响应 `302 → 〈loc〉`。
- 实现 `lib/routes-game.js:927`。

### favicon.ico

`GET /favicon.ico`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `无响应体`。
- 实现 `lib/routes-game.js:946`。

### 首页

`GET /`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"service": "stzb mock server · game side", "doc": "游戏接口文档.md", "dashboard": 〈字符串〉, "endpoints": ["GET  /gas3/g10/sdk/server_time", "GET  /gas3/g10/sdk/get_sdk_aas_config", "POST /gas3/g10/sdk/uni_sauth", "POST /gas3/g10/sdk/check_enter", "GET  /ntunisdk/mpay/games/:gid/config", "GET  /ntunisdk/mpay/games/:gid/login_methods", 〈字符串〉, "GET  /api/auth/login", "POST /api/auth/login", "GET  /protocol/api/template/v89/latest.json", …], "tcp": [〈字符串〉, 〈字符串〉]}`。
- 实现 `lib/routes-game.js:950`。

### 城池 · 叛变

`POST /api/city/rebel`

- 入参 请求体 `resources`、`serverId`。
- 请求体模板 `{"resources":"〈resources〉","serverId":"〈serverId〉"}`。
- 响应 `401 {"ok": false, "error": "unauthorized"}` / `400 {"ok": false, "error": "invalid_server"}` / `{"ok": 〈r.ok〉, "error": 〈r.error〉, "remaining": 〈r.remaining〉}`。
- 实现 `lib/routes-game.js:976`。

### 备战区 · 当前用户

`GET /api/season-preparation/me`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, "players": 〈players〉, "batches": 〈batches〉}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/season-preparation.js:283`。

### 赛季结算 · 当前用户

`GET /api/season-settlement/me`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, "records": 〈records〉}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/season-preparation.js:293`。

### 备战区 · 当前用户 · 参数 action

`POST /api/season-preparation/me/:action`

- 入参 路径 `action`；请求体 `batchId`、`key`、`mode`。
- 请求体模板 `{"batchId":"〈batchId〉","key":"〈key〉","mode":"〈mode〉"}`。
- 响应 `{"ok": true, …}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/season-preparation.js:330`。

## 商城

### mall-art · imperial-palace-v1.jpg

`GET /mall-art/imperial-palace-v1.jpg`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `文本/资源`。
- 实现 `lib/routes-mall.js:716`。

### mall · rankings

`GET /mall/rankings`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `HTML`。
- 实现 `lib/routes-mall.js:726`。

### 排行榜

`GET /api/leaderboard`

- 入参 查询 `accountId`、`metric`、`period`、`serverId`、`userId`。
- 响应 `404 {"code": 404, "msg": "区服不存在"}` / `400 {"code": 400, "msg": "排行榜参数无效"}` / `{"code": 200, "msg": "ok", "data": {"serverName": 〈server.name〉, "day": 〈view.day〉, "seasonName": 〈动态字段〉, "rows": 〈函数()〉, "me": 〈动态值〉}}` / `503 {"code": 503, "msg": "排行榜暂不可用"}`。
- 实现 `lib/routes-mall.js:727`。

### mall

`GET /mall`

- 入参 查询 `accountId`、`agentId`、`goodId`、`invitationCode`、`serverId`、`sign`、`userId`。
- 响应 `302 → 〈dest.toString()〉` / `HTML`。
- 实现 `lib/routes-mall.js:754`。

### 认证 · 登录

`POST /api/auth/login`

- 入参 请求体 `account`、`password`、`phone`、`username`。
- 请求体模板 `{"account":"〈account〉","password":"〈password〉","phone":"〈phone〉","username":"〈username〉"}`。
- 响应 `401 {"code": 401, "msg": "账号或密码错误"}` / `{"code": 200, "msg": "ok", "data": {"token": 〈token〉, "accountId": 〈user.sdkuid〉, "nickname": 〈user.nickname〉}}`。
- 实现 `lib/routes-mall.js:799`。

### 角色区服

`GET /api/role-servers`

- 入参 查询 `accountId`。
- 响应 `{"code": 200, "msg": "ok", "data": 〈list〉}`。
- 实现 `lib/routes-mall.js:814`。

### 角色区服 · 选择

`POST /api/role-servers/select`

- 入参 请求体 `roleId`、`serverId`、`server_id`、`userId`。
- 请求体模板 `{"roleId":"〈roleId〉","serverId":"〈serverId〉","server_id":"〈server_id〉","userId":"〈userId〉"}`。
- 响应 `400 {"code": 400, "msg": "serverId 与 roleId 必填"}` / `{"code": 200, "msg": "ok", "data": {"serverId": 〈serverId〉, "roleId": 〈roleId〉, "selected": true}}`。
- 实现 `lib/routes-mall.js:839`。

### 认证 · 支付会话

`GET /api/auth/paylite-session`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"code": 200, "msg": "ok", "data": {"orderSn": 〈orderSn〉, "session": 〈session〉, "payChannel": "paylite", "expireAt": 〈动态值〉, "notifyUrl": 〈字符串〉}}`。
- 实现 `lib/routes-mall.js:852`。

### 商品

`GET /api/goods`

- 入参 查询 `accountId`、`serverId`、`server_id`、`userId`。
- 响应 `{"code": 200, "msg": "ok", "data": 〈goodsList()〉, "balance": 〈动态值〉}`。
- 实现 `lib/routes-mall.js:871`。

### 皮肤 · 使用

`POST /api/skin/apply`

- 入参 请求体 `account`、`accountId`、`goodId`、`good_id`、`serverId`、`server_id`、`userId`、`user_id`。
- 请求体模板 `{"account":"〈account〉","accountId":"〈accountId〉","goodId":"〈goodId〉","good_id":"〈good_id〉","serverId":"〈serverId〉","server_id":"〈server_id〉","userId":"〈userId〉","user_id":"〈user_id〉"}`。
- 响应 `400 {"code": 400, "msg": "外观商品不存在"}` / `400 {"code": 400, "msg": "缺少 accountId"}` / `404 {"code": 404, "msg": "该区服下没有角色"}` / `400 {"code": 400, "msg": "请先在游戏邮件中领取外观"}` / `{"code": 200, "msg": "ok", "data": {"applied": true, "goodId": 〈goodId〉, "skinType": 〈动态值〉, "skinId": 〈good.skinId〉, "rewardText": 〈rewardTextOf()〉}}`。
- 实现 `lib/routes-mall.js:879`。

### 武将

`GET /api/heroes`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"code": 200, "msg": "ok", "data": 〈heroCatalog()〉}`。
- 实现 `lib/routes-mall.js:916`。

### 头像框 · 领取

`POST /api/border/claim`

- 入参 请求体 `accountId`、`heroId`、`serverId`。
- 请求体模板 `{"accountId":"〈accountId〉","heroId":"〈heroId〉","serverId":"〈serverId〉"}`。
- 响应 `404 {"code": 404, "msg": "该区服下没有角色"}` / `400 {"code": 400, "msg": "请选择有效的五星武将"}` / `400 {"code": 400, "msg": 〈result.error〉}` / `{"code": 200, "msg": "ok", "data": {"rewardText": "御龙卡框已解锁"}}`。
- 实现 `lib/routes-mall.js:921`。

### 订单 · 创建

`POST /api/order/create`

- 入参 请求体 `account`、`accountId`、`goodId`、`good_id`、`heroId`、`hero_id`、`paymentMethod`、`serverId`、`server_id`、`userId`、`user_id`。
- 请求体模板 `{"account":"〈account〉","accountId":"〈accountId〉","goodId":"〈goodId〉","good_id":"〈good_id〉","heroId":"〈heroId〉","hero_id":"〈hero_id〉","paymentMethod":"〈paymentMethod〉","serverId":"〈serverId〉","server_id":"〈server_id〉","userId":"〈userId〉","user_id":"〈user_id〉"}`。
- 响应 `400 {"code": 400, "msg": "商品不存在"}` / `400 {"code": 400, "msg": "请使用卡框直接领取入口"}` / `400 {"code": 400, "msg": "缺少 accountId"}` / `400 {"code": 400, "msg": "支付方式无效"}` / `403 {"code": 403, "msg": 〈动态值〉}`。
- 实现 `lib/routes-mall.js:939`。

### 订单 · 参数 sn

`GET /api/order/:sn`

- 入参 路径 `sn`。
- 响应 `404 {"code": 404, "msg": "订单不存在"}` / `{"code": 200, "msg": "ok", "data": 〈orderView()〉}`。
- 实现 `lib/routes-mall.js:1063`。

### 订单

`GET /api/orders`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `403 {"code": 403, "msg": "请通过个人首页查看订单"}`。
- 实现 `lib/routes-mall.js:1072`。

### 钱包 · 订单

`POST /api/wallet/orders`

- 入参 请求体 `accountId`、`createdAt`、`serverId`。
- 请求体模板 `{"accountId":"〈accountId〉","createdAt":"〈createdAt〉","serverId":"〈serverId〉"}`。
- 响应 `403 {"code": 403, "msg": "请使用安全支付页面"}` / `{"code": 200, "data": []}` / `{"code": 200, "data": 〈list〉}`。
- 实现 `lib/routes-mall.js:1073`。

### 钱包 · 汇总

`POST /api/wallet/summary`

- 入参 请求体 `accountId`、`serverId`。
- 请求体模板 `{"accountId":"〈accountId〉","serverId":"〈serverId〉"}`。
- 响应 `403 {"code": 403, "msg": "请使用安全支付页面"}` / `{"code": 200, "data": {…, "configured": 〈动态值〉}}` / `503 {"code": 503, "msg": "钱包暂不可用"}`。
- 实现 `lib/routes-mall.js:1086`。

### 钱包 · 充值

`POST /api/wallet/topup`

- 入参 请求体 `accountId`、`amount`、`serverId`。
- 请求体模板 `{"accountId":"〈accountId〉","amount":"〈amount〉","serverId":"〈serverId〉"}`。
- 响应 `400 {"code": 400, "msg": "充值金额须为 0.10 至 5000 元，最多两位小数"}` / `404 {"code": 404, "msg": "该区服下没有角色"}` / `403 {"code": 403, "msg": "请先验证支付密码"}` / `503 {"code": 503, "msg": "充值订单保存失败"}` / `{"code": 200, "data": 〈orderView()〉}`。
- 实现 `lib/routes-mall.js:1103`。

### 数捷支付 · 导出资料

`POST /api/shujie/profile-export`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-mall.js:1123`。

### 数捷支付 · 恢复资料

`POST /api/shujie/profile-restore`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-mall.js:1124`。

### 数捷支付 · 支付密码状态

`POST /api/shujie/password-status`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-mall.js:1125`。

### 数捷支付 · 验证支付密码

`POST /api/shujie/password-verify`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-mall.js:1126`。

### 数捷支付 · 结账

`POST /api/shujie/checkout`

- 入参 请求体 `orderSn`、`type`。
- 请求体模板 `{"orderSn":"〈orderSn〉","type":"〈type〉"}`。
- 响应 `403 {"code": 403, "msg": "请重新验证支付密码"}` / `409 {"code": 409, "msg": "订单状态不可支付"}` / `400 {"code": 400, "msg": "支付方式无效，请重新下单"}` / `{"code": 200, "msg": "ok", "data": 〈result〉}` / `503 {"code": 503, "msg": "支付订单保存失败"}`。
- 实现 `lib/routes-mall.js:1127`。

### 数捷支付 · 回调

`GET /api/shujie/notify`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-mall.js:1203`。

### 数捷支付 · 回调

`POST /api/shujie/notify`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-mall.js:1204`。

### 数捷支付 · 支付返回

`GET /api/shujie/return`

- 入参 查询 `order`。
- 响应 `文本/资源` / `302 → 〈dest.toString()〉`。
- 实现 `lib/routes-mall.js:1205`。

### 支付 · 模拟

`POST /api/pay/mock`

- 入参 请求体 `channel`、`orderSn`、`sn`。
- 请求体模板 `{"channel":"〈channel〉","orderSn":"〈orderSn〉","sn":"〈sn〉"}`。
- 响应 `404 {"code": 404, "msg": "订单不存在"}` / `403 {"code": 403, "msg": "付费订单必须通过真实支付通道"}` / `503 {"code": 503, "msg": "推广账本保存失败，请稍后重试"}` / `{"code": 200, "msg": "ok", "data": 〈orderView()〉}`。
- 实现 `lib/routes-mall.js:1218`。

### 支付 · 代理确认

`POST /api/pay/agent-confirm`

- 入参 请求体 `amountCents`、`orderSn`、`timestamp`、`transactionId`。
- 请求体模板 `{"amountCents":"〈amountCents〉","orderSn":"〈orderSn〉","timestamp":"〈timestamp〉","transactionId":"〈transactionId〉"}`。
- 响应 `401 {"code": 401, "msg": "支付签名无效或已过期"}` / `400 {"code": 400, "msg": "订单号或支付流水号无效"}` / `404 {"code": 404, "msg": "订单不存在"}` / `400 {"code": 400, "msg": "支付金额与订单不符"}` / `409 {"code": 409, "msg": "订单已由其他方式处理"}`。
- 实现 `lib/routes-mall.js:1265`。

### 支付 · 回调

`POST /api/pay/notify`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `410 {"code": 410, "msg": "旧回调入口已停用"}`。
- 实现 `lib/routes-mall.js:1300`。

### 支付通知

`GET /api/pay-notifies`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `401 {"code": 401, "msg": "需要管理员认证"}` / `{"code": 200, "data": 〈store.payNotifies〉}`。
- 实现 `lib/routes-mall.js:1303`。

### 管理 · 待处理

`GET /api/admin/pending`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `401 {"code": 401, "msg": "需要 x-mall-key"}` / `{"code": 200, "msg": "ok", "data": {"orders": 〈store.orders.size〉, "pending": 〈pending〉, "failed": 〈failed〉}}`。
- 实现 `lib/routes-mall.js:1318`。

### 管理 · 补单

`POST /api/admin/makeup`

- 入参 请求体 `count`、`goodId`、`good_id`、`heroId`、`note`、`serverId`、`userId`、`userid`。
- 请求体模板 `{"count":"〈count〉","goodId":"〈goodId〉","good_id":"〈good_id〉","heroId":"〈heroId〉","note":"〈note〉","serverId":"〈serverId〉","userId":"〈userId〉","userid":"〈userid〉"}`。
- 响应 `401 {"code": 401, "msg": "需要 x-mall-key"}` / `400 {"code": 400, "msg": "userid / goodId 必填"}` / `404 {"code": 404, "msg": 〈动态值〉}` / `400 {"code": 400, "msg": "数量无效"}` / `400 {"code": 400, "msg": "请选择有效五星武将"}`。
- 实现 `lib/routes-mall.js:1329`。

### assets · *

`GET /assets/*`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `文本/资源`。
- 实现 `lib/routes-mall.js:1383`。

### favicon.ico

`GET /favicon.ico`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `无响应体`。
- 实现 `lib/routes-mall.js:1388`。

### 首页

`GET /`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `302 → 〈字符串〉`。
- 实现 `lib/routes-mall.js:1392`。

## 后台

### 群雄逐鹿

`GET /qunxiong`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `HTML`。
- 实现 `lib/routes-admin.js:51`。

### 群雄逐鹿 · 参数 sid

`GET /api/qunxiong/:sid`

- 入参 路径 `sid`。
- 响应 `400 {"ok": false, "error": "该区未启用群雄逐鹿"}` / `{"ok": true, "server": {"id": 〈sid〉, "name": 〈server.name〉}, "factions": 〈theme.cfg.factions.map()〉, "players": 〈chars.map()〉, "status": 〈preview.status〉, "standings": 〈preview.snapshot.standings〉}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/routes-admin.js:55`。

### 群雄逐鹿 · 参数 sid · 阵营

`POST /api/qunxiong/:sid/faction`

- 入参 路径 `sid`；请求体 `confirmId`、`faction`、`uid`。
- 请求体模板 `{"confirmId":"〈confirmId〉","faction":"〈faction〉","uid":"〈uid〉"}`。
- 响应 `400 {"ok": false, "error": "区服或阵营参数无效"}` / `{"ok": true}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/routes-admin.js:67`。

### 转季迁移 · 参数 sid · 参数 target · 预览

`GET /api/season-rollover/:sid/:target/preview`

- 入参 路径 `sid`、`target`。
- 响应 `{"ok": true, …}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/routes-admin.js:89`。

### 转季迁移 · 参数 sid · 参数 target · 参数 action

`POST /api/season-rollover/:sid/:target/:action`

- 入参 路径 `action`、`sid`、`target`；请求体 `confirmId`、`token`。
- 请求体模板 `{"confirmId":"〈confirmId〉","token":"〈token〉"}`。
- 响应 `{"ok": true, …}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/routes-admin.js:96`。

### 备战区 · 状态

`GET /api/war-preparation/status`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, "cycles": 〈函数()〉}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/routes-admin.js:107`。

### 备战区 · 重试

`POST /api/war-preparation/retry`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, "cycles": 〈函数()〉}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/routes-admin.js:112`。

### 赛季结算 · 参数 sid · 预览

`GET /api/season-settlement/:sid/preview`

- 入参 路径 `sid`。
- 响应 `404 {"ok": false, "error": "区服不存在"}` / `{"ok": true, …}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/routes-admin.js:119`。

### 赛季结算 · 参数 sid · 确认结算

`POST /api/season-settlement/:sid/finalize`

- 入参 请求体 `confirmId`、`token`；路径 `sid`。
- 请求体模板 `{"confirmId":"〈confirmId〉","token":"〈token〉"}`。
- 响应 `404 {"ok": false, "error": "区服不存在"}` / `{"ok": true, …}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/routes-admin.js:126`。

### 赛季结算 · 参数 sid · 演出测试

`POST /api/season-settlement/:sid/presentation-test`

- 入参 请求体 `confirmId`、`dryRun`、`queueOnly`、`replayUid`；路径 `sid`。
- 请求体模板 `{"confirmId":"〈confirmId〉","dryRun":"〈dryRun〉","queueOnly":"〈queueOnly〉","replayUid":"〈replayUid〉"}`。
- 响应 `400 {"ok": false, "error": "请确认区服 ID"}` / `400 {"ok": false, "error": "需要已完成的结算"}` / `400 {"ok": false, "error": "重播需要指定在线且有资格的角色"}` / `{"ok": 〈动态值〉, "queued": 〈动态值〉}` / `{"ok": 〈动态值〉, "sent": 〈sent〉}`。
- 实现 `lib/routes-admin.js:138`。

### 系统 · 指标

`GET /api/system/metrics`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `〈monitor.snapshot()〉`。
- 实现 `lib/routes-admin.js:174`。

### 首页

`GET /`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `文本/资源`。
- 实现 `lib/routes-admin.js:190`。

### index.html

`GET /index.html`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:199`。

### app.js

`GET /app.js`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:200`。

### style.css

`GET /style.css`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:201`。

### servers.html

`GET /servers.html`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:202`。

### servers.js

`GET /servers.js`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:203`。

### world.html

`GET /world.html`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:204`。

### world.js

`GET /world.js`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:205`。

### config.html

`GET /config.html`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:206`。

### config.js

`GET /config.js`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:207`。

### gm.html

`GET /gm.html`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:208`。

### gm.js

`GET /gm.js`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:209`。

### mail-hero-picker.js

`GET /mail-hero-picker.js`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:210`。

### app-new.html

`GET /app-new.html`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:211`。

### app-new.js

`GET /app-new.js`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:212`。

### app-new.css

`GET /app-new.css`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:213`。

### system-dashboard.js

`GET /system-dashboard.js`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:214`。

### favicon.ico

`GET /favicon.ico`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `无响应体`。
- 实现 `lib/routes-admin.js:215`。

### 上传

`GET /upload`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `HTML`。
- 实现 `lib/routes-admin.js:225`。

### upload-log

`POST /api/upload-log`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `400 {"ok": false, "msg": "没收到内容"}` / `{"ok": true, "file": 〈file〉, "bytes": 〈bytes〉, "lines": 〈动态字段〉}` / `500 {"ok": false, "msg": 〈字符串〉}`。
- 实现 `lib/routes-admin.js:279`。

### 客户端日志

`GET /api/client-logs`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"dir": 〈LOG_DIR〉, "logs": 〈list〉}`。
- 实现 `lib/routes-admin.js:297`。

### 日志

`GET /api/logs`

- 入参 查询 `limit`。
- 响应 `{"logs": 〈logger.recent()〉, "stats": 〈logger.snapshotStats()〉}`。
- 实现 `lib/routes-admin.js:309`。

### 统计

`GET /api/stats`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"stats": 〈logger.snapshotStats()〉, "state": {"users": 〈store.users.size〉, "sessions": 〈store.sessions.size〉, "tokens": 〈store.tokens.size〉, "payNotifies": 〈store.payNotifies.length〉}, "ports": {"http": 〈cfg.httpPort〉, "mall": 〈cfg.mallPort〉, "loginTcp": 〈cfg.loginTcp〉, "gameTcp": 〈cfg.gameTcp〉}}`。
- 实现 `lib/routes-admin.js:314`。

### 日志 · 清空

`POST /api/logs/clear`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true}`。
- 实现 `lib/routes-admin.js:332`。

### 日志 · 实时流

`GET /api/logs/stream`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:338`。

### 命令名称

`GET /api/cmd-names`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `〈CMD_NAMES〉`。
- 实现 `lib/routes-admin.js:364`。

### 公告 · 测试

`POST /api/notice/test`

- 入参 请求体 `attacker`、`count`、`defender`、`enemyUid`、`joinId`、`serverId`、`uid`、`wid`。
- 请求体模板 `{"attacker":"〈attacker〉","count":"〈count〉","defender":"〈defender〉","enemyUid":"〈enemyUid〉","joinId":"〈joinId〉","serverId":"〈serverId〉","uid":"〈uid〉","wid":"〈wid〉"}`。
- 响应 `{"ok": true, "pushed": 〈pushed〉}`。
- 实现 `lib/routes-admin.js:370`。

### 占领 · 测试

`POST /api/occupation/test`

- 入参 请求体 `serverId`、`uid`、`wid`。
- 请求体模板 `{"serverId":"〈serverId〉","uid":"〈uid〉","wid":"〈wid〉"}`。
- 响应 `〈函数()〉`。
- 实现 `lib/routes-admin.js:387`。

### 国家 · notice-test

`POST /api/nation/notice-test`

- 入参 请求体 `kind`、`serverId`、`unionId`。
- 请求体模板 `{"kind":"〈kind〉","serverId":"〈serverId〉","unionId":"〈unionId〉"}`。
- 响应 `〈函数()〉`。
- 实现 `lib/routes-admin.js:391`。

### 连战 · 部队效果测试

`POST /api/streak/army-effect-test`

- 入参 请求体 `armyId`、`battleEffect`、`index`、`serverId`、`uid`、`wid`。
- 请求体模板 `{"armyId":"〈armyId〉","battleEffect":"〈battleEffect〉","index":"〈index〉","serverId":"〈serverId〉","uid":"〈uid〉","wid":"〈wid〉"}`。
- 响应 `{"ok": true, "pushed": 〈pushed〉}`。
- 实现 `lib/routes-admin.js:395`。

### 连战 · 战斗展示

`POST /api/streak/army-battle-show`

- 入参 请求体 `armyId`、`battleShow`、`clear`、`serverId`、`uid`。
- 请求体模板 `{"armyId":"〈armyId〉","battleShow":"〈battleShow〉","clear":"〈clear〉","serverId":"〈serverId〉","uid":"〈uid〉"}`。
- 响应 `{"ok": true, "result": 〈函数()〉}`。
- 实现 `lib/routes-admin.js:408`。

### 连战 · 演示

`POST /api/streak/demo`

- 入参 请求体 `armyId`、`battleShow`、`bg`、`hero`、`name`、`num`、`restoreMs`、`serverId`、`uid`、`wid`。
- 请求体模板 `{"armyId":"〈armyId〉","battleShow":"〈battleShow〉","bg":"〈bg〉","hero":"〈hero〉","name":"〈name〉","num":"〈num〉","restoreMs":"〈restoreMs〉","serverId":"〈serverId〉","uid":"〈uid〉","wid":"〈wid〉"}`。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/routes-admin.js:416`。

### 连战 · 部队字典测试

`POST /api/streak/army-dict-test`

- 入参 请求体 `armyId`、`battleEffect`、`name`、`serverId`、`uid`、`wid`。
- 请求体模板 `{"armyId":"〈armyId〉","battleEffect":"〈battleEffect〉","name":"〈name〉","serverId":"〈serverId〉","uid":"〈uid〉","wid":"〈wid〉"}`。
- 响应 `{"ok": true, "result": 〈函数()〉}`。
- 实现 `lib/routes-admin.js:431`。

### tcp · 发送

`POST /api/tcp/send`

- 入参 请求体 `auth`、`cmd`、`payload`、`port`、`seq`、`serverId`、`wait`。
- 请求体模板 `{"auth":"〈auth〉","cmd":"〈cmd〉","payload":"〈payload〉","port":"〈port〉","seq":"〈seq〉","serverId":"〈serverId〉","wait":"〈wait〉"}`。
- 响应 `400 {"ok": false, "error": "cmd 必填"}` / `{"ok": 〈动态值〉, "error": 〈动态值〉, "sent": {"port": 〈port〉, "cmd": 〈cmd〉, "cmdName": 〈cmdName()〉, "seq": 〈seq〉, "serverId": 〈serverId〉, "payload": 〈payloadText〉}, "frames": 〈received〉}`。
- 实现 `lib/routes-admin.js:440`。

### 配置

`GET /api/config`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `〈gameConfig.load()〉`。
- 实现 `lib/routes-admin.js:539`。

### 配置

`POST /api/config`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `业务失败 {"ok": false, "errors": 〈errs〉}` / `{"ok": true, "config": 〈saved〉}` / `业务失败 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/routes-admin.js:543`。

### 市集目录

`GET /api/market-catalog`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, …}`。
- 实现 `lib/routes-admin.js:559`。

### 配置中心

`GET /api/config-center`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, "items": 〈configCenter.meta()〉}`。
- 实现 `lib/routes-admin.js:564`。

### packs

`GET /api/packs`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, "packs": 〈packs〉}`。
- 实现 `lib/routes-admin.js:569`。

### 配置中心 · 参数 key

`GET /api/config-center/:key`

- 入参 路径 `key`。
- 响应 `〈j〉`。
- 实现 `lib/routes-admin.js:589`。

### 配置中心 · 参数 key

`POST /api/config-center/:key`

- 入参 路径 `key`；请求体 `value`。
- 请求体模板 `{"value":"〈value〉"}`。
- 响应 `400 {"ok": false, "error": "缺少 value"}` / `400 〈res〉` / `{"ok": true, …}`。
- 实现 `lib/routes-admin.js:594`。

### 配置中心 · 参数 key · 备份

`GET /api/config-center/:key/backups`

- 入参 路径 `key`。
- 响应 `{"ok": true, "backups": 〈configCenter.listBackups()〉}`。
- 实现 `lib/routes-admin.js:605`。

### 配置中心 · 参数 key · 恢复

`POST /api/config-center/:key/restore`

- 入参 路径 `key`；请求体 `name`。
- 请求体模板 `{"name":"〈name〉"}`。
- 响应 `400 {"ok": false, "error": "缺少备份名 name"}` / `400 〈res〉` / `{"ok": true, …}`。
- 实现 `lib/routes-admin.js:609`。

### 状态

`GET /api/state`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"users": 〈函数()〉, "tokens": 〈store.tokenCount()〉, "sessions": 〈store.sessions.size〉, "payNotifies": 〈store.payNotifies〉}`。
- 实现 `lib/routes-admin.js:618`。

### 自定义武将

`GET /api/custom-heroes`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"heroes": [〈动态字段〉], "clientBuild": "yingzheng-v1"}`。
- 实现 `lib/routes-admin.js:633`。

### GM · 自定义武将

`POST /api/gm/custom-hero`

- 入参 请求体 `clientBuild`、`serverId`、`userid`。
- 请求体模板 `{"clientBuild":"〈clientBuild〉","serverId":"〈serverId〉","userid":"〈userid〉"}`。
- 响应 `400 {"ok": false, "error": "custom_client_required", "required": 〈custom.definition.clientBuild〉}` / `400 {"ok": false, "error": "invalid_character"}` / `404 {"ok": false, "error": "character_not_found"}` / `{"ok": true, "existing": true, "hero": 〈existing〉, "reloginRequired": true}` / `{"ok": true, "hero": 〈granted.hero〉, "reloginRequired": true, "clientBuild": 〈custom.definition.clientBuild〉}`。
- 实现 `lib/routes-admin.js:637`。

### GM · 货币

`POST /api/gm/currency`

- 入参 请求体 `absolute`、`hufu`、`serverId`、`sid`、`uid`、`userid`、`yufu`。
- 请求体模板 `{"absolute":"〈absolute〉","hufu":"〈hufu〉","serverId":"〈serverId〉","sid":"〈sid〉","uid":"〈uid〉","userid":"〈userid〉","yufu":"〈yufu〉"}`。
- 响应 `400 {"ok": false, "error": "userid 必填"}` / `400 {"ok": false, "error": "hufu / yufu 至少给一个"}` / `404 {"ok": false, "error": 〈字符串〉}` / `{"ok": true, "userid": 〈userid〉, "serverId": 〈serverId〉, "hufu": 〈r.hufu〉, "yufu": 〈r.yufu〉, "pushed": 〈pushed〉}`。
- 实现 `lib/routes-admin.js:655`。

### GM · 战法经验

`POST /api/gm/skill_exp`

- 入参 请求体 `absolute`、`amount`、`serverId`、`sid`、`uid`、`userid`。
- 请求体模板 `{"absolute":"〈absolute〉","amount":"〈amount〉","serverId":"〈serverId〉","sid":"〈sid〉","uid":"〈uid〉","userid":"〈userid〉"}`。
- 响应 `400 {"ok": false, "error": "userid 必填"}` / `400 {"ok": false, "error": "amount 必须是数字"}` / `404 {"ok": false, "error": 〈字符串〉}` / `{"ok": true, "userid": 〈userid〉, "serverId": 〈serverId〉, "before": 〈before〉, "skill": 〈res.skill〉, "pushed": 〈pushed〉}`。
- 实现 `lib/routes-admin.js:686`。

### GM · 资源

`POST /api/gm/resource`

- 入参 请求体 `absolute`、`k`、`raiseCap`、`serverId`、`sid`、`uid`、`userid`。
- 请求体模板 `{"absolute":"〈absolute〉","k":"〈k〉","raiseCap":"〈raiseCap〉","serverId":"〈serverId〉","sid":"〈sid〉","uid":"〈uid〉","userid":"〈userid〉"}`。
- 响应 `400 {"ok": false, "error": "userid 必填"}` / `404 {"ok": false, "error": 〈字符串〉}` / `400 {"ok": false, "error": 〈字符串〉}` / `400 {"ok": false, "error": "wood/stone/iron/food 至少给一个"}` / `{"ok": true, "userid": 〈userid〉, "serverId": 〈serverId〉, "before": 〈before〉, "after": 〈after〉, "caps": 〈caps〉, "pushed": 〈pushed〉}`。
- 实现 `lib/routes-admin.js:717`。

### GM · 部队 · 补兵

`POST /api/gm/army/refill`

- 入参 请求体 `serverId`、`sid`、`uid`、`userid`。
- 请求体模板 `{"serverId":"〈serverId〉","sid":"〈sid〉","uid":"〈uid〉","userid":"〈userid〉"}`。
- 响应 `400 {"ok": false, "error": "userid 必填"}` / `404 {"ok": false, "error": 〈字符串〉}` / `{"ok": true, "userid": 〈userid〉, "serverId": 〈serverId〉, "before": 〈before〉, "after": 〈after〉, "pushed": 〈pushed〉}`。
- 实现 `lib/routes-admin.js:761`。

### GM · 武将

`GET /api/gm/heroes`

- 入参 查询 `q`。
- 响应 `{"ok": true, "heroes": 〈catalog.search()〉, "max": 〈catalog.MAX_HEROES〉}`。
- 实现 `lib/routes-admin.js:820`。

### GM · 邮件

`POST /api/gm/mail`

- 入参 请求体 `body`、`force`、`from`、`heroes`、`hufu`、`items`、`k`、`raiseCap`、`reserve`、`serverId`、`sid`、`title`、`uid`、`userid`、`yufu`。
- 请求体模板 `{"body":"〈body〉","force":"〈force〉","from":"〈from〉","heroes":"〈heroes〉","hufu":"〈hufu〉","items":"〈items〉","k":"〈k〉","raiseCap":"〈raiseCap〉","reserve":"〈reserve〉","serverId":"〈serverId〉","sid":"〈sid〉","title":"〈title〉","uid":"〈uid〉","userid":"〈userid〉","yufu":"〈yufu〉"}`。
- 响应 `400 {"ok": false, "error": "userid 必填"}` / `404 {"ok": false, "error": 〈字符串〉}` / `400 {"ok": false, "error": 〈heroCheck.error〉}` / `400 {"ok": false, "error": "预备兵数量需为 0~100000000 的整数"}` / `400 {"ok": false, "error": 〈字符串〉}`。
- 实现 `lib/routes-admin.js:825`。

### GM · 邮件 · 移除

`POST /api/gm/mail/remove`

- 入参 请求体 `id`、`mailId`、`serverId`、`sid`、`uid`、`userid`。
- 请求体模板 `{"id":"〈id〉","mailId":"〈mailId〉","serverId":"〈serverId〉","sid":"〈sid〉","uid":"〈uid〉","userid":"〈userid〉"}`。
- 响应 `400 {"ok": false, "error": "userid 与 mailId 必填"}` / `{"ok": 〈ok〉, "mailId": 〈mailId〉}`。
- 实现 `lib/routes-admin.js:959`。

### 代理请求

`POST /api/proxy`

- 入参 请求体 `body`、`method`、`path`、`target`。
- 请求体模板 `{"body":"〈body〉","method":"〈method〉","path":"〈path〉","target":"〈target〉"}`。
- 响应 `{"ok": 〈动态值〉, …}`。
- 实现 `lib/routes-admin.js:971`。

### 角色 · 汇总

`GET /api/characters/summary`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, "characters": 〈函数()〉}`。
- 实现 `lib/routes-admin.js:1016`。

### 世界

`GET /api/world`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, "template": 〈world.template()〉, "characters": 〈world.listCharacters()〉}`。
- 实现 `lib/routes-admin.js:1023`。

### 世界

`POST /api/world`

- 入参 请求体 `characters`、`template`。
- 请求体模板 `{"characters":"〈characters〉","template":"〈template〉"}`。
- 响应 `{"ok": true, "template": 〈world.template()〉, "characters": 〈world.listCharacters()〉}`。
- 实现 `lib/routes-admin.js:1031`。

### 角色 · 删除

`POST /api/character/delete`

- 入参 请求体 `serverId`、`userid`。
- 请求体模板 `{"serverId":"〈serverId〉","userid":"〈userid〉"}`。
- 响应 `400 {"ok": false, "error": "需要 userid 和 serverId"}` / `{"ok": true, "characters": 〈world.listCharacters()〉}`。
- 实现 `lib/routes-admin.js:1058`。

### 角色 · 迁城

`POST /api/character/move-city`

- 入参 请求体 `serverId`、`userid`、`wid`。
- 请求体模板 `{"serverId":"〈serverId〉","userid":"〈userid〉","wid":"〈wid〉"}`。
- 响应 `400 {"ok": false, "error": "需要 userid 和 wid"}` / `404 {"ok": false, "error": 〈字符串〉}` / `400 {"ok": false, "error": 〈字符串〉}` / `{"ok": true, "key": 〈k〉, "name": 〈动态值〉, "oldWid": 〈oldWid〉, "wid": 〈wid〉, "coord": [〈tx〉, 〈ty〉]}`。
- 实现 `lib/routes-admin.js:1067`。

### 同盟

`GET /api/unions`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, …}`。
- 实现 `lib/routes-admin.js:1108`。

### 同盟

`POST /api/unions`

- 入参 请求体 `autoJoin`、`leaderUid`、`maxMember`、`name`、`notice`、`serverId`。
- 请求体模板 `{"autoJoin":"〈autoJoin〉","leaderUid":"〈leaderUid〉","maxMember":"〈maxMember〉","name":"〈name〉","notice":"〈notice〉","serverId":"〈serverId〉"}`。
- 响应 `400 〈r〉` / `{"ok": true, "union": 〈r.union〉}`。
- 实现 `lib/routes-admin.js:1112`。

### 同盟 · 参数 id · 公告

`POST /api/unions/:id/notice`

- 入参 路径 `id`；请求体 `actorUid`、`notice`。
- 请求体模板 `{"actorUid":"〈actorUid〉","notice":"〈notice〉"}`。
- 响应 `404 {"ok": false, "error": "同盟不存在"}` / `400 〈r〉` / `{"ok": true, "notice": 〈r.notice〉}`。
- 实现 `lib/routes-admin.js:1123`。

### 同盟 · 参数 id · 加入

`POST /api/unions/:id/join`

- 入参 路径 `id`；请求体 `userid`。
- 请求体模板 `{"userid":"〈userid〉"}`。
- 响应 `400 〈r〉` / `〈r〉`。
- 实现 `lib/routes-admin.js:1133`。

### 同盟 · 参数 id · 移出

`POST /api/unions/:id/kick`

- 入参 路径 `id`；请求体 `actorUid`、`userid`。
- 请求体模板 `{"actorUid":"〈actorUid〉","userid":"〈userid〉"}`。
- 响应 `404 {"ok": false, "error": "同盟不存在"}` / `400 〈r〉` / `〈r〉`。
- 实现 `lib/routes-admin.js:1141`。

### 同盟 · 参数 id · 盟主

`POST /api/unions/:id/leader`

- 入参 路径 `id`；请求体 `userid`。
- 请求体模板 `{"userid":"〈userid〉"}`。
- 响应 `400 〈r〉` / `〈r〉`。
- 实现 `lib/routes-admin.js:1152`。

### 同盟 · 参数 id · 自动加入

`POST /api/unions/:id/auto-join`

- 入参 路径 `id`；请求体 `autoJoin`。
- 请求体模板 `{"autoJoin":"〈autoJoin〉"}`。
- 响应 `400 〈r〉` / `〈r〉`。
- 实现 `lib/routes-admin.js:1160`。

### 同盟 · 参数 id · 同意

`POST /api/unions/:id/approve`

- 入参 路径 `id`；请求体 `userid`。
- 请求体模板 `{"userid":"〈userid〉"}`。
- 响应 `400 〈r〉` / `〈r〉`。
- 实现 `lib/routes-admin.js:1167`。

### 同盟 · 参数 id · 拒绝

`POST /api/unions/:id/reject`

- 入参 路径 `id`；请求体 `userid`。
- 请求体模板 `{"userid":"〈userid〉"}`。
- 响应 `400 〈r〉` / `〈r〉`。
- 实现 `lib/routes-admin.js:1175`。

### 同盟 · 参数 id · 解散

`POST /api/unions/:id/dissolve`

- 入参 路径 `id`。
- 响应 `400 〈r〉` / `〈r〉`。
- 实现 `lib/routes-admin.js:1182`。

### 区服

`GET /api/servers`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, "servers": 〈servers.list()〉, "stats": 〈servers.stats()〉, "statusMeta": 〈servers.statusMeta()〉, "tcpPreview": 〈servers.toTcpList()〉}`。
- 实现 `lib/routes-admin.js:1190`。

### 区服

`POST /api/servers`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `400 {"ok": false, "error": 〈res.error〉}` / `{"ok": true, "server": 〈res.server〉, "stats": 〈servers.stats()〉}`。
- 实现 `lib/routes-admin.js:1200`。

### 区服 · 参数 id

`POST /api/servers/:id`

- 入参 路径 `id`。
- 响应 `业务失败 {"ok": false, "error": 〈res.error〉}` / `{"ok": true, "server": 〈res.server〉, "stats": 〈servers.stats()〉}`。
- 实现 `lib/routes-admin.js:1207`。

### 财务 · 总览

`GET /api/finance/overview`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/agent-routes.js:48`。

### 代理

`GET /api/agents`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/agent-routes.js:52`。

### 代理

`POST /api/agents`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/agent-routes.js:57`。

### 代理 · 参数 id

`POST /api/agents/:id`

- 入参 路径 `id`。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/agent-routes.js:58`。

### 备战区

`GET /season-preparation`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `HTML`。
- 实现 `lib/season-preparation.js:237`。

### 备战区

`GET /api/season-preparation`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, …}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/season-preparation.js:239`。

### 备战区

`GET /season-preparation`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `HTML`。
- 实现 `lib/season-preparation.js:275`。

### 赛季结算

`GET /season-settlement`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `HTML`。
- 实现 `lib/season-preparation.js:279`。

## 代理门户

### 代理门户

`GET /agent-portal`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/agent-routes.js:61`。

### agent-portal.js

`GET /agent-portal.js`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/agent-routes.js:62`。

### agent-portal.css

`GET /agent-portal.css`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/agent-routes.js:63`。

### 代理门户 · 登录

`POST /api/agent-portal/login`

- 入参 请求体 `password`、`username`。
- 请求体模板 `{"password":"〈password〉","username":"〈username〉"}`。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/agent-routes.js:64`。

### 代理门户 · 当前用户

`GET /api/agent-portal/me`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/agent-routes.js:75`。

### 代理门户 · 退出

`POST /api/agent-portal/logout`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/agent-routes.js:80`。

## 后台合服管理

### 合服

`GET /season-merge`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `HTML`。
- 实现 `lib/season-merge.js:193`。

### 合服

`GET /api/season-merge`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"ok": true, "plans": 〈svc.list()〉}` / `400 {"ok": false, "error": 〈e.message〉}`。
- 实现 `lib/season-merge.js:195`。

## 交易平台

### 交易平台

`GET /trade`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `302 → 〈动态值〉` / `HTML`。
- 实现 `lib/trade-platform.js:124`。

### 交易平台 · 管理

`GET /trade/admin`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `HTML`。
- 实现 `lib/trade-platform.js:128`。

### 交易平台 · 商品目录

`GET /trade/api/catalog`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"code": 200, "data": 〈listings〉, "paymentEnabled": 〈payment.enabled〉}`。
- 实现 `lib/trade-platform.js:129`。

### 交易平台 · 操作

`POST /trade/api/action`

- 入参 请求体 `action`、`contact`、`createdAt`、`description`、`id`、`newPassword`、`newPhone`、`password`、`phone`、`price`、`title`、`type`。
- 请求体模板 `{"action":"〈action〉","contact":"〈contact〉","createdAt":"〈createdAt〉","description":"〈description〉","id":"〈id〉","newPassword":"〈newPassword〉","newPhone":"〈newPhone〉","password":"〈password〉","phone":"〈phone〉","price":"〈price〉","title":"〈title〉","type":"〈type〉"}`。
- 响应 `{"code": 200}` / `{"code": 200, "data": null}` / `{"code": 200, "data": {"uid": 〈user.uid〉, "roles": 〈roles()〉, "listings": 〈函数()〉, "orders": 〈函数()〉}}` / `{"code": 200, "data": 〈publicListing()〉}` / `{"code": 200, "data": {"orderId": 〈order.id〉, "url": "https://www.shujiepay.com/submit.php", "fields": 〈fields〉}}`。
- 实现 `lib/trade-platform.js:135`。

### 交易平台 · payment · 回调

`GET /trade/api/payment/notify`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/trade-platform.js:258`。

### 交易平台 · payment · 回调

`POST /trade/api/payment/notify`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 由辅助函数或文件响应决定，见源码。
- 实现 `lib/trade-platform.js:259`。

### 交易平台 · 管理 · data

`GET /trade/admin/data`

- 入参 无直接读取的字段；如调用辅助函数请查源码。
- 响应 `{"code": 200, "data": {"listings": 〈Object.values()〉, "orders": 〈Object.values()〉}}`。
- 实现 `lib/trade-platform.js:260`。

### 交易平台 · 管理 · 操作

`POST /trade/admin/action`

- 入参 请求体 `action`、`confirmed`、`id`、`reference`。
- 请求体模板 `{"action":"〈action〉","confirmed":"〈confirmed〉","id":"〈id〉","reference":"〈reference〉"}`。
- 响应 `{"code": 200}`。
- 实现 `lib/trade-platform.js:265`。

## 动态路由说明

后台备战区还有按 action 注册的 POST 路由，见 `lib/season-preparation.js:242`。允许的动作由该文件的 action 列表和处理逻辑决定。

## 动态注册的赛季接口

以下路径由动作列表注册。后台接口需要管理员权限。玩家接口使用登录会话，写操作还校验请求来源。请求体为 JSON。失败通常返回 HTTP 400 和 `{"ok":false,"error":"原因"}`。

| 接口名称 | 方法与路径 | 请求体 | 成功响应 |
| --- | --- | --- | --- |
| 备战角色暂存 | POST /api/season-preparation/stage | `{"sid":1}` | `{"ok":true,"added":1}` |
| 创建备战批次 | POST /api/season-preparation/createBatch | `{"name":"批次","season":"s2","targets":[2],"deadline":1799000000}` | `{"ok":true,"id":"<批次ID>"}` |
| 管理员报名 | POST /api/season-preparation/enroll | `{"batchId":"<批次ID>","key":"<角色档案键>","mode":"solo","actorUid":12345}` | `{"ok":true,"count":1}` |
| 管理员取消报名 | POST /api/season-preparation/cancel | `{"batchId":"<批次ID>","key":"<角色档案键>","actorUid":12345}` | `{"ok":true,"count":1}` |
| 锁定分服 | POST /api/season-preparation/lock | `{"batchId":"<批次ID>"}` | `{"ok":true,"count":1}` |
| 释放备战角色 | POST /api/season-preparation/release | `{"batchId":"<批次ID>"}` | `{"ok":true,"count":1}` |
| 玩家报名 | POST /api/season-preparation/me/enroll | `{"batchId":"<批次ID>","key":"<角色档案键>","mode":"solo"}` | `{"ok":true,"count":1}` |
| 玩家取消报名 | POST /api/season-preparation/me/cancel | `{"batchId":"<批次ID>","key":"<角色档案键>"}` | `{"ok":true,"count":1}` |
| 合服计划校验 | POST /api/season-merge/validate | `{"sources":[1],"targets":[2],"settleAt":1799000000,"mergeAt":1799000100,"launchAt":1799000200}` | `{"ok":true,"sources":[1],"targets":[2],"settleAt":1799000000,"mergeAt":1799000100,"launchAt":1799000200}` |
| 创建合服计划 | POST /api/season-merge/create | 同校验，可加 `name` | `{"ok":true,"id":"<计划ID>"}` |
| 取消合服计划 | POST /api/season-merge/cancel | `{"id":"<计划ID>"}` | `{"ok":true,"state":"<状态>"}` |
| 重试合服计划 | POST /api/season-merge/retry | `{"id":"<计划ID>"}` | `{"ok":true,"state":"<状态>"}` |

时间为 Unix 秒，实际需满足未来时间和顺序校验。备战目标服须为维护状态。团队报名使用 `mode:"team"`，需满足盟主或副盟主身份要求。详见 `lib/season-preparation.js` 和 `lib/season-merge.js`。
