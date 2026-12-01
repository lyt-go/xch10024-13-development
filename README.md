# 野簿 · 现场记录

现场人员用手机离线记录点位观察和位置，回到网络后仍可核对本机留存的日志。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/components/PhotoReceivePanel.vue  到访记录的批量接收照片面板
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/domain/photoReceive.ts   批量送交申请 / 逐张明细的核对规则
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/api/photo-receive-service.ts  批量送交、恢复续办、复核并发与追溯
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   ├── scripts/verify-*.mjs  端到端业务叙事与回归验证（esbuild 打包后在 Node 跑）
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

无浏览器环境下的业务验证（垫 localStorage 后在 Node 里跑完整业务叙事）：

```bash
cd frontend
node scripts/verify-photo-receive.mjs   # 北坡 P1/P2/P3 全流程（52 项断言）
node scripts/verify-regression.mjs      # 原有模块登记/流转/导出回归
```

## 批量接收照片索引

到访记录页顶部的「批量接收照片」把同一趟到访的整组照片一次送交日志复核，规则如下：

- **申请号 + 逐张落盘**：每次送交生成一个 `PRCV-xxxx` 申请号和一张待确认复核单，
  每张照片的处理结果（已采用 / 未采用 / 待处理）独立写入
  `field-notebook:photo-receive(-items)` 两个 localStorage 键。发送页在回执前关闭，
  已写入的结果不丢，重新打开面板可按申请号取回，并通过「恢复送交」接着办。
- **凭据与实际到访绑定**：照片索引新增「拍摄地点」字段，与到访点位不一致的照片
  （如同名的南坡照片）一律未采用并记录原因，不盖签入章。
- **签入唯一归属**：照片新增「签入复核单」字段。已被另一窗口签入别单的照片，
  本趟到访不能重复签入，未采用原因里给出原签入去向；只有原来签入它的复核单能采用。
- **复核并发控制**：复核单带申请版本号，照片未送全（申请仍在「送交中」）或版本不符时，
  `完成复核` 拒绝写入、原单保留；恢复送交后再办。复核成功后复核单记录关联申请号与
  采用照片清单，可凭原申请号追溯本次生效的照片。
- **幂等重交**：剔除未采用照片后按原申请号重新提交，已采用照片只生效一次，
  已完成的复核重复办理也不会重复生效。

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 观察点位 | `site` | 观察点位 | 点位名称、区域名称、路径编号 |
| 步行路线 | `route` | 步行路线 | 起始点位、终止点位、路段长度 |
| 到访记录 | `visit` | 到访记录 | 到访时刻、观察人员、点位名称 |
| 现场气象 | `weather` | 现场气象 | 云量记录、风力等级、观测时刻 |
| 地表记录 | `surface` | 地表记录 | 地表类型、覆盖程度、观测范围 |
| 采样标记 | `sample` | 采样标记 | 样点编号、采样深度、采样方法 |
| 随手笔记 | `note` | 随手笔记 | 记录地点、观察主题、记录人员 |
| 定位记录 | `location` | 定位记录 | 定位时刻、经纬坐标、定位精度 |
| 照片索引 | `photo` | 照片索引 | 拍摄对象、拍摄时刻、来源设备 |
| 手绘草图 | `sketch` | 手绘草图 | 草图名称、绘制范围、绘制时刻 |
| 物种观察 | `species` | 物种观察 | 物种名称、个体数量、活动迹象 |
| 路况异常 | `hazard` | 路况异常 | 道路名称、通行状况、发现时刻 |
| 随行器材 | `gear` | 随行器材 | 器材编号、校准时刻、电量记录 |
| 草稿整理 | `draft` | 草稿整理 | 草稿标题、修改时刻、对应点位 |
| 日志复核 | `review` | 日志复核 | 记录编号、复核人员、修订说明 |
| 行程汇编 | `bundle` | 行程汇编 | 行程名称、覆盖日期、汇编人员 |
| 交付记录 | `exportlog` | 交付记录 | 导出范围、接收人员、交付时刻 |
| 班次交接 | `shift` | 班次交接 | 出发人员、接替人员、交接地点 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `field-notebook:entries` 这一项，或调用 `resetModule(模块)`。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。
