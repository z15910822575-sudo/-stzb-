'use strict';
// 名将包已使用大小保底，旧爽玩赠卡停用。复用隔离测试验证新规则。
require('child_process').execFileSync(process.execPath, [require('path').join(__dirname, 'test_gacha_pity.js')], { stdio: 'inherit' });
