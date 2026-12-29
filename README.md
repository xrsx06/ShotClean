# ShotClean

> 在线体验：[https://shotclean.xrsx06.workers.dev/](https://shotclean.xrsx06.workers.dev/)

轻量级、零服务器、纯本地运行的社交平台截图无痕脱敏拼接工具。

所有像素检测、本地 OCR 辅助识别、局部自动吸色与无缝拼接均在浏览器内完成，原图不会上传至任何服务器；核心代码约 85 KB，支持 PWA 离线使用。

## 主要功能

- **无痕切除与拼接**：自动识别并切除顶部状态栏/网址栏、作者头像/昵称/IP 属地行、底部输入/导航栏，并对剩余正文做无缝拼接。
- **局部吸色覆盖**：自动定位重叠半头像与楼中楼回复昵称，按周边背景色无痕填充覆盖。
- **双引擎识别**：支持**极速像素**与**本地 OCR（Tesseract.js WASM）**双引擎，兼顾速度与复杂楼中楼场景。
- **多平台预设**：内置 B站 / PiliPlus、微博国际版、X 网页版及通用模式，支持自动识别或手动切换。
- **交互式微调**：支持红带（切除）与蓝框（吸色）的自由绘制、框内平移、8 控点缩放、`Delete` 快捷删除及画布缩放预览。
- **批量处理与导出**：支持多图队列处理、单张或按序号范围移除（如 `2-6,8`）、PNG 无损 / JPG 轻量导出，以及零依赖本地打包 ZIP。

## 目录结构

```text
ShotClean/
├── README.md
└── src/
    ├── index.html       # 主页面（桌面端双栏 / 移动端自适应）
    ├── manifest.json    # PWA 安装清单
    ├── sw.js            # 离线缓存 Service Worker
    ├── css/
    │   └── style.css    # 高对比度极简样式表
    └── js/
        ├── presets.js   # 平台几何比例与颜色配置表
        ├── engine.js    # 像素检测、局部吸色与无缝拼接引擎
        ├── ocr.js       # 浏览器端本地 OCR 辅助定位
        ├── zip.js       # 零依赖纯前端 ZIP 打包器
        └── app.js       # 画布交互、批量队列与导出控制
```

## 本地运行与部署

### 本地预览
在 `src` 目录下启动任意静态文件服务即可：

```bash
cd src
python -m http.server 8080
```

浏览器访问 `http://localhost:8080/`。

### 静态托管部署
本项目为纯静态前端，无需构建步骤，可直接将 `src/` 目录上传至 Cloudflare Workers / Pages、GitHub Pages、Vercel 等任意静态托管平台。
