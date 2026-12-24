# 每日简报适配 AstrBot 4.30 的建议

基线为插件 v0.5.3 和 [AstrBot v4.30.5](https://github.com/AstrBotDevs/AstrBot/releases/tag/v4.30.5)。插件 v0.6.0 已在 4.29.4 与 4.30.5 上运行 tests/native_probe.py，两个版本各通过 30 项隔离检查。真实 QQ 联调、真实模型调用和多用户权限检查仍待完成。

## 已实施的兼容调整

1. [平台消息表](https://github.com/AstrBotDevs/AstrBot/blob/v4.30.5/astrbot/core/db/po.py#L355) 与 Agent 对话分开存储。读取字典和列表两种消息链，按宿主支持情况过滤失效记录。统计与正文使用相同的群和有效性条件，保留同秒消息的数据库顺序。
2. [模型接口](https://docs.astrbot.app/dev/star/guides/ai/models.html) 使用 Context.llm_generate，向提供商传递重试参数，插件负责按顺序切换备用模型。配置优先读取 agent，缺失时读取 agent_runner。避免使用默认沿用会话工具、历史和自动发送行为的 [run_turn](https://docs.astrbot.app/dev/star/guides/ai/agent.html)。
3. [原生提醒](https://github.com/AstrBotDevs/AstrBot/blob/v4.30.5/astrbot/core/cron/manager.py#L190) 在修改、取消和关联删除时核对目标。新建与更新时传递 allow_admin_role=False，避免新版调度器根据收件人身份授予管理员权限。对已消失的任务保持送达未知。
4. 管理页继续使用 bridge.ready()，对接[宿主主题变量](https://docs.astrbot.app/dev/star/guides/plugin-views/bridge.html)，增加运行计划和读取状态。已用 Chromium 测试模拟页面，仍需在实际 Dashboard 中检查主题及权限。

## 后续验收

按[升级说明](https://github.com/AstrBotDevs/AstrBot/releases/tag/v4.30.0)备份后，在测试账号上验证模型限流与切换、OneBot 重连、图片投递和补发。确认降权后的提醒仍可使用消息工具。

**明确管理权限。** [Web API 文档](https://docs.astrbot.app/dev/star/guides/plugin-views/web-api.html) 要求插件校验业务归属。main.py 的 rpc 按传入 ID 处理任务和图片，未见按当前用户做归属判断。先确认部署中哪些账号能调用接口。若简报只供管理员使用，在入口统一授权并默认拒绝未知身份。若允许多用户，为任务、预览、补发和删除统一检查归属，旧数据先由管理员认领。用两个账号验证跨账号读取、修改和重复提交。
## 第二阶段 · 完善管理页和发布信息

按照[元数据指南](https://docs.astrbot.app/dev/star/plugin-new.html)和[独立页面文档](https://docs.astrbot.app/dev/star/guides/plugin-views/plugin-page.html)，现有 views/digest 仍可自动发现。可在 metadata.yaml 补充以下字段，待实测后再声明 astrbot_version 的支持范围。

```yaml
category: productivity
views:
  - name: digest
    target: plugin_page
    title: 多群每日简报
    description: 管理群组、投递时间、收件人和日程提醒
```

可进一步展示实际使用的字体和投递回执。后续若增加 ChatUI 工作台，先只展示脱敏状态，复用同一套权限检查。

## 上线条件

4.30 要求 Python 3.12 或更高版本。升级前备份宿主数据、配置、插件 SQLite 和字体，在隔离副本演练迁移与恢复。回退时连同匹配的数据快照一起恢复。普通回归、宿主隔离检查和真实投递分别记录结果。[插件市场](https://docs.astrbot.app/dev/star/plugin-publish.html)限制 ZIP 不超过 16 MB，使用 Git 跟踪文件打包，排除本地字体和预览缓存。
