# 文档与源码入口

初版设计保留在物联网 outputs/确权小程序整合 目录。后续已确认规则、当前实现和验收以本页的58项对照及会话最新确认为准；初稿不覆盖后续公司照片共享、换组、日期冲突或腾讯天气范围。

## 初版设计依据（历史）

- [详细设计总览](../../outputs/确权小程序整合/详细设计总览.md)
- [需求确认记录](../../outputs/确权小程序整合/需求确认记录.md)
- [数据库表结构](../../outputs/确权小程序整合/数据库表结构详细设计.md)
- [接口与数据流](../../outputs/确权小程序整合/接口与数据流详细设计.md)
- [小程序与后台页面方案](../../outputs/确权小程序整合/小程序与后台页面详细设计.md)
- [原30页功能对照](../../outputs/确权小程序整合/页面功能对照.md)
- [静态页面预览](../../outputs/确权小程序整合/页面方案预览.html)
- [设计审查记录](../../outputs/确权小程序整合/设计审查记录.md)

## 保险公司查看（分包 insurer，第 2 期，2026-11-29）

保险公司的人用小程序只读查看被授权的塘和地块。设计与接口以平台仓库 `docs/plans/INSURER_ACCESS_DESIGN_20261128.md`、`docs/plans/INSURER_ACCESS_PHASE2_PLAN_20261129.md` 的“接口”一节为准。

- **入口**：分包 `miniprogram/insurer/`，五个页面：`home/index`（保险首页）、`unit/index`（塘 / 地块详情九块）、`alerts/index`（预警；不带参数是跨公司列表，带 `unit_id` 是某口塘的预警）、`alerts/detail/index`、`me/index`（我的、退出）。底部切换是分包内组件 `insurer/components/tabs`（首页 / 预警 / 我的），用 `wx.redirectTo`，不用全局 tabBar。
- **分流规则**：微信登录后登录页（`pages/login/index`）读 `GET /me`，`insurer` 有值就存进会话（`session.setInsurer`）并 `reLaunch` 到保险首页，不读公司列表；`insurer` 为空就清掉本机标记、照原流程进“我的公司”。之后凡是回“登录根”（`f.loginRoot`），会话标着保险人员的一律回保险首页。保险页面读 `/me`、`/home`、`/alerts` 得到 404（这三个对保险人员恒为 200）说明已不是保险人员：清标记、回登录页重新分流，只跳一次。平台管理员（电脑账号登录）不分流。
- **接口**：一律走身份级会话（`{company:false}`），路径前补 `/insurer`（见 `insurer/shared.js` 的 `api`）；其余接口 404 只表示这一块看不到，页面显示“未开放”或空状态，不退出。文件用 `POST /insurer/units/{塘}/media/{文件}/access` 换 120 秒凭据再下载（`insurer/files.js`），只能查看，不能保存到手机。
- **不复用主包页面**：保险界面不进入任何主包页面（公司首页、塘页、预警处理、照片、报告等），也不借主包的写入能力；主包只复用 `services/farm`（会话与接口）、纯显示函数（`services/alerts`、`services/weather`、`services/water-analysis`、`services/labels`）和 `styles/tokens`，唯一跳出分包的地方是回登录页 `pages/login/index`。保险界面上没有任何填写、认领、处理、编辑、保存的入口。预警状态的文字和颜色只有一份：`insurer/alert-state.js`（`shared.js` 也导出它）。
- **测试**：`node --test tests/insurer-*.test.cjs`（页面逻辑用假的 `f`、`wx` 加载）；登录分流见 `tests/insurer-routing.test.cjs`，养殖公司的人登录不受影响见 `tests/login-wechat.test.cjs`。
- **上线**：后端（迁移 074 + 接口）先上，小程序后上传；旧版小程序遇到保险人员会停在“我的公司”页，不报错。上传、体验版、提审、发布都要用户单独授权，上传前在微信开发者工具或真机走查一遍。

## AI 拍照识别（分包 recognition，2026-12-05）

用户在病虫害知识库里拍 1–3 张照片，后端排队调用视觉模型，从知识库里挑出可能的条目；结果只作参考，可以人工判对错。设计与接口以平台仓库 `docs/plans/KB_AI_RECOGNITION_DESIGN_20261205.md`、`docs/plans/KB_AI_RECOGNITION_API_CONTRACT_20261205.md` 为准。

- **入口**：知识页（`pages/knowledge/index`）「病害与用药」页签里的一行入口按钮，位于品种栏下面、搜索框上面。本地权限码有 `kb_recognition.create` 或 `kb_recognition.review` 才请求 `GET /kb-recognition/config`；显示什么只看配置里的 `caps`：`拍照识别` 看 `caps.create`（总开关关着时显示“拍照识别（暂未开放）”），`识别记录` 看 `caps.create || caps.review`。配置读取失败（含旧后端 404）时不显示入口，知识页其他内容不受影响。平台账号服务端给 `caps.create=false`，只能看记录和判断。
- **三页路由**（分包 `miniprogram/recognition/`）：`recognition/create/index`（发起：选品种、可选关联塘、备注、拍照或相册选 1–3 张，一律原图）、`recognition/result/index`（结果：照片、候选条目、说对 / 说错、重新识别；重新识别原地切到新记录）、`recognition/records/index`（记录：“我的”，有判断能力的再加“全部”“待判断”；只显示文字摘要，不下载缩略图）。
- **不走离线队列**：上传照片和发起识别都要在线完成；没网就提示，照片留在页面上，恢复后再点重试。照片按 `KB_RECOGNITION` 用途上传。
- **轮询节奏**：结果页在排队中 / 识别中时，前 60 秒每 1 秒、之后每 3 秒查一次，满 180 秒停止并提示“仍在识别，可稍后在识别记录里查看”；页面隐藏时停止。逻辑在 `services/recognition.js` 的 `pollDelay`。
- **显示约定**：不显示置信度百分比、不出现用药字样；时间按 UTC+8 固定换算 `MM-DD HH:mm`。
- **测试**：`node --test tests/kb-recognition-*.test.cjs tests/verify-subpackages.test.cjs`（页面逻辑用假的 `f`、`wx` 加载，不调用真实模型）；全量 `TZ=Asia/Shanghai node scripts/ci-test.js`，静态检查 `node scripts/verify.js`（路由数见下面“AI 会员”一节）。
- **上线顺序**：后端（识别开关关着）→ 网页 → 小程序上传开发版 → 打开开关。旧版小程序没有入口，不受影响。上传、体验版、提审、发布都要用户单独授权。

## AI 会员（分包 membership，第二期，2026-12-09）

公司查看 AI 会员状态和本周用量，公司最高权限提交开通 / 续费 / 加塘 / 加量申请（线下付款，平台确认到账后生效）；AI 功能被拒绝时显示后台提示和办理入口。设计与接口以平台仓库 `docs/plans/AI_BILLING_PHASE2_DESIGN_20261209.md`、`docs/plans/AI_BILLING_PHASE2_PLAN_20261209.md` 为准；改动、依赖、回退和验证见 [发布说明](releases/ai-membership-phase2-20261209.md)。

- **入口**：“我的”页“AI 功能 → AI 会员”，有公司的用户都显示，平台管理员身份下不显示。
- **三页路由**（分包 `miniprogram/membership/`）：`membership/index/index`（总览，所有成员）、`membership/open/index`（办理）、`membership/orders/index`（我的申请）；后两页只给后台回 `can_manage` 的人，普通成员不发办理类请求。
- **显示约定**：只显示百分比和“周一 0 点重置”，不显示点数；金额后台给分，显示“1,234.50 元”；被拒绝（HTTP 402）的文字用后台的中文 `message`。`/ai-membership` 的 403 不算公司授权失效（`services/api.js`）。
- **测试**：`node --test tests/membership.test.cjs tests/membership-denial.test.cjs`；全量 `TZ=Asia/Shanghai node scripts/ci-test.js`，静态检查 `node scripts/verify.js`（路由 87 = 主包 52 + 分包 35）。
- **上线顺序**：后端（平台分支 `claude/billing-phase2`）先上，小程序后上传。上传、体验版、提审、发布都要用户单独授权。

## 长列表（2026-12-23）

所有会越积越长的列表用同一套做法：先出 20 条（照片 30 张），往下滑接着加载；上面一行搜索、筛选、排序，条件从底部弹出来选；从详情返回停在原处。规则和接口参数以平台仓库 `docs/plans/LONG_LISTS_20261223.md` 为准。

- **部件**：`services/list-view.js`（`createList`，页面里用 `listEvents` 接事件）、`components/list-bar`（搜索、筛选、排序）、`components/list-foot`（还有多少、没读出来、回到顶部）。新做列表照用，不要另写。
- **一次读全的**给 `createList` 整份数据，在本机搜、筛、排；**会一直涨的**写 `load`，每次向后端要一批（`offset` + `limit`）。
- **名字排序**用 `services/list-view.js` 的 `compare`（9号塘在 10号塘 前面），不要用 `localeCompare`。
- **测试**：`node --test tests/list-view.test.js`；全量 `TZ=Asia/Shanghai node scripts/ci-test.js`。
- **上线顺序**：平台先上，小程序后上传。新小程序连旧后端会读不出作业、待复核、单据等列表。

## 代码边界

前端在本项目 miniprogram 目录实现，使用统一HTTP农户接口。新的数据库、接口和管理页面属于现有物联网后端及 admin-web；实施前核实最新开发基线，不直接在历史发布目录或旧 main 上开发。

旧项目位于 /Users/jamesheden/Desktop/养鸡ai/农户拍照，包含原 cloudfunctions、cloudrun、模板与历史设计，可只读对照。不要在改造新项目时顺手修改或删除原项目。

本次没有迁移旧微信数据。联调仅连接本任务的本机隔离API与测试数据库，没有改变生产物联网服务，也未向现场设备下发配置或执行命令。

- [实施与本地验证](实施与验证.md)：原30页去向、当前检查证据和provider/真机边界。
- [逐页验收报告（2026-10-16，ca64ef6）](逐页验收报告-20261016.md)：前轮35路由打开观察、实际本机操作与自动化证据，保留当轮日相册待定等历史边界；后续UI／日期进度见下一份报告，不替代设计或实施记录。

- [农业科技界面与照片日相册（2026-10-16）](农业科技界面与照片日相册-20261016.md)：35页视觉改造、照片拍摄日与冻结时区、当轮验证和未验边界；补充上一轮逐页报告，不替代业务规则与发布门禁。
- [关键数据首页本地实现与验证（2026-10-16）](关键数据首页本地实现与验证-20261016.md)：前轮四项首页规则、当时后端／后台／小程序契约与023＋024迁移、精确提交回归和原生范围；区分原型、旧35页记录及UI与独立PG测试事实，不代表上线。
- [已确认需求实现与验收对照（2026-10-16）](已确认需求实现与验收对照-20261016.md)：58项用途及剩余验收；后端3fae71纯/87PG、后台ec25分页及真实微信入司/单A读取分层保留。当前mini20db修复单塘撤权404残留，JS/测试阶段28入口119、WXML追加后46相关/check与独审通过，微信工具新页/返回按钮尚未确认。最终只读恢复A/memberv5/OBSdeny及原UI基线保持已核；照片、单功能UI负例仍待验，旧113/62cb等不套新源。
- [基地天气接入方案（2026-10-16）](基地天气接入方案-20261016.md)：已确认沿旧腾讯当前四项、只首页、不存照片；后端凭据／明确坐标系证明／缓存及错误边界，公开北京示例成功与真实基地未联调分别记录；此前3家比较只保留历史研究。

- [本地补充验收（2026-10-17）](本地补充验收-20261017.md)：保留各历史版本，追加真实微信入司/单塘、v4范围撤空实证、旧页404残留→20db本地修复/测试与原生待验，以及v5恢复A后的最终只读rollback。精确区分119 JS阶段、追加WXML后的46/check、工具AX/像素不同步与未完照片/功能UI负例；当轮设备移动仅设计；其后本地实现见设备换塘专项，仍不代表上线或设备已应用。

- 10月18日真实会话续验见[补充验收末节](本地补充验收-20261017.md)：公司相册只读、原图下载预览修复、新单元撤权空态及返回、A恢复和观察功能菜单允许/禁止已实际验收；最终memberv9/A唯一/DENY与固定原UI事实经新只读rollback核验。旧20db/v5收据保留历史。塘图识别为独立后端专项，不由这些小程序证据覆盖。
- [基地塘图本地实现与验证（2026-10-18）](基地塘图本地实现与验证-20261018.md)：新增第36路由、公司成员静态图号面积阅读、按塘权限下钻、当前编号/面积与原识别依据、纯测试及原生/真实模型边界；不覆盖旧35路由验收记录。（含双端人工确认及第37页塘档案、可恢复停用）

- [设备换塘本地实现与验证（2026-10-19）](设备换塘本地实现与验证-20261019.md)：第38页及双端合同、九项权限、登记指标／历史CI、配置／控制分离、待核读数与固定时区。当前62／326＋18／90测试、99c8a69指定原生只读、正常后台复核及真实跨模块HTTP分层记录；Page验收器原STOPPED、V8失败保留；V9实际199通过／84迁移，067单份安装、正常读回及原生首页已记录，原168公司／179安全表[最终只读](../../huahai-iot-platform-farm-20261015/.local/farm-dev/collection-final-readonly-v3.json)已完成，[隔离IAM指定关键角色HTTP](../../huahai-iot-platform-farm-20261015/.local/farm-dev/collection-iam-http-v7-receipt.json)已通过，仍不扩大为全权限／全38页原生或现场验收，不替代塘图历史或现场设备证明。
