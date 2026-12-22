# M0 技术验证工程 · 使用说明

这个工程只做一件事：**用最短时间验证五个假设，避免在错误前提上写代码。**

它没有数据库、没有云开发、没有 UI 设计。五个按钮，五个结果，跑完就扔。

> **状态：M0 已完成（2026-11-16 真机全通过）**。逐项结论见 `docs/spike.md`。
> 下文保留为操作记录；其中「待观察」的字段说明已被实测结果取代，以 §四 的结论表为准。
> 接下来进入 M1（本地数据层 + 三个页面），见 `docs/miniprogram-plan.md` §4。

---

## 一、先解决账号（这步错了后面全白跑）

### 你截图里那个是「测试号」，不能用

判别方法：**看后台左侧有没有「版本管理」和「提交审核」入口。没有 = 测试号。**

测试号的硬限制（官方社区确认）：

- **没有「服务内容声明」入口 → 配不了隐私协议**
- 因此 `wx.chooseMessageFile` 会报 `api scope is not declared in the privacy agreement`
- S2 / S3 / S4 三项全依赖这个接口，等于全废
- 不能上传、不能发布、不能做体验版

> 测试号后台也有「服务器域名」配置页，看着很像那么回事，但那配置只对本地调试生效。

### 正确做法：注册个人小程序（免费，约 5 分钟）

1. 打开 <https://mp.weixin.qq.com> → **立即注册** → 选「小程序」
2. 主体类型选**个人**，填邮箱 + 身份证 + 人脸核身
3. 注册完进后台，在「开发管理 → 开发设置」里拿 **AppID**（`wx` 开头）
4. 把 AppID 写进 `project.config.json` 的 `appid` 字段

> ✅ 已替换为正式号 AppID `wxebcb963f266bfdee`，隐私指引已过审生效。测试号 `wx2b204ff465b4935c` 弃用。
>
> 个人主体**不需要**认证（那 300 元）、**不需要** ICP 备案、**不需要**选类目。这些只有正式发布才要；本工具走体验版，永久跳过。

### 隐私协议配置（只有正式号才有这个入口）

**路径：小程序后台 → 左下角头像 → 账号设置 → 基础设置 → 服务内容声明 → 用户隐私保护指引**

（旧版后台在左侧菜单「设置 → 服务内容声明」，找不到就点左下角头像）

需要勾选：

| 项目 | 为什么 |
|---|---|
| ☑ 选中的文件 | `wx.chooseMessageFile` 必需，M0 的 S2/S3/S4 全靠它 |
| ☑ 摄像头 | `wx.scanCode` 相关，S1 用 |
| ☑ 相册 | 备用，暂不必须 |

用途描述写实一点，例如：**"选择发票文件用于本地解析与记账归档，不上传任何服务器"**。

⚠️ **提交后要审核，一般 1–3 小时；审核通过后还要约 1 小时才生效。** 配完立刻跑仍报错的，先等，别以为没配上。

### 关于那个 AppSecret

你贴出来的 `161ff8754...` 建议直接重置（后台 AppSecret 卡片右侧有「生成」/「重置」）：

1. **本项目完全不需要它**——零后端、零云开发、零网络请求。AppSecret 是给服务端换 `access_token` 用的，这里没有任何服务端。
2. 它已经明文出现在聊天记录里，重置成本为零。
3. 永远不要写进代码或 `project.config.json`。

### 审核期间的预期现象

隐私协议提交后 1–3 小时过审，过审后约 1 小时才真正生效。这段时间：

- **开发者工具模拟器**：S5 正常；S1–S4 会失败，因为工具本身就模拟不了摄像头和会话文件
- **真机**：S1–S4 报 `api scope is not declared`，这是协议还没生效，不是代码问题

等后台状态变成「已通过」，再上真机跑 S1–S4。

---

## 二、导入并跑起来

1. 打开微信开发者工具 → **导入项目**
2. 目录选 `E:\Code\Workspace\invoice-helper`（**根目录，不是 miniprogram 子目录**，`project.config.json` 在根上）
3. AppID 用你自己的正式号
4. 点右上角 **预览** → 手机微信扫码 → 真机上打开

> ⚠️ **必须用真机跑。** 开发者工具模拟不了 `wx.scanCode`（摄像头）和 `wx.chooseMessageFile`（会话文件）。

---

## 三、五项验证，逐项操作

每项跑完点「复制结果」，微信会提示已复制。**五项都跑完后一起发我。**

### S1 · 扫码取原文

点「开始扫码」，扫这三种票各一张：

| 票种 | 从哪来 |
|---|---|
| 数电票 | 打印出来的数电票 PDF，或手机屏幕上的发票文件 |
| 老版电子普票 | 2022 年前的电子发票 PDF/打印件 |
| 铁路 / 航空票 | 12306 或航司开的电子发票 |

**重点看：**
- `kind`：`url` 还是 `legacy-csv`？
- 如果是 `url`，`urlParts.params` 里有没有能直接读出**发票号码**的字段？
- 如果是 `legacy-csv`，记下 `raw` 全文与 `crcDeclared`
- `scanType` / `charSet`

> **CRC 校准已放弃**：真实样本枚举 70 组 CRC-16 变体全部未命中，算法非标准。代码已移除校验计算，**不要**期待 `crcComputed` 字段，也**不要**把 CRC 不匹配当异常。

### S2 · 从会话选文件

1. 先在微信里把几个发票文件**发到「文件传输助手」**（`.xml`、`.ofd`、`.pdf` 各一个）
2. 回到小程序点「选择文件」，从会话里选这几个文件

**重点看：**
- `readable` 是否都是 `true`
- `name` 是不是**原始文件名**（不是 `tmp_xxx`）
- `ext` 是否正确

### S3 · 端侧解析 XML

点「选择 XML 并解析」，选一张**真实的数电票 XML**。

**重点看：**
- 结果顶部摘要：发票号码、开票日期、销方、价税合计、票种、明细行数、缺失字段
- `extracted.missing`：必填项有没有漏
- `extracted.labels`：固有票种标签
- `allTags`：完整标签路径（首次校准用，现已沉淀到 `docs/spike.md`）
- `encoding.declared`：`utf-8` 可直接读；GBK 需另做转码

> 解析器已按真实路径重写，摘要在前、完整 JSON 在后，不必再翻 63 条标签。

### S4 · OFD 容器结构

点「选择文件并探测」，选一张 `.ofd`（有 `.pdf` 也顺手试一下）。

**重点看：**
- `isZip`：`true` 说明「OFD 就是 ZIP」这个前提成立
- `hasContentXml`：`true` 说明能读到票面文本层
- `entryCount`：内部条目数
- `hasAnnotation` / `hasCustomTags`：**签章和票面标记的真实位置**。`hasDocSignature: false` 不代表票有问题（实测样本就没有 `Signs/`）

### S5 · 本地存储

点「跑存储测试」。

**重点看：**
- `write5MB.ok`：`true` 说明私有目录能存大文件
- `storageInfo.limitSizeKB`：本地 Storage 上限（预期 10240，即 10MB）
- `dirCreated`：数据目录建成功没

再点「清理 30 天前文件」，确认清理逻辑能跑（现在目录是空的，`removedCount` 应为 0，不报错即可）。

---

## 四、验证结论（2026-11-16 真机）

| # | 假设 | 实测结论 |
|---|---|---|
| S1 | 数电票二维码里能拿到可用字段 | ✅ **成立且超预期**：明文串，20 位号码/金额/日期全可读；但无销方与明细 |
| S2 | 能从微信会话选到发票文件 | ✅ **成立**：`.xml`/`.ofd`/`.pdf` 均可，保留原名（必须以「文件」消息发送） |
| S3 | 小程序端能稳定解析 XML | ✅ **成立**：UTF-8 直读，63 条标签路径全 dump，无需第三方解析器 |
| S4 | OFD 是标准 ZIP 且带文本层 | ✅ **成立**：15 条目、`Content.xml` 存在；签章在 `Annots/` 而非 `Signs/` |
| S5 | 私有目录够用，30 天清理可行 | ✅ **成立**：5MB 写入 22ms，Storage 上限 10486KB，TTL 清理正常 |

### 实测推翻的两个前置判断

1. ~~数电票二维码是加密链接~~ → 是明文串，扫码可做主入口。
2. ~~OFD 没 `Signs/` 就是没签章~~ → 电子印章是页级注释，在 `Doc_0/Annots/Page_0/Annotation.xml`。

### 一项放弃

CRC16 校验：70 组标准变体全部不匹配，**只记录原值，不做完整性判断**。PDF 确认不是 ZIP，**只存不解析**。

---

## 五、工程结构

```
invoice-helper/
├── project.config.json          # 开发者工具配置（miniprogramRoot 指向 miniprogram/）
├── miniprogram/
│   ├── app.js / app.json / app.wxss / sitemap.json
│   ├── pages/                  # collect / photo / list / detail / export / transfer / settings / index
│   ├── components/             # conn-bar（连接状态条）、dup-panel（重复票确认面板）
│   └── utils/
│       ├── einvoice.js          # XML 树 + 完整路径取值、标签 dump、二维码解析（无 CRC 计算）
│       ├── zip.js               # ZIP/OFD 容器结构探测（零依赖，不解压）
│       ├── fsx.js               # 私有目录读写（只剩 M0 验证页在用）
│       ├── draft.js             # 纯函数：二维码/XML → 草稿、金额分↔元、判重键、号码校验
│       ├── ledger.js            # 电脑台账的内存镜像：查询串、sync、卡片映射、判重索引
│       ├── collect.js           # 扫码（唯一入口：连续扫到取消，全程不弹窗）与文件导入草稿（不落盘）
│       ├── exportflow.js        # 把已落盘文件逐个转发到微信聊天
│       ├── lanservice.js        # 桌面端连接、心跳、查重、发票发送、台账只读拉取、导出地址、拍照识别上传/轮询
│       ├── photo.js             # 拍照上传队列：拍一张压一张传一张、并发 2、单批 50 张、500ms 防抖
│       ├── photoitem.js         # 单张照片状态与字段合并，重复判定（同批/台账镜像）
│       ├── photopoll.js         # 轮询 /api/ocr/jobs 与 15 秒超时判失败
│       ├── photoview.js         # 核对卡、统计播报、发送草稿
│       ├── dup.js               # 查重结果转共用重复票面板列表项
│       ├── filesend.js          # 原件上传：发送历史（30 天）、电脑已收列表、批量删
│       ├── filetake.js          # 从电脑取：待取列表、下载、转发/预览、批量接收
│       ├── transferops.js       # 传输页三个列表的删除与清理文案/调用
│       ├── selection.js         # 列表勾选纯逻辑（切分段清空、剔除失效项）
│       ├── format.js            # 文件大小与时间文本格式化
│       ├── invoicesend.js       # 草稿转电脑台账字段、重复确认
│       └── discover.js          # mDNS 自动发现电脑地址（安卓）
├── desktop/
│   ├── internal/                # 电脑端 Go 模块目录：api / buyer / config / discovery / files / ledger / ocr / registry
│   ├── ocr/                     # 打包源：RapidOCR-json 官方包解压到此，安装包会带上（不提交 Git）
│   ├── web/                     # 本地网页静态文件
│   ├── data/                    # 运行时数据，不提交 Git
│   └── README.md                # 电脑端目录约定
├── shared/
│   └── protocol.md              # 小程序与桌面端通信协议 v0.8
├── test/
│   ├── miniprogram/
│   │   ├── einvoice.test.js     # 真实 XML 树 1:1 回归，60 项断言
│   │   ├── zip.test.js          # 手工构造 zip + S4 真机结构回归，14 项
│   │   ├── fsx.test.js          # 私有目录与 TTL 清理回归，11 项
│   │   ├── draft.test.js        # 金额换算、判重键、号码校验、二维码/XML 映射，36 项
│   │   ├── ledger.test.js       # 查询串、远程快照、判重索引、重复组，27 项
│   │   ├── list.test.js         # 台账页：未连接空态、筛选排序请求、错误兜底，53 项
│   │   ├── list-layout.test.js  # 台账页结构：概览/筛选/列表三层，23 项
│   │   ├── collect.test.js      # 扫码流与文件导入回归，55 项（模拟 wx API）
│   │   ├── lanservice.test.js   # 地址、心跳节奏、查重、发送、台账拉取与导出地址，52 项
│   │   ├── filesend.test.js     # 发送历史 30 天裁剪、电脑已收列表与删除，31 项
│   │   ├── filetake.test.js     # 取文件：格式判断、下载地址、批量接收容错，29 项
│   │   ├── transfer.test.js     # 传输中心页：两个方向、勾选、批量删、清理、接收，41 项
│   │   ├── selection.test.js    # 勾选逻辑：toggle / prune / mark / allSelected，13 项
│   │   ├── invoicesend.test.js  # 草稿转换、查重发送与 200 张上限，18 项
│   │   └── discover.test.js     # mDNS 自动发现与 iOS 兜底，21 项
│   ├── desktop/                 # 电脑端联调测试预留；Go 单元测试在 desktop/internal 各包内
│   └── integration/             # 小程序与电脑端联调测试，后续添加
├── scripts/                     # 图标生成与开发脚本
├── assets/                      # 项目静态资源
└── docs/
    ├── requirements.md          # 需求说明（含实测 XML 字段映射表）
    ├── miniprogram-plan.md      # 执行计划（M0 已完成）
    └── spike.md                 # M0 逐项验证结果
```

跑全部回归测试：

```bash
node test/miniprogram/einvoice.test.js
node test/miniprogram/zip.test.js
node test/miniprogram/fsx.test.js
node test/miniprogram/draft.test.js
node test/miniprogram/ledger.test.js
node test/miniprogram/list.test.js
node test/miniprogram/list-layout.test.js
node test/miniprogram/collect.test.js
node test/miniprogram/collect-page.test.js
node test/miniprogram/collect-send.test.js
node test/miniprogram/collect-status.test.js
node test/miniprogram/photo-queue.test.js
node test/miniprogram/ocr-api.test.js
node test/miniprogram/photoview.test.js
node test/miniprogram/dup-panel.test.js
node test/miniprogram/photo-page.test.js
node test/miniprogram/conn-bar.test.js
node test/miniprogram/lanservice.test.js
node test/miniprogram/filesend.test.js
node test/miniprogram/filetake.test.js
node test/miniprogram/transfer.test.js
node test/miniprogram/invoicesend.test.js
node test/miniprogram/discover.test.js
node test/miniprogram/selection.test.js
node test/miniprogram/auth.test.js
node test/miniprogram/connect-hint.test.js
node test/miniprogram/settings.test.js

# 电脑端网页：金额计算与选中汇总、上传进度下标、文件预览弹层、事件类型中文标签、统计卡片筛选、台账行渲染、脚本加载顺序、北京时间格式化、导入结果文案、粘贴导入、连接引导折叠
node test/desktop/ledger-render.test.js
node test/desktop/upload-progress.test.js
node test/desktop/preview.test.js
node test/desktop/events.test.js
node test/desktop/stat-filter.test.js
node test/desktop/invoice-row.test.js
node test/desktop/script-order.test.js
node test/desktop/filter-panel.test.js
node test/desktop/logout.test.js
node test/desktop/reimburser-fill.test.js
node test/desktop/time-format.test.js
node test/desktop/suggest.test.js
node test/desktop/connect-guide.test.js
node test/desktop/paste-import.test.js
node test/desktop/import-result.test.js
node test/desktop/import-preview.test.js
node test/desktop/error-message.test.js
node test/desktop/pagination.test.js
node test/desktop/manual-number-warning.test.js
node test/desktop/modal-dismiss.test.js
node test/desktop/manual-required.test.js
node test/desktop/alert-dialog.test.js
node test/desktop/buyer-setting.test.js
node test/desktop/buyer-edit.test.js
node test/desktop/drag-select.test.js

cd desktop
go test ./...
```

小程序二十七套共 1001 项检查；`photo-queue.test.js` 覆盖拍照上传队列（拍一张压一张传一张、并发上限 2、单批 50 张、500ms 防抖、15 秒超时判失败、重拍/重试/移除时旧回调作废、同批与台账镜像判重），`ocr-api.test.js` 覆盖 OCR 上传/轮询接口（字段名、PIN、错误文案与非 JSON 兜底、未配置地址拒绝），`photoview.test.js` 覆盖核对卡与发送草稿（字段来源标、统计播报、金额转分），`dup-panel.test.js` 覆盖共用重复票面板（默认不勾、全选、零勾点发送给提示、事件回传），`photo-page.test.js` 覆盖拍照页（页内相机与权限引导、连拍与重拍替换、核对页只读、移除须确认、退出保护、发送与重复票回传）；`auth.test.js` 覆盖 PIN 存储、登录码解析、登录确认接口、改 PIN，`connect-hint.test.js` 覆盖连接失败的文案归类（原因判对、内部串 401/request:fail 不漏给用户、判断顺序不把「尚未设置 PIN」误判成「PIN 不对」）与状态徽标（没配地址说未连接、同步失败说连不上、同步成功才说已连接，并带出台账张数），`conn-bar.test.js` 覆盖连接状态条（组件四件套齐全、`app.json` 全局注册、收票/台账/传输/导出四页挂载而详情与设置页不挂、旧徽标不许回来、导出页不再拿「存过地址」当已连接、设置页自己有状态卡且旧的「状态：已配置」不许回来），`collect-status.test.js` 覆盖收票页状态机（存过地址不等于连得上：请求失败显示连不上并给警示色与连接入口，连上后中途断线要立刻改口、张数清零），`discover.test.js` 覆盖多网卡/无效 IP 过滤、「找到但连不上」提示与扫码取消的 cancelled 标记，`settings.test.js` 覆盖失败一律弹模态框说原因和下一步（自动搜索、扫错码、PIN 错、探活失败）、用户主动取消（扫码返回/停搜/取消设 PIN）静默不报错、「扫码连接电脑」同时处理登录码/连接码/无 PIN 现场设置，以及状态卡主按钮随状态换词（没连上去扫码、已连接/连不上重新检测）、断开要二次确认且只清本机地址，`collect-page.test.js` 覆盖收票页四卡结构、bindtap 与方法对应、冗余入口不回归，`collect-send.test.js` 覆盖发送弹窗「查看这批票」的确认跳转/稍后不跳，`list-layout.test.js` 覆盖台账页三层结构（概览不再四等分、最近录入降级为 pill、列表项不放 12 位代码、空态一键去收票），`ledger.test.js` 与 `list.test.js` 覆盖最近录入日期回看（`latest_created_at` 只取日期）、列表时间精简格式、录入时间起止手选与清除、收票页带批次跳来但不占搜索框、批次号不再出现在任何文案。
电脑端网页二十六套共 698 项检查：`buyer-edit.test.js` 覆盖补录弹窗购买方抬头/税号两栏（打开带入、修改算脏、保存去空白、清空仍显式带空串、新增也能带、行内编辑保留），选中发票张数与合计金额（分成单位累加，避免浮点误差）、批量上传进度回调的下标语义（一个文件只能占一行）、预览弹层的打开/关闭与不可预览格式的提示、最近事件的中文标签（并扫描后端 `MarkEvent` 调用，漏配就报错）、统计卡片与筛选面板的双向同步（「最近录入」日期取全表，不随筛选漂移）、台账行渲染（13 列齐全含购销方四列、不再有批次列、录入时间拆两行、转义与空列表、买方信息对不上时多一个「抬头不符」徽章且 hover 带出票上抬头/税号）、台账列显示偏好（默认全显、勾选隐藏写入 localStorage 且重新加载沿用、恢复默认、至少保留一列、脏数据与隐私模式降级、表格最小宽度随可见列重算）、脚本按 index.html 顺序加载无全局声明冲突、退出登录调 logout 接口后重载回扫码态（失败时提示且不重载）、报销人补录体验（扫码串/Excel 粘贴拆分、历史建议按使用次数排序、筛选后不缩水、无筛选时按全量重建（改名后旧值消失）、已填值给复制按钮、批量填报销人整条替换，且走页面内模态框而非原生 prompt：打开显示张数、取消不发请求、留空表示清空）、筛选面板参数拼装（不再发送 keyword/batch，改发 created_from/created_to，并校验 colgroup/表头/行三处列数一致、旧条件不许回来、表头必须跟随列内容对齐——文字列左、金额和操作右，不许改回统一居中、操作列与金额列同补 14px 右内边距免得按钮压在表格边缘）、历史值下拉浮层（替代原生 datalist：聚焦展开、打字过滤、最多 8 条、键盘选值、Esc 只收浮层、选完补发 change 让行内编辑直接落库、浮层自己滚动不会把浮层收掉、刚填过的置顶、超过 8 条时提示「共 N 位」）、时间统一按北京时间显示（UTC 串换 UTC+8、带偏移按绝对时刻算、本地文本不二次 +8，且把系统时区改成 UTC 后结果不变）、导入结果文案（跳过口径要说「跳过重复/缺号码多少张」，全量口径要说「重复的已进台账、去查重清理」，且导入数必须等于预览新增数）、导入预览的重复处理（重复行整行标红并写明撞的是台账哪一张或本文件哪一行、状态列中文、九列字段齐全——少一列用户就核对不出「号码列是不是填成了代码」、「只看重复」筛选且筛选后序号仍是原始位置、超过 50 行必须明写只显示前 50 行、「跳过 / 全部导入 / 取消」三个出口都在且文案带张数，没有重复时不许出现全量出口、认不出格式的开票日期要在汇总与行内都提示「按日期筛选可能漏掉这张」、号码/代码位数可疑要整行标红并说清「两列可能填反、查重会失效」，汇总有「号码待核对 N」与「只看位数异常」筛选，表格下方给「取消、交换两列、重新上传」的动作，导入结果再补提醒一次、手动录入表单号码/代码输入时实时取后端同一套规则提示，按 field 归属放在对应输入框下面（讲代码的提示不能显示在号码下面），保存后再兜底提醒一次——规则只在后端实现一份，网页不复制）、报错文案不叠前缀（后端已写「导入失败: 」时前端不再拼一次，统一走 `alertFailure`）、粘贴导入（Excel 复制的 TSV 转 CSV、引号与行列错位、缺「发票号码」列要给中文提示）、连接引导卡折叠（默认展开、手动收起、prefers 记忆、隐私模式 localStorage 抛错不崩，且不跟小程序在线状态联动）、列表分页（页脚写「共 N 张 · 每页 20 张」而不是当前页条数、只有一页时整条隐藏、首尾页对应按钮禁用、页码越界贴回最后一页、换筛选回第 1 页而单纯翻页保留已勾的票）、表单弹窗关闭保护（新增/补录与批量报销人弹窗：只有点「关闭 / 取消」按钮能关，改过要先确认放弃；用打开时的字段快照判断，粘贴直改 value 也算、改回原样不算；确认用页面内同款 modal（不用浏览器原生 confirm 那种割裂样式），按钮是「放弃内容 / 继续填写」，连点不叠层；所有弹窗只认按钮关闭——点遮罩、按 Esc 都不关（连只读抽屉也如此），杜绝误点丢内容；保存成功后清快照不再误弹）、手动新增字段校验（除报销人外号码/代码/票种/开票日期/价税合计全必填，星号只在新增时显示；金额存的是字符串但必须是数字写法——整数、小数、红冲负号都收，千分位、科学计数法、文字一律挡；一处报错列出所有问题；补录老票、扫码接收、CSV 导入都不受这套校验限制，否则没有代码的数电票和待补录的老票进不来）、页面内提示框（加载 alert-dialog.js 即接管 window.alert，去掉浏览器「localhost:8765 显示」那层外壳；各调用点不用改，消息含换行按 pre-line 显示，只认「知道了」按钮关闭）、抬头设置弹窗（打开带入后端当前配置，改过内容关闭要页面内确认框，保存去首尾空白并刷新台账使新基准立即生效，两项都空等于关闭校验，保存失败不关窗；筛选面板「仅看抬头不符」带上 only_buyer_mismatch 并计入筛选计数与重置）。
电脑端 Go 测试单独运行，覆盖文件保存（原子写：临时文件 + 改名，改名失败会重试几分钟内的短暂占用，仍失败时给出「台账被 Excel/WPS 或旧窗口占用」的中文提示且不留临时文件）、去重、删除、统计、设备心跳、状态总览、上传接口、下载接口、待取文件入库与同名改名、接收文件预览（类型白名单与 inline 响应头）、待取/接收文件批量删除与按保留期清理、发票台账 CSV、判重（代码+号码）、开票日期归一化（`2024/10/28`、`2024年10月28日`、带时分秒、Excel 序列号、`10-28-24` 都收成 `2024-10-28`；月日都小于 12 的分不清就原样保留并在预览提示，因为台账是按字符串比较日期筛选的，混写会让票被静默漏掉）、搜索排序、导入导出（导入必须把重复行摆到用户面前：预览要带出「跟哪张撞了」，提交时由用户选择跳过还是全量——`skip_duplicates=0` 才全量写入，缺发票号码的行无论哪种口径都不导入；重复的真实来源仍是收票接口；号码/代码位数检测按真实位数判（代码 10/12 位、号码 8 位、数电票 20 位且无代码），只提示不拦截也不自动换列，预览与提交结果报同一个数——填反会让判重键跟着反）、扫码结果查重接收、补录编辑、按录入时间清理（含录入时间固定按东八区生成、今日接收按北京自然日统计）、mDNS 端口解析、导入模板（内嵌可下载、示例行的发票号码是 8 位而代码是 10/12 位——示例填反会让用户照着填反，这条专门守着；粘贴框示例必须与模板一致）、连接二维码和本地网页（含静态资源 no-store 与预览脚本的加载顺序）、备份保留策略（最近 7 天全留、7~90 天每天留最后一份、超期删除、总量压到 300 份；备份文件名的毫秒段必须能被解析回来——解析不出就一份都清不掉，这条专门往返验证；`-backup-keep-days` 可改保留天数；`MaxFiles` 漏填兜回上限而不是删光）、列表分页（不传 page/page_size 必须是整份台账——小程序判重与导出都靠这条，默认分页会让它们静默少算；page_size 默认 20 且有上限；页码越界贴回有效页；total 与 need_fill 都是筛选后的全量口径，翻页时卡片数字不跟着跳；补录建议池按整表统计，不能取当前页）、单实例保护（同一份数据目录起第二个实例必须被拒并说明原因，进程被强杀后残留的 `.lock` 不能拦住重启——占用看的是操作系统锁而不是文件在不在，重复释放与 nil 释放不报错，锁文件里写着自己的 pid 方便排查）、抬头/税号校验（`data/buyer.json` 持久化且重启不丢；归一化忽略空白/全角半角/大小写；没配基准、票上没买方信息都不判不符，配了哪项票上带哪项才比哪项；改基准后历史票结论实时跟着变，导出的 CSV 也带买方两列；补录整条覆盖时没带的买方字段不能抹掉原有值（显式空串才清空）；`only_buyer_mismatch=1` 只筛不符的票）、拍照 OCR 识别（`internal/ocr`：二维码解码、本地旁路进程协议与超时重启、按坐标区分购买方/销售方、二维码优先与冲突告警、内存任务队列；`internal/api`：上传 202 建任务、按 ids 轮询到 done/failed、超过 50 个截断、缺 PIN 401）、购买方两栏补录（省略沿用旧值、显式空串清空）。

---

## 六、常见问题

**`chooseMessageFile:fail api scope is not declared in the privacy agreement`**
隐私协议没声明「选中的文件」。原因可能是：① 用的是测试号（没入口，只能换正式号）② 声明了但还在审核 ③ 审核通过不足 1 小时。

**扫码提示 `scanCode:fail`**
先确认隐私协议已过审。仍失败则检查手机是否给微信开了摄像头权限。

**选择文件时看不到文件**
文件必须先发到「文件传输助手」。`chooseMessageFile` 只能读**微信会话里的文件**，读不到手机本地目录，也读不到电脑文件夹。

**S3 报「选择失败」但 S2 正常**
说明 `extension` 过滤在 iOS 上不生效。这是已知兼容问题，S2 之所以不加过滤就是为了对照。告诉我，我改用 `type:'all'` + 后缀判断。

**S3 里中文是乱码**
`encoding.declared` 大概是 GBK。小程序 `readFile` 不支持 GBK，需要额外转码——这本身就是一条重要结论，把结果发我。

**预览打不开 / 提示无权限**
AppID 用的还是测试号。换成正式号的 AppID。

**`data/backup/` 里的文件是什么，能删吗？**
每次写台账（收票、补录、编辑、删除、导入）之前，都会把当前那份 `invoices.csv` 整份快照存到这里，文件名带时间戳，出事时可以直接拿某一份覆盖回去。为了不把磁盘占满，写入成功后会自动按策略清理：最近 7 天全留，7~90 天每天只留最后一份，超过保留期的删掉，总量压到 300 份以内。保留天数可用 `-backup-keep-days`（或环境变量 `INVOICE_BACKUP_KEEP_DAYS`）改。不想留可以整个目录删，程序会重新建；但删之前想清楚——这是唯一能回到上一版台账的东西。

**写入报「台账正被别的程序占用」**
`data/invoices.csv` 被 Excel/WPS 之类的程序以「独占写入」方式打开了。程序会重试几百毫秒，仍失败就报这句。把那个文件关掉再点一次即可，数据没有丢。

**`data/.lock` 是什么？提示「已经有一个攒票小匣在用这份数据目录」怎么办？**
`.lock` 是单实例锁，里面写着占用它的进程号。同一份数据目录只能有一个程序在写，否则两个窗口会各自把整份台账读进内存、各自整份覆盖回去，后写的把前一个刚录的票悄悄抹掉。看到这句说明已经有一个在跑：先去任务栏找那个窗口，或者直接打开 `http://localhost:8765` 用它，不要开第二个。如果那个窗口是崩掉留下的——不用担心锁没释放：进程一退出系统就会自动解开，等一两秒再启动即可；`.lock` 文件本身不用删。

**导入预览提示「号码/代码位数可疑」「两列可能填反了」是什么意思？**
发票代码是 10 或 12 位，发票号码是 8 位；数电票（全电发票）号码是 20 位且通常没有代码。如果号码列填了 10/12 位、代码列填了 8 位，基本就是两列填反了。这不只是显示不好看：判重按「代码+号码」算，两列一换，算出来的键也跟着换，同一张票会被当成新票重复导入。所以预览会把这些行标红、汇总成「号码待核对 N」，还能点「只看位数异常」逐条核对；表格下方给的是「取消导入 → 交换两列 → 重新上传」。系统**不会**替你自动换列，也不会拦着不让导——票种规则在变，猜错的代价更大。已经导进去的，在台账里逐条改正即可。网页「新增发票 / 补录发票」表单里也有同样的提示：输入号码或代码后下方会实时显示，保存后还会再提醒一次；同样是只提示、不拦着保存。
