# 目录布局

入库范围只认下面这棵树：目录与根级文件都要在这里登记，没登记的由 `scripts/check-layout.mjs` 拦。
根级文件与目录清单已冻结：新增只允许 `src/`、`utils/`、`scripts/`、`test/` 下的代码、测试与随包配置，以及 `docs/verify/` 下的测试用例文档。
台账、清单、笔记、报告、草稿这类非业务文件一律不入库；确需新增，必须由用户当次明确要求，否则门禁直接拦。规则文档的新增在 `check-layout.mjs` 里由 `FDR_ALLOW_NEW_RULE_DOC=1` 显式放行，与"用户当次明确要求"是同一件事，默认一律拒绝。测试用例文档按目录树登记在 `docs/verify/` 入库，不按非业务文件拦。

```text
dsh-feishu-daily-report/
├── .github/                 CI 与 PR 守卫
│   ├── guard/               PR 守卫脚本
│   └── workflows/           GitHub Actions
├── .githooks/               提交钩子，只有 pre-commit 一个入口
├── docs/                    规则文档与测试用例文档
│   ├── agents/              给 AI 的规则：目录树与检查器口径
│   └── verify/              测试用例文档
│       └── testcases/       测试用例
│           ├── README.md    编写规范
│           └── business/    业务线用例表
├── scripts/                 检查器与开发脚本
│   └── check-utils/         检查器公共库
├── src/                     插件与服务端源码
│   └── client/              浏览器端源码，打包成根级 client.js
├── test/                    用例
├── utils/                   纯函数工具
├── .gitignore
├── CONTRIBUTING.md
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
| 规则文档 | `docs/agents/`，仅修改已登记文件；确需新增 .md 时，必须是用户当次明确要求，并在运行 `scripts/check-layout.mjs` 时带 `FDR_ALLOW_NEW_RULE_DOC=1` 放行，默认一律拦 |
| 测试用例文档 | `docs/verify/testcases/`，编写规范是 README，业务用例表放 `business/`，按目录树登记入库 |
| CI 与 PR 守卫 | `.github/` |
| 提交钩子 | `.githooks/pre-commit`，不另造钩子 |
| 本机配置与提示词 | `config.json`、`prompt.txt`，已 gitignore，不入库 |
| 台账、清单、笔记、报告等非业务文件 | 不入库；只有用户当次明确要求才允许，否则门禁直接拦 |
