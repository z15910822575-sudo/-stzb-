# 支付 HTTPS 代理

使用 pay.xiaoxiangjia.icu，保留根域名现有解析。需在 DNSPod 添加 pay 的 A 记录，指向 38.76.211.134，且公网放行 TCP 443。不要添加指向其他地址的 AAAA 记录。

stzb-pay-activate.timer 每五分钟检查解析。解析正确时启动独立 Caddy 服务，通过 TLS-ALPN 获取证书。公网 HTTPS 验证成功后写入支付源配置并重启游戏服务。启用成功后定时器自行停用。

代理仅转发商城所需路径。管理员补单接口需要服务端环境变量 MALL_ADMIN_KEY 和 x-mall-key 请求头。不要公开密钥。
