# 2026-12-18 Consumer → each farmer: orders and support

Environment: local Worker on port 4320, built from the deployed commit, backed by a fresh export of production D1 (taken 2026-12-18, read-only). Production itself was not changed.

Accounts: consumer001; farmer001–004; admin001 (logged in, not needed for points).

Data note: farmer003 (山里果園) has no listed product in production, so consumers cannot order from that farm right now. For the test, farmer003 listed a product in the local copy only.

| Farmer | Order (product, points) | Farmer sees order | Support (project, points) | Farmer sees supporter | Farmer points gained (expected) | Sees other farmers' orders |
|---|---|---|---|---|---|---|
| farmer001 禾日友善農園 | 友善葉菜箱, 480 | yes, stage 訂單成立 | 授粉棲地營造, 160 | yes (consumer001, 2 supports, 320 total) | 640 (640) | no |
| farmer002 青谷稻作 | 節水栽培米 2 公斤, 360 | yes | 友善稻田生態復育, 220 | yes | 580 (580) | no |
| farmer003 山里果園 | 跨帳號測試蔬菜箱 (local only), 50 | yes | 太陽能冷藏設備, 360 | yes | 410 (410) | no |
| farmer004 暖田蔬果 | 減塑香草茶, 260 | yes | 循環包材導入, 180 | yes | 440 (440) | no |

Browser check (farmer003, local): the products page lists the order with recipient, address, and time 2026/12/18 00:23:59 (Taiwan time); the projects page supporter roster shows 「林＊晴 1 次・最近 2026/12/18 360 點」 with the name masked.

Result: 4/4 farmers see their own order and support, receive the right points, and see no other farmer's orders.
