# 更新日志 / Changelog

本文件格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning follows [SemVer](https://semver.org/).

## [Unreleased]

### 新增 / Added

- `src/cli.mjs` 中的 `--inventory` 子命令：根据 `json` 文件构建应用清单信息。 由 [@tim0901] 提供。
- `src/cli.mjs` subcommand `--inventory` to build app inventory information from `json` file. By [@tim0901]

- `examples/inventory.example.json`：用于 `--inventory` 的示例文件。由 [@tim0901] 提供。
- `examples/inventory.example.json` example file for `--inventory`. By [@tim0901]

## [1.0.0] - 2026-10-03

### 新增 / Added

- `src/start2-core.mjs` —— `start2.bin` 编解码核心：MT19937 密钥派生、AES-256-CBC 加解密、路径探测、布局扁平化。
  Codec core for `start2.bin`: MT19937 key derivation, AES-256-CBC, path discovery, layout flattening.
- `src/win.mjs` —— 应用清单（`Get-StartApps`）、开始菜单目录扫描、宿主进程生命周期控制。
  App inventory, Start-menu folder scanning, host process lifecycle control.
- `src/layout.mjs` —— 由 `plan.json` 构建 `pinnedList`，含未匹配项 / 重复项 / 丢失项校验。
  Builds `pinnedList` from `plan.json` with unmatched / duplicate / dropped reporting.
- `src/cli.mjs` —— 9 个子命令：`dump` `apps` `plan` `apply` `backup` `restore` `unpin` `shortcuts` `clean-shortcuts`。
  Nine subcommands.
- **预览优先**：所有破坏性操作默认只预览，需显式 `--yes`。
  **Preview-first**: destructive operations require an explicit `--yes`.
- **自动备份 + 回滚**：写入前快照，`restore` 可退回任意快照。
  **Automatic snapshots and rollback**.
- **结构级自校验**：写盘前验证加解密往返一致；写盘后按 `pinnedList` 结构复核（**不比对字节**）。
  **Structural self-check** before and after writing — never byte comparison.
- **默认不丢项**：`keepUnlisted: true` 时保留方案外的现有固定项。
  **Nothing lost by default**.
- `test/selftest.mjs` —— 18 项离线检查，含对本机 `start2.bin` 的只读往返校验。
  18 offline checks including a read-only round-trip against the live file.
- 文档：`SKILL.md`（技能入口）、`README.md`、`REFERENCES.md`（来源与致谢）、
  `references/start2-format.md`、`references/workflow.md`、`references/pitfalls.md`。全部中英双语。
  Documentation, all bilingual.

### 说明 / Notes

- 已在 Windows 11 build `10.0.26300` 上实测；跨 build 兼容性未验证，见 `references/pitfalls.md`。
  Verified on Windows 11 build `10.0.26300`; cross-build compatibility is unverified.
- 格式规范来自公开逆向资料，出处见 [`REFERENCES.md`](REFERENCES.md)。
  Format spec provenance: [`REFERENCES.md`](REFERENCES.md).
