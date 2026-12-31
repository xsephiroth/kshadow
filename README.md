<div align="center">
  <img src="public/pwa-192x192.png" alt="烛影K线训练复盘 Logo" width="84" height="84" />
  <h1>烛影K线训练复盘 (kshadow)</h1>
  <p>面向 A 股交易者的免费 K 线盲测训练与复盘工具 —— 纯前端本地运行，数据不上传服务器。</p>
  <p>
    <a href="https://kshadow.wooworks.top/"><strong>在线体验</strong></a> ·
    <a href="https://kshadow.wooworks.top/guide.html"><strong>使用说明</strong></a> ·
    <a href="https://kshadow.wooworks.top/guide.html#sync"><strong>跨设备同步</strong></a> ·
    <a href="https://kshadow.wooworks.top/guide.html#install"><strong>安装到桌面</strong></a> ·
    <a href="https://kshadow.wooworks.top/guide.html#faq"><strong>常见问题</strong></a>
  </p>
</div>

---

## 应用界面

点击下方任意界面截图即可打开 [完整使用说明页面](https://kshadow.wooworks.top/guide.html)。

### 1. K 线训练与复盘结算

[![K线训练与复盘结算界面](public/assets/aistudio/image_48738dd6.png)](https://kshadow.wooworks.top/guide.html#quickstart)

### 2. 历史战绩统计

[![历史战绩页面](public/assets/aistudio/image_53d14955.png)](https://kshadow.wooworks.top/guide.html#rules)

### 3. 数据源管理与跨设备同步

[![数据源管理页面](public/assets/aistudio/image_d65b1036.png)](https://kshadow.wooworks.top/guide.html#import)

---

## 核心特性

- **A 股实盘规则还原**：红涨绿跌配色、100 股整数倍成交、涨停可卖不可买 / 跌停可买不可卖，自动识别主板（±10%）、创业板 / 科创板（±20%）、北交所（±30%）及 ST（±5%），支持自定义佣金、最低佣金与卖出印花税。
- **盲测与复盘结算**：支持盲测隐藏股票名称与真实日期，结束复盘时自动揭晓区间并展示收益率、同期标的涨跌、超额收益、最大回撤、卖出胜率、盈亏比、资金曲线及交割单（支持导出 CSV）。
- **专业交互 K 线图**：Canvas 高清绘制，支持自定义多条 SMA/EMA 均线与独立开关 `成交量` / `MACD` / `KDJ` 副图；支持滚轮/双指缩放、默认拖动画布、点击显示十字光标；支持 TradingView 式拖动/滚轮缩放右侧数值轴并锁定区间，缩放后可上下左右全方位自由拖动查看，双击坐标轴或点击「自动」一键恢复。
- **自定义行情导入**：内置 7 阶段随机模拟行情，同时支持拖拽上传或粘贴同花顺 PC 版 / 同花顺远航版导出的日线及分钟线（如 15 分钟 K 线）`TXT` / `CSV` 文件（自动识别 UTF-8 / UTF-16 / GBK 编码，兼容 Excel 解析）。
- **无服务器跨设备同步**：所有数据仅保存在浏览器 `localStorage`，可在「数据 → 跨设备同步」中通过 **扫码直传**（多帧二维码压缩传输）、**局域网直连**（WebRTC P2P）或导出 `.json` 数据包在发送端与接收端之间迁移。
- **桌面 / 手机独立应用（PWA）**：支持安装到 Android、iOS 及桌面端独立窗口全屏使用，适配手机竖屏与横屏安全区域。

更多教程请查看：[快速上手](https://kshadow.wooworks.top/guide.html#quickstart) · [同花顺导出步骤](https://kshadow.wooworks.top/guide.html#export) · [数据导入说明](https://kshadow.wooworks.top/guide.html#import) · [跨设备同步](https://kshadow.wooworks.top/guide.html#sync) · [安装到桌面](https://kshadow.wooworks.top/guide.html#install) · [交易规则](https://kshadow.wooworks.top/guide.html#rules) · [常见问题](https://kshadow.wooworks.top/guide.html#faq)。

---

## 键盘快捷键

| 快捷键 | 功能 |
| --- | --- |
| `B` / `↑` | 买入 |
| `S` / `↓` | 卖出 |
| `Space` / `Enter` / `→` | 下一日 |
| `1` – `4` | 切换仓位比例（1/4、1/2、3/4、全仓） |
| `Esc` | 退出十字光标查看模式 |

---

## 技术栈

- **前端框架**：React 19 + TypeScript + Vite 8
- **样式**：Tailwind CSS v4（支持浅色 / 深色主题）
- **图表与解析**：原生 HTML5 Canvas、`xlsx`
- **跨设备同步与压缩**：`qrcode`、`jsqr`、`fflate`、WebRTC DataChannel
- **离线与安装**：`vite-plugin-pwa`
- **部署**：Cloudflare Workers Static Assets（`wrangler.json`）

---

## 本地开发与构建

```bash
# 安装依赖
bun install

# 启动开发服务器（端口 3000）
bun run dev

# 类型检查
bun run lint

# 构建生产包（输出至 dist/）
bun run build

# 本地预览生产构建
bun run preview
```

也可使用 `npm` 替换上述 `bun` 命令。

### 部署到 Cloudflare

仓库已包含 `wrangler.json`（静态资源目录为 `./dist`），构建后可直接部署：

```bash
bun run build
npx wrangler deploy
```

---

## 隐私说明

本项目为纯前端静态应用，没有后端数据库。所有导入的行情数据、指标配置与历史战绩均仅保存在当前浏览器的本地存储（`localStorage`）中；跨设备同步通过二维码或局域网 P2P 在发送端与接收端之间直接传输，不经过任何中转服务器。

> 免责声明：本工具仅用于 K 线盘感训练与历史复盘学习，不构成任何投资建议。
