# Miai Local Web

在浏览器里**完全离线**运行的立直麻将：和 [Miai](https://riichi.miai.moe/) AI 打四人麻将，每一局自动归档，并用和
[Miai Riichi Viewer](https://github.com/nanomena/miai-riichi-viewer) 一样的界面、一样的粒度复盘。

没有后端。规则引擎、AI 推理、牌谱库、复盘计算全部在浏览器里完成，第一次打开之后断网也能用。

**在线地址：<https://disoul.github.io/miai-local/>**（打开一次之后即可离线使用；在 iPhone / iPad 上的装法见下）。

> 这是基于开源代码和公开模型组装的**非官方**离线版，与 Miai 作者无关。官方网站是 <https://riichi.miai.moe/>。

- **对局**：一名玩家对三家 Miai，单局 / 东风战 / 半庄战，天凤规则（三赤、有食断、无食替、有双响、有击飞）。
  对手可选 Miai A（争取首位）、B（均衡顺位）、C（末位回避）、H（实验性）。
- **归档**：每局结束自动存入浏览器内的牌谱库（tenhou.net/6 格式 + 完整 MJAI 事件流），可导出 / 导入 / 删除。
- **局面收藏（何切错题集）**：复盘时把停着的那一步收藏进收藏夹（可建多个，名称默认是收藏夹里的下一个数字）。
  从首页「收藏夹」再打开时先只给牌桌和手牌，当时的打法和 Miai 的分析都盖着，点「显示答案」才揭开；
  可以在收藏夹里上一个 / 下一个连着做，也可以改名、移动、删除。
- **随时退出，回来接着打**：牌桌每一步都落盘。中途关掉 App，下次打开会先问「继续对局 / 放弃这一局」；
  暂不决定的话首页左下角留着「继续上次对局」。
- **手机上用手指打**：按住手牌，牌在手指上方放大显示，滑到别的牌上跟着换，松手打出，滑出手牌再松手则不出；
  横过来拿时牌桌换成横屏布局：手牌占满底边（每张约 48×64 pt），鸣牌按钮在牌桌右侧，开关在左侧。
- **复盘**：任选座位、任选模型模式；逐个决策给出全部候选手的概率、期望 pt、终局结果分布、每张手牌对三家的放铳危险度，
  标出与 AI 不一致的选择和恶手；可同时对比多个模型模式。界面就是原版 Viewer 的复盘室。
  在任意一步还可以「推演」（让 Miai 四家把这一局打完并复盘）或「接手」（自己从这一步接着打）。
- **离线**：Service Worker 在首次访问时把整个应用（含两个 51 MB 的模型）存进浏览器，可作为 PWA 安装；
  「设置 → 离线自检」会在断网前确认文件、模型、存储都已就绪。

## 在 iPhone / iPad 上离线使用（飞行模式）

iOS 上没有「安装包」这一步：把网页添加到主屏幕，它就是一个有自己图标、自己窗口、自己存储的 App，之后不再需要网络。

1. **连着 Wi-Fi**，用 Safari 打开 <https://disoul.github.io/miai-local/>。
2. 点分享按钮 → **添加到主屏幕**（保持「作为网页 App 打开」开启）。
3. **从主屏幕的图标打开它**，停在首页等右下角从「正在保存离线数据…」变成 **「已可离线使用」**（约 116 MB，只需一次）。
   主屏幕 App 的存储和 Safari 是分开的，所以这一步必须在图标打开的窗口里完成，在 Safari 里等是不算的。
4. 进 **设置 → 离线自检 → 开始自检**，五项里前四项都是 ✓ 即可（最后一项「浏览器保留存储」是 ! 也不影响使用，见下）。
5. 打开飞行模式，从图标再开一次，打一局确认。之后就可以带上飞机了。

需要知道的几件事：

- **数据都在这个图标里**：牌谱库、进行中的牌桌、复盘结果存在这个主屏幕 App 自己的存储中。删除图标会连数据一起删掉；
  想长期保留的牌谱，请在「设置 → 本浏览器中的数据」里导出（iOS 上会弹出分享面板，可存到「文件」）。
- **被系统清到后台不会丢局**：每一步都写进了本地日志。iOS 内存紧张时会直接回收后台页面，再打开时牌桌会从日志重建、接着打；
  复盘算到一半被回收，回来后会从已算完的那几局继续。
- **内存与耗电**：三家 AI 各占一个 Worker，每个约 130 MB；AI 只在轮到它时计算。「设置 → 对局速度」可以调快节奏。
- **更新**：联网时打开会自动换成新版本（正在牌桌上时不打断，下次打开生效）；不联网就一直是现在这一版。
- **系统空间严重不足时**，iOS 可能清掉网页 App 的缓存文件（自检最后一项提示的就是这个）。出发前跑一次自检即可确认。
- 从中国大陆访问 `github.io` 有时不稳定；只有第一次安装和以后更新需要连上它。

以上流程在 CI 里用 WebKit（Safari 的内核，按 iPhone 的屏幕、触控和主屏幕模式）断网跑通；真机上的内存回收、耗电、速度只能在设备上看。
要求 iOS / iPadOS 16.4 以上。

## 快速开始

需要 Node.js ≥ 22.18、git、curl。构建 WebAssembly 还需要 Rust（rustup）和 Emscripten——后者可以用脚本装在仓库内。

```sh
bash scripts/toolchain.sh  # 把 Emscripten（固定版本）装到 .toolchain/，并安装 wasm-bindgen-cli
npm run setup            # 拉取三个上游仓库（固定版本）、下载并校验模型、安装前端依赖
npm run build            # 引擎 → WASM，规则 → WASM，前端 → dist/
npm run serve            # http://127.0.0.1:8642/
```

`dist/` 是纯静态文件（约 116 MB，其中模型 99 MB），可以放到任何静态服务器上。`scripts/serve.mjs` 只是一个带 SPA
回退的静态文件服务器：`node scripts/serve.mjs --port 8642 --host 0.0.0.0 --dir dist`。

开发时用 `npm run dev`（Vite，端口 5273，不注册 Service Worker）。

浏览器需要支持 WebAssembly SIMD（Chrome / Edge 91+、Firefox 89+、Safari 16.4+）。端到端测试在 Chrome 和 WebKit
（Playwright 的构建，按 iPhone 配置）上跑；Firefox 没有实测。

### 离线使用

1. 在线打开一次首页，右下角显示「已可离线使用」后，全部文件就已经在浏览器缓存里了。
2. 之后关掉服务器、断开网络都可以照常打开、对局、复盘；也可以用浏览器的「安装应用」装成独立窗口。

Service Worker 只在**安全上下文**里可用：`http://localhost` / `http://127.0.0.1` 或任意 `https://`。
如果用局域网地址（`http://192.168.x.x`）从手机访问，应用可以正常使用，但每次都要连着这台服务器；
想在手机上真正离线，需要通过 HTTPS 提供 `dist/`——这正是下面 GitHub Pages 部署做的事。

默认按站点根路径（`/`）构建。要放在某个站点的子目录下，构建时指明：`MIAI_BASE=/miai-local/ npm run build`
（`scripts/serve.mjs` 会从构建产物里读出这个目录，并像 GitHub Pages 那样只在该目录下应答）。

### 部署到 GitHub Pages

推送到 `main` 后，[`.github/workflows/pages.yml`](.github/workflows/pages.yml)
会按固定版本拉取上游源码和模型、构建、跑完全部测试（含 Chrome 和 WebKit 里的断网端到端），通过后把 `dist/` 发布成本仓库的
项目页 `https://disoul.github.io/miai-local/`。`dist/` 和模型都不进仓库。

想部署自己的一份：fork，在 Settings → Pages 里把 Source 选成 **GitHub Actions**，再推送一次即可，仓库叫什么都行——
工作流按仓库名决定子目录（`/<仓库名>/`；名为 `<用户名>.github.io` 的仓库在根路径）。用自定义域名时，
把仓库变量 `MIAI_BASE` 设成 `/`。

原版界面和本应用都是按「站点根路径」写的（`/play`、`/r/<id>`、`/api/…`）。放进子目录时并不改这些代码：
[`web/src/base.ts`](web/src/base.ts) 给应用一个去掉子目录的 `location`，构建时用它替换原版源码里的 `window.location`；
应用交还给浏览器的地址（历史记录、新窗口、链接、按根路径取的文件）再加回子目录。Service Worker 的作用域就是这个子目录，
同一域名下的其他站点不受影响；IndexedDB 和缓存以 `miai-localweb` 命名，与它们互不相干。
GitHub Pages 不做路径回退，所以构建会额外生成 `play.html` 等几个入口和 `404.html`；首次访问之后路由都由 Service Worker 接管。

### 桌面端（可选）

`desktop/` 是一个 Electron 外壳：把 `dist/` 封进应用包，不开端口、不访问网络。`cd desktop && npm install && node package.mjs`
生成 Linux / Windows / macOS 的包（用默认的根路径构建）。手机上不需要它。

### 数据在哪里

全部在这个浏览器的 IndexedDB（库名 `miai-localweb`）里：进行中的牌桌及其操作日志、牌谱库、复盘结果、收藏的局面。
收藏的局面记的是「哪一局、哪个视角、第几步」：从牌谱库删掉那一局时，对局数据会为收藏留着（只是不再列出）；
清除复盘缓存后再打开收藏，会重算那一局的复盘。收藏夹目前不随牌谱库导出。
「设置 → 本浏览器中的数据」可以导出整个牌谱库为一个 JSON 文件、导入、清除复盘缓存（复盘可以随时重算）。
清除浏览器的站点数据会删掉它们，所以想长期保留的牌谱请导出。

同一个浏览器开多个标签页是安全的：一张进行中的牌桌同一时间只由一个标签页来打（Web Locks），
在另一个标签页开新对局会结束旧的那一桌。（Web Locks 同样只在安全上下文里可用；通过局域网 http 地址访问时，
请不要在两个标签页里同时打开同一张牌桌。）

## 结构

```
┌────────────────────────── 浏览器页面 ──────────────────────────┐
│  原版 Viewer 前端（React，源码未改）+  本项目的设置 / 牌谱 / 复盘页  │
│        │ fetch('/api/…')          │ WebSocket('/ws/rooms/…')      │
│  ┌─────▼──────────────────────────▼─────┐   window.miaiDesktop    │
│  │  本地宿主  web/src/host/              │◄──（牌谱库、设置桥接）   │
│  │  牌桌会话 · 牌谱 · 复盘编排 · 存储     │                         │
│  └───┬──────────────────────────┬───────┘                         │
│      │ 规则                      │ 推理（postMessage）              │
│  ┌───▼────────────┐   ┌─────────▼──────────────────────────┐     │
│  │ RiichiEnv WASM │   │ Web Worker × N：Mikiri WASM + 模型   │     │
│  │ rules/         │   │ engine/ · web/src/engine/           │     │
│  └────────────────┘   └─────────────────────────────────────┘     │
│  IndexedDB：牌桌日志 / 牌谱库 / 复盘        Cache：应用文件 + 模型   │
└────────────────────────────────────────────────────────────────┘
```

| 目录 | 内容 |
| --- | --- |
| `engine/` | 把 [Mikiri](https://github.com/nanomena/mikiri)（C++）用 Emscripten 编成 WASM 的脚本 |
| `rules/` | [RiichiEnv](https://github.com/smly/RiichiEnv) 规则核心（Rust）的 wasm-bindgen 封装——和原版服务端用的是同一个规则引擎 |
| `web/src/host/` | 「浏览器里的服务端」：原版 Python 服务端相应模块的 TypeScript 移植（牌桌、MJAI、tenhou.net/6、复盘） |
| `web/src/engine/` | Mikiri C ABI 的封装、Worker、Worker 池 |
| `web/src/pages/` | 本项目自己的页面：设置、牌谱、复盘室（原版复盘室去掉「编辑」） |
| `web/src/base.ts` | 应用在站点里的位置（根路径或子目录），见「部署到 GitHub Pages」 |
| `web/src/sideways.ts` | 手机横屏时牌桌的布局（只量尺寸，摆放在 `localweb.css` 里） |
| `web/sw.template.js` | Service Worker，构建时填入文件清单 |
| `tests/` | 见下 |
| `upstream/`、`models/` | 由 `npm run setup` 拉取，不入库 |

原版前端和服务端之间是一套 HTTP + WebSocket 协议。本项目没有改前端的源码（构建时有两处替换，都写在
`web/vite.config.ts` 里：其中的 `window.location` 换成不含子目录的等价对象，见「部署到 GitHub Pages」；
「按住选牌」原版只给竖屏手机，这里给所有触屏），而是在页面里接管了 `fetch('/api/…')`
和牌桌的 WebSocket，由本地宿主按同一套协议应答；`window.miaiDesktop` 则是原版桌面端 Electron 壳给页面的桥。
所以牌桌、牌谱库、复盘室都是原版界面本身。

推理引擎自身是单线程的，并行靠多个 Worker：三家 AI 各占一个 Worker，复盘时各局分给不同 Worker 同时算。

## 和原版 Viewer 的差别

| | 原版 | 本项目 |
| --- | --- | --- |
| 四人对局、牌谱库、复盘、多模型对比 | ✓ | ✓ |
| 三人麻将 | ✓ | ✗（界面里隐藏了切换） |
| 读取天凤 / 雀魂 / 一番街链接 | ✓ | ✗（需要联网） |
| 复盘外部牌谱（粘贴 tenhou.net/6 JSON） | ✓ | ✗（只能复盘本应用打出或导出的对局） |
| 复盘室里的「推演」「接手」 | ✓（按牌谱推断牌山） | ✓（用这一局真实的牌山和操作重放到该步，再接着打） |
| 复盘室里的「编辑」，牌局编辑器 | ✓ | ✗（按钮置灰 / 入口隐藏） |
| 远程 Bot、天凤音效包、自动更新 | ✓ | ✗ |
| 对局速度设置、单局牌谱页（下载 / 删除） | | ✓ |
| 打开时询问是否继续未打完的对局 | | ✓ |
| 局面收藏夹：先盖住答案再揭开 | | ✓ |
| 手机横屏的牌桌布局（大手牌），横屏也能按住选牌 | | ✓ |

复盘直接读对局的 MJAI 事件流（原版是先写成 tenhou.net/6 牌谱再读回来），所以涉及杠宝牌翻开时机时，
读入的事件顺序与牌桌上实际发生的完全一致。

牌谱库里每一局除了牌谱还存着各局的牌山和每一步的规则操作，所以「推演 / 接手」不需要像原版那样对未知的牌做假设：
这一局会从它自己的牌山重新发牌、按原操作重放到所选的那一步。原版的两种假设（保留各家摸牌 / 保留牌山顺序）在这里是同一回事。

## 测试

```sh
npm test             # 单元测试 + 牌桌差分 + 本地宿主端到端（Node，数分钟）
npm run test:review  # 复盘差分（约 10 分钟）
npm run test:e2e     # 真实浏览器（Chrome/Chromium）里的端到端：离线、刷新续打、多标签页，约 3 分钟
npm run test:e2e:iphone  # 同样三项，在 WebKit 里按 iPhone 15 的配置、主屏幕模式跑
```

WebKit 由 Playwright 提供：`cd web && npx playwright-core install --with-deps webkit`。

移植的正确性靠**和原版 Python 实现做差分**来保证，而不是靠肉眼：

- `tests/ref/gen_games.py` 用原版 `MahjongLiveTable` + 原生 Mikiri 让四个 AI 自对弈，记录每一步的可选操作与产生的事件；
  `tests/table.test.ts` 用相同牌山和操作在浏览器版牌桌上重放，要求**可选操作、事件、局结果、tenhou.net/6 牌谱逐字节一致**。
  其中 `chaos*` 是专门去走少见规则路径的对局（九种九牌、各种杠、多立直等）。
- `tests/ref/gen_reviews.py` 用原版复盘流程生成参考结果，`tests/review.test.ts` 要求决策数、候选手、实际打法、
  好坏判定完全一致，数值在两个构建（原生 AVX 与 WASM SIMD）的浮点误差之内。
- `tests/host.test.ts` 不用浏览器，把本地宿主从开桌打到复盘走一遍，包括推演、接手、导出导入，以及中途「刷新页面」后从日志重建牌桌。
  其中一条断言：由同一个模型从同一步「接手」重打，得到的对局与原局逐手相同（同一个牌谱 id）。
- `tests/e2e/` 在真实浏览器里跑：`offline.mjs` 先在线访问一次，然后停掉服务器并断网，再完成对局 → 复盘 → 推演 → 接手；
  其间还会打开牌谱页，并在断网状态下跑一遍应用自己的「离线自检」；
  `resume.mjs` 在一局打到一半时刷新页面后续打，以及离开未打完的牌桌；`tabs.mjs` 检查同一张牌桌同一时间只由一个标签页来打。

重新生成参考数据需要原版的 Python 环境（见两个脚本开头的说明）。

## 性能

在一台普通桌面机上（WASM SIMD，单线程 ≈ 80 ms / 帧，每个事件一帧）：

- 对局：三家 AI 并行思考，速度由牌桌节奏决定而不是由计算决定。
- 复盘：一局约 100–200 帧；4 个 Worker 时一个东风战约 20–40 秒，半庄战约 1 分钟。结果会存下来，再次打开是即时的。
- 内存：每个 Worker 加载一个模型约占 130 MB，Worker 数按 CPU 核数和设备内存取 1–4（iPhone / iPad 上固定为 3）。

## 许可与致谢

本项目自己的代码以 [MIT](LICENSE) 许可发布（`web/src/pages/LocalRoom.tsx` 改编自原版 Viewer，沿用 CPAL-1.0）。
它是对下列作品的组装，各自保留原许可（完整说明见 [`web/public/NOTICE.txt`](web/public/NOTICE.txt)，应用内「设置 → 关于」也有）：

- 界面：**Miai Riichi Viewer** © 2026 nanomena，源码 CPAL-1.0，视觉设计 CC BY 4.0 —— <https://riichi.miai.moe/>
- 引擎：**Mikiri** © 2026 nanomena，MIT
- 模型：**Miai Riichi 模型权重 2613**，Miai Model License 1.0（`models/MODEL-LICENSE.txt`），原样分发，署名 *Miai Mahjong by nanomena*
- 规则：**RiichiEnv** 0.4.12，Apache-2.0

请不要滥用：例如不要在与他人的在线对局中用 Miai 做实时辅助。
