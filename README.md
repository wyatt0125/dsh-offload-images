# dsh-offload-images

给 DeepSeek Harness 增加 `/offload-images`：**手动**卸载当前 Agent 会话中较早的图片引用。

自动机制只在路由用 `IMAGE_OFFLOAD_REQUIRED` 拒绝请求之后才动手（每个被卸载的请求都要先失败一次）。本插件不改这条链路，只提供同一个决定的**手动入口**：读同一份表面、选同一批 occurrence、写同一个 `image/offload` 事件。

## 用法

```
/offload-images                          查看图片上下文状态
/offload-images 10                       预览最早 10 张，并给出确认命令
/offload-images 10 --confirm             执行
/offload-images --all                    预览全部可卸载图片
/offload-images --all --confirm          执行
/offload-images --dry-run                只预览全部，不做任何修改
/offload-images --dry-run 10             只预览 10 张
```

`--confirm` / `-y` 是确认标记：没有它，卸载类命令只返回预览，**不写任何事件**。确认命令每次执行前都重新取当前快照，所以预览与执行之间会话变了也不会写出一份过期计划。

## 它实际做了什么

1. 读当前表面 `session.surface.nodes`（模型请求顺序）。
2. 只取 `user/message` 与 `tool/result` 两类节点，用 `session.deriveEventMessage(event)` 拿到**已投影**的消息——已经卸载的图片带 `offloaded: true`，因此天然跳过。
3. 按深度优先的 `imageIndex` 计数（同一附件在不同消息重复出现 = 多个 occurrence，分别计数）。
4. 跳过无法确认附件身份（缺少 `attachment.attachmentId`）的图片，但仍占用它的 `imageIndex`。
5. 按最早优先取前 N 个，拼成一次 `image/offload` 的 payload：`{ targets: [{ seq, imageIndexes }] }`。
6. `session.append('image/offload', { targets })`——一次性提交；Session 在提交**前**用 image-offload 插件注册的投影校验 payload，所以失败时日志一个字都没变。
7. `ctx.sessions.flush(session)` 确认落盘。

原始附件、附件 ID、历史消息都不动。卸载后模型看到的是 `offloadedImageText()` 生成的占位文本，里面保留附件标识和只读路径，需要时按该路径重新读原图。

## 源码依据（本机运行的 DSH 0.2.2-rc.5）

| 事实 | 依据 |
| --- | --- |
| 自动入口监听 `agent/request-error` 与 `compaction/summary-error` | `@deepseek-ai/dsh-compaction-image-offload/src/index.ts:27-40` |
| 选择算法：只走 `user/message`、`tool/result`，跳过 `offloaded`，`imageIndex` 对每个 image 块自增 | 同包 `src/image-offload.ts:16-45` |
| 事件形状 `{ targets: [{ seq, imageIndexes }] }`，`seq` 必须在当前表面，`imageIndexes` 严格递增 | 同包 `src/projection.ts:9-26, 40-73` |
| 投影把命中的块改成 `offloaded: true`，已是 `offloaded` 会抛错 | 同包 `src/project-message.ts:13-35` |
| `image/offload` 属于已知事件、且属于消息投影事件 | `@deepseek-ai/dsh-session/src/known-event-types.ts`（`KNOWN_SESSION_EVENT_TYPES`、`MESSAGE_PROJECTION_EVENT_TYPES`） |
| 没有注册投影就 append 会直接抛错（提交前拒绝） | `@deepseek-ai/dsh-session/src/surface.ts:535-537` |
| `deriveEventMessage` 返回带投影的消息 | 同包 `src/index.ts:1108-1110`、`src/surface.ts:713-717` |
| 命令注册接口 | `@deepseek-ai/dsh-commands/src/types.ts:61-78`、`src/index.ts:285-292` |
| 空闲期独占维护任务的写法 | `@deepseek-ai/dsh-compaction-basic/src/index.ts:407-459`（`agent.runMaintenance` + `ctx.sessions.flush`） |
| 占位文本含附件标识与只读路径 | `@deepseek-ai/dsh-llm/src/content.ts:103-118` |
| 预算判定只看未卸载的 occurrence | 同包 `src/content.ts:309-333` |

**没有复用 `offloadOldestImages()` 的原因**：该函数在 `src/image-offload.ts` 导出，但包的 `exports` 只有 `.`、`./projection`、`./package.json`、`./locale/*.json`，`lib/types/image-offload.js` 不在其中，外部插件无法合法 import；包根也只导出 `apply`/`name`/`inject`。所以选择逻辑按上游同一套规则在本插件内实现（`lib/survey.js` + `lib/plan.js`），**写入仍然只走官方 `image/offload` 事件与其投影**。两者一致性由 `test/` 里的互操作与投影测试对齐真实模块验证。

## 明确不做的事

- 不新增事件类型（`append` 无法设置 `ignorable`，新类型会让会话无法重开）。
- 不删除附件文件、不改附件 ID、不重写历史消息、不动 `surfaceOp`。
- 不处理 `assistant/message` 里的图片（与自动机制一致；当前生产适配器输出为纯文本）。
- 不做「恢复已卸载的图片」——`image/offload` 是单向决定，没有反向事件。
- 不改动自动卸载链路；两者同时存在时互不干扰，见测试用例 12。

## 已知限制

- 卸载是**永久**的：预算变大、换到更大的路由、压缩降低总量，都不会自动还原。
- 每次卸载会让请求前缀变化，provider 缓存从第一张变化的图片处失效。
- 状态预览在命令线程里同步读表面；若此刻有并发 append，读数可能是紧邻的一帧。执行路径全部在 `agent.runMaintenance()` 的空闲期里做，不受影响。

## 文件

```
index.js          插件入口：注册命令、组装结果
lib/args.js       命令行语法（闭合语法，未知参数即报错）
lib/survey.js     只读扫描：surface → image occurrence
lib/plan.js       纯选择：occurrence → image/offload targets
lib/offload.js    唯一写入点 + 空闲期占用
lib/messages.js   全部面向用户的文案
lib/format.js     字节/时间格式化
test/             针对真实投影与真实 llm 工具的测试
```
