# 贡献指南

欢迎以插件 / 示例 / 文档的形式贡献。

## 允许

- 在 `src/`、`utils/`、`scripts/`、`test/` 下新增业务代码、测试与随包配置

## 不允许（PR Guard 会拦）

- 改版本号（由发布流程维护）
- 删除文件（确需删除，由维护者加 label `allow-deletions`）
- PR 标题、分支名不符合下方命名规范
- 多提交 PR 的标题照抄单条 commit subject
- 外部贡献改到业务目录与已登记文档之外

## 命名规范

所有对外标识共用一套 type 词表：

`feat|fix|refactor|docs|chore|test|perf|build|ci|style|hotfix|revert`

### 分支名

`<type>/<issue>-<slug>` 或 `<type>/<slug>`

- type 取自上面的词表；
- slug 全小写 kebab-case（字母数字，用 `-` 连接），2–50 个字符；
- issue 号为可选前缀；
- 例：`feat/123-login-oauth`、`fix/1666-dola-conflict`、`refactor/spec-arch-lib-utils`；
- 长驻分支（main / dev / develop …）与机器人分支（release-please / dependabot / renovate）自动放行。

### PR 标题 / commit

`type(scope): 摘要`

- 合并只允许 Squash，PR 标题会成为最终 commit 消息；
- 多提交时仍用一个 type(scope)，摘要写全部改动，不能照抄其中一条 subject。

### 发布 tag

`v<semver>`，例如 `v1.4.2`。
