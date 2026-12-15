# 0003 · 基于 SSE 的实时联机房间同步

我们决定为协作抽签室（`Draw Room`）与约时间助理（`Schedule Poll`）采用 **Server-Sent Events（`text/event-stream`）** 配合进程内主题发布订阅器（`internal/realtime`）实现实时联机同步与在线人数感知：访客或发起人保持一条只读长连接，服务端在每次状态变更后推送轻量事件通知与在线人数（`presence`），前端收到通知后立即拉取最新标准状态快照（约时间场景下保留尚未提交的本地涂抹草稿不覆盖），同时保留浏览器原生 `EventSource` 断线自动重连与 `25s` 心跳保活，并由处理器通过 `http.ResponseController.SetWriteDeadline(time.Time{})` 解除全局 HTTP 写超时。

## Considered Options

- **WebSocket 双向全双工协议**：需要额外引入第三方 WebSocket 库、处理反向代理 HTTP/2 Upgrade 降级以及自定义心跳重连逻辑；本系统所有写操作本身都是带防重/限流/幂等校验的 REST API，无需双向帧协议。
- **定时轮询（Polling）**：存在秒级延迟、在线人数不实时且在多人同时打开页面时会持续产生无意义的 SQLite 读请求。
- **外部 Redis Pub/Sub**：对单机模块化单体属于过度引入，增加容器内存与运维依赖。

## Consequences

- **零外部依赖实现真联机**：任一成员报名、开奖、拖拽提交时间或敲定结果，其他在线终端会在毫秒级自动同步更新并显示当前在线人数。
- **单实例内存边界**：进程内 Broker 绑定单机单进程模型（与 SQLite WAL 单写者约束一致）；未来若水平扩展多实例，只需将 `internal/realtime.Broker` 替换为 Redis 等外部事件总线即可，对外 SSE 协议不变。
