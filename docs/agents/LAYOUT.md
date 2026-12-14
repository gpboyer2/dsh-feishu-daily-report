# 目录布局

入库范围只认下面这棵树：目录与根级文件都要在这里登记，没登记的由 `scripts/check-layout.mjs` 拦。
要新建目录或根级文件，先把条目写进这棵树，再提交。

```text
dsh-feishu-daily-report/
├── .github/                 CI 与 PR 守卫
│   ├── guard/               PR 守卫脚本
│   └── workflows/           GitHub Actions
├── .githooks/               提交钩子，只有 pre-commit 一个入口
├── docs/                    规则文档
│   └── agents/              给 AI 的规则：目录树与检查器口径
├── scripts/                 检查器与开发脚本
│   └── check-utils/         检查器公共库
├── src/                     插件与服务端源码
│   └── client/              浏览器端源码，打包成根级 client.js
├── test/                    用例
├── utils/                   纯函数工具
├── .gitignore
├── CONTRIBUTING.md
├── ISSUES.md                 暂缓处理问题的台账
├── README.md
├── README.en.md
├── client.js                构建产物，入库供插件加载
├── config.example.json      配置样例，真实 config.json 不入库
├── cordis.patch.yml
├── icon.svg
├── index.js
├── package-lock.json
├── package.json
└── prompt.txt.example       提示词样例，真实 prompt.txt 不入库
```

## 想干的事 → 已登记位置

| 想干的事 | 已登记位置 |
| --- | --- |
| 插件与服务端逻辑 | `src/` |
| 浏览器端界面 | `src/client/`，产物是根级 `client.js` |
| 纯函数工具 | `utils/` |
| 用例 | `test/` |
| 提交前检查、开发脚本 | `scripts/`，公共库在 `scripts/check-utils/` |
| 规则文档 | `docs/agents/` |
| CI 与 PR 守卫 | `.github/` |
| 提交钩子 | `.githooks/pre-commit`，不另造钩子 |
| 本机配置与提示词 | `config.json`、`prompt.txt`，已 gitignore，不入库 |
