# Double Portion 双份

Usurpers 团队的 COMP3019J 课程项目 · Topic 2 — Restaurant Booking and Ordering Website

Double Portion 是一个单店餐厅预约与点餐系统。顾客、前台、厨房和主管共享预约、堂食与订单记录，从订桌到关桌可以在正式站走完一轮。

## 使用正式站

[打开 Double Portion](https://doubleportion-usurpers.vercel.app/) · [检查服务状态](https://doubleportion-usurpers.vercel.app/health)

顾客可浏览菜单，从 **My account** 注册或登录。员工使用小组提供的账号登录，进入对应工作台。同时演示多个角色时，请用独立的浏览器配置文件，避免标签页共用登录会话。

| 角色 | 主要操作 |
| --- | --- |
| 顾客 | 在 **Book a table** 选日期、人数、到店时间和桌位，可改约或取消。确认预约后可预点单，在 **Your visit** 查看入座进度、订单和本次桌账。 |
| 前台 | 在 **Reservations** 代订、登记到店、确认备桌和安排入座。现场客人由前台取号、叫号及安排入座。在 **Table service** 代客加单、确认上菜、记录付款和关桌。 |
| 厨房 | 在 **Queue** 处理待制作、制作中和整单待上菜；制作中逐菜标记备妥。在 **Availability** 更新售罄和供应状态。 |
| 主管 | 在 **Orders** 查当天和历史订单，在 **Tables** 查桌况、时间轴和日历。在 **Dishes** 新增菜品或改价，也可管理库存和账号。 |

## 堂食演示流程

1. 顾客线上订桌并预点单。
2. 前台在预约签到窗口内登记到店，确认备桌后安排入座。
3. 顾客实际入座且已到制作时间，预点单才进入厨房。厨房按单开始制作、逐菜备妥；整单备齐后前台确认上菜。
4. 所有菜品上齐或取消、换菜协商已处理，顾客或前台核对整桌账单后记录模拟付款。前台关桌后进入清台，再手动确认清台完成才释放桌位。

线上预约使用北京时间，以 15 分钟为到店时间间隔，至少提前 30 分钟。预约宽限为 10 分钟，现场叫号保留 1 分钟。

## 正式部署与维护

- **Vercel** 托管 Flask 和 Jinja 应用。GitHub `main` 是正式发布分支，PR 合并后由 Vercel 构建和部署。
- **Neon PostgreSQL** 保存预约、等位、堂食、订单、菜单和库存。正式环境在 Vercel 配置 `DATABASE_URL`、`USURPERS_SECRET_KEY` 和 `USURPERS_HTTPS=1`。
- 数据库结构变更通过 [增量迁移](restaurant/db/migrations/) 单独应用。收班检查使用迁移 009。双渠道结账和电子小票依赖迁移 010，必须先迁移再部署。部署前运行 `python -m restaurant.db.upgrade --dry-run` 确认计划，再运行 `python -m restaurant.db.upgrade`。
- 前台在 **Reservations**、主管在 **Overview** 查看 **Closing check**。晚餐结束前半小时开始提醒。打烊后，前台可确认已清空的清单，主管可为遗留事项填写交接原因，下一班从同一面板复核。
- PR 的 [自动测试](.github/workflows/ci.yml) 使用隔离 PostgreSQL 运行 Python 回归，并执行 JavaScript 测试。
- 查询接口只读。工作台通过独立的、需要登录和 CSRF 验证的任务请求推进叫号、逾时和预点单。需要无人访问时持续推进，可以让单独的服务进程运行 `python -m restaurant.scheduler`，或由外部调度器运行 `python -m restaurant.scheduler --once`。

并发处理和验收证据见 [组员交接记录](docs/concurrency-async-handoff.md) 和 [会话与任务边界修复 PR](https://github.com/HTZGKM/Usurpers/pull/35)。

本轮营业规则、恢复邮箱配置和独立 worker 的部署边界见 [已确认规则](docs/confirmed-business-rules.md)。邮箱需要真实 SMTP，后台任务需要独立托管；没有外部服务时不宣称已上线启用。

## 项目结构

| 位置 | 职责 |
| --- | --- |
| `app.py` | Vercel 启动入口，导出 Flask 应用。 |
| `restaurant/application.py` | 创建 Flask 应用，注册各角色接口和全局错误处理。 |
| `restaurant/api/` | 接收请求、校验表单和权限。 |
| `restaurant/services/` | 处理预约、订单、厨房、会话等规则与事务。 |
| `restaurant/db/` | 数据库连接、SQL 表结构和迁移。 |
| `restaurant/templates/`、`restaurant/static/` | Jinja 页面、浏览器脚本、样式和素材。 |
| `restaurant/scheduler.py`、`tests/` | 后台任务入口和回归测试。 |

## 本地启动

### 顾客用餐助手

顾客页顶部导航右侧的 Dining assistant 可以查可订桌、按人数和人民币预算配菜、查询餐厅资料。可用“明天两位，18:30 到店”演示选桌，再在订座页确认。预约成功后输入“两人一共 100 元，想吃披萨”，检查推荐明细并确认加购，最后在 Your visit 提交预点单。已入座顾客使用同一购物袋加菜。顾客和前台通过现有预约、就餐与订单记录查看结果。

餐厅中英文问答维护在 `restaurant/static/js/dining-knowledge.js`。本地模式可直接演示。可选模型解释由 Flask 通过 OpenAI Responses API 提供，在启动环境或托管项目中设置服务端变量 `USURPERS_AI_API_KEY` 和 `USURPERS_AI_MODEL`（默认 `gpt-4o-mini`）。已登录顾客的复杂表述可使用模型识别，查余位、计算价格及业务提交继续使用原有应用逻辑。

超算互联网使用服务端变量 `USURPERS_SCNET_GLM_KEY` 和 `USURPERS_SCNET_DEEPSEEK_KEY`，分别绑定 `GLM-5.3-Flash` 和 `DeepSeek-V4.1-Flash-1017-Event`。配置任一项即可启用 SCNet。两项都可用时优先请求 GLM，主模型等待预算为 12 秒。连接中断、响应超时、HTTP 408、5xx 或明确的额度耗尽会触发一次 DeepSeek 备用请求，备用模型另有 22 秒预算。只有一个模型可用时，其等待预算为 22 秒。普通限流和凭证错误会返回本地解析。已耗尽额度的模型在当前进程暂停五分钟。供应商可能分别计量已接收的主、备请求，实际额度以活动套餐为准。

可通过已登录顾客的 `/assistant/interpret` 响应核对模型调用。`provider_status` 为 `ok` 且 `plan` 有值表示已获得模型方案。`provider_attempts` 会给出实际尝试的模型、阶段、状态和耗时。浏览器等待最多 40 秒，超时后本地问答继续可用。

在仓库根目录安装依赖并启动：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe app.py
```

打开 http://127.0.0.1:5000/ 。未配置 `DATABASE_URL` 时创建并使用本地 `restaurant/data/shuangfen.db`；这保留了 SQLite 兼容流程，不能代替正式 PostgreSQL 预约验收。开发写入和异常测试使用隔离库。

## 回归与维护资料

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -p 'test_*.py'
node --test tests/*.test.cjs
```

运行 SQLite 回归前，确保当前进程未设置正式 `DATABASE_URL`。PostgreSQL 集成测试只接受回环地址上名为 `usurpers_test` 的隔离库，通过 `USURPERS_TEST_POSTGRES_URL` 配置；未设置时会跳过这部分测试。CI 使用独立 PostgreSQL 服务执行回归。

- [应用目录](restaurant/README.md)：代码分层与页面维护入口。
- [异常场景案例库](docs/backend_edge_case_catalog.txt)：候选场景，不是通过清单或当前缺陷列表。
- [并发修复历史验收](docs/concurrency-async-handoff.md)：保留当时证据，当前差异见文首说明。
- [顾客端设计规范与历史记录](docs/customer-design-workflow.md)：视觉依据与设计验证。

`public/static/` 由 `scripts/vercel_assets.py` 从 `restaurant/static/` 生成，不是维护源文件。虚拟环境、IDE 设置、缓存和本地数据库不提交；迁移、测试、字体许可与素材来源说明随代码保留。
