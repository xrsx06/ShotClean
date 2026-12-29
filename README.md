# ShotClean · 截图无痕脱敏拼接

纯前端、零服务器、离线可用的手机截图脱敏拼接工具。所有像素识别、吸色填充与无缝拼接均在本地浏览器 Canvas 中完成，原图不会上传至任何服务器。

## 目录结构

```
ShotClean/
├── README.md
└── src/
    ├── index.html      # 移动端优先 PWA 主页面
    ├── manifest.json   # PWA 安装配置
    ├── sw.js           # 离线缓存 Service Worker
    ├── css/style.css   # 界面样式
    └── js/
        ├── presets.js  # 可扩展平台配置表（后续加 Reddit 等改这里）
        ├── engine.js   # 像素检测 + 局部自动吸色 + 无损拼接引擎
        └── app.js      # 触摸交互微调、开关控制与高清导出
```

## 免费上线到手机（零服务器成本）

### 方式 A：Cloudflare Pages（最省心，支持直接拖拽）
1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → 左侧 **Workers & Pages** → **Create** → **Pages** → **Direct Upload**。
2. 直接把整个 `src` 文件夹拖进去，起个项目名（如 `shot-clean`）点击部署，几秒后得到永久免费的 `https://xxx.pages.dev` 网址。
3. 手机浏览器打开一次该网址，点菜单「添加到主屏幕」，之后断网也能离线用。

### 方式 B：GitHub Pages
1. 在 GitHub 新建一个仓库（Public 免费），推送本项目后进入 **Settings → Pages**。
2. 配置发布源为 `src` 目录（或把 `src` 内容放仓库根目录），即可获得免费 HTTPS 访问地址。
