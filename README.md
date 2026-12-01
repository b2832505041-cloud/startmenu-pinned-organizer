# startmenu-pinned-organizer

**给 Windows 11 开始菜单「已固定」区域分类整理** —— 把散落的固定图标按类别收进文件夹，取消固定而不卸载，清理失效快捷方式。
**Classify the pinned area of the Windows 11 Start menu** — group scattered pinned tiles into folders, unpin without uninstalling, clean up dead shortcuts.

底层做法是安全地读写开始菜单固定区的权威数据文件 `start2.bin`，**全程可预览、可备份、可回滚**。
Under the hood it safely reads and rewrites `start2.bin`, the authoritative data file of the pinned area — always previewable, always backed up, always reversible.

```
[浏览器]  [通讯社交]  [影音媒体]  [游戏平台]  [开发工具]  [系统工具]
   ↑ 一个文件夹 = 一类；不再是几十个散落的图标
   ↑ one folder per category instead of dozens of loose tiles
```

---

## 它解决什么问题 / What problem it solves

Windows 11 的固定区**没有公开 API**：`IStartMenuPinnedList` 只能固定/取消固定单个项，不能枚举，更不能建文件夹。
`Get-StartApps` 只给「所有应用」清单，不含固定状态。想批量归类，只剩一条路：直接改 `start2.bin`。

Windows 11 exposes **no public API** for the pinned area. `IStartMenuPinnedList` can pin/unpin one item but cannot
enumerate or create folders; `Get-StartApps` lists *All apps* without pin state. Bulk reorganisation means editing
`start2.bin` directly.

| 常见误解 / Common misconception | 实际 / Reality |
|---|---|
| 删掉 `…\Start Menu\Programs` 里的快捷方式就能取消固定 | 那是「所有应用」列表；固定区**纹丝不动** / That feeds *All apps*; the pinned area is untouched |
| 用 UI 自动化点一点就能分类 | 实测该路线不可行（宿主无可见窗口、`StartButton` 不支持 `InvokePattern`）/ UI automation is a dead end |
| 改完立刻关机没关系 | 宿主会在退出时把你改的内容**冲掉** / The host flushes a stale layout on exit |

---

## 特性 / Features

- 🗂 **按类别建文件夹** — 一个 `plan.json` 描述分类，支持显示名或精确 AppID
  **Folder-based classification** driven by a single `plan.json` (display names or exact AppIDs)
- 🔍 **只读预览** — `plan` 命令完整展示结果与"未匹配的条目"，写盘前就能发现问题
  **Read-only preview** that surfaces unmatched entries before anything is written
- 💾 **自动备份 + 一键回滚** — 每次写入前自动快照，`restore` 可退回任意一份
  **Automatic snapshots** before every write, plus one-command `restore`
- ✅ **结构级自校验** — 写盘前验证"重新解密 == 预期内容"；写盘后按 `pinnedList` 结构复核
  **Structural self-check** before and after writing
- 📌 **取消固定 ≠ 卸载** — 只动固定区，应用本体、快捷方式、注册表都不碰
  **Unpin without uninstalling** — applications, shortcuts and the registry are untouched
- 🧹 **失效快捷方式只移不删** — 移到带时间戳的备份目录，并清理因此变空的目录
  **Dead shortcuts are moved, never deleted**, into a timestamped backup folder
- 🔒 **纯本地、不联网** — 不采集、不上传任何数据
  **Purely local, offline** — collects and uploads nothing
- 🧪 **离线自测** — `npm test` 跑 18 项检查，含对本机 `start2.bin` 的只读往返校验
  **Offline self-test** with 18 checks, including a read-only round-trip against the live file

---

## 要求 / Requirements

- Windows 11（Windows 10 用的是 `LayoutModification.xml`，不适用）/ Windows 11 only
- Node.js ≥ 18 / Node.js 18+
- **不需要管理员权限** —— `start2.bin` 属于当前用户 / **No admin rights needed**

```powershell
git clone https://github.com/<your-account>/startmenu-pinned-organizer.git
cd startmenu-pinned-organizer
node src\cli.mjs help
```

无需 `npm install` —— 零依赖。 / No `npm install` — zero dependencies.

---

## 快速开始 / Quick start

```powershell
# 0) 先备份（强烈建议）/ back up first (strongly recommended)
node src\cli.mjs backup

# 1) 看看现在固定了什么 / see what is pinned now
node src\cli.mjs dump

# 2) 列出所有可启动应用，作为分类候选池 / list all launchable apps as the candidate pool
node src\cli.mjs apps
```

写一个 `plan.json`（可复制 [`examples/plan.example.json`](examples/plan.example.json)）：
Write a `plan.json` (copy [`examples/plan.example.json`](examples/plan.example.json)):

```json
{
  "standalone": ["文件资源管理器", "设置", "记事本"],
  "groups": [
    { "name": "浏览器",   "items": ["Google Chrome", "Microsoft Edge"] },
    { "name": "开发工具", "items": ["Windows Terminal", { "appId": "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App" }] },
    { "name": "影音媒体", "items": ["VLC media player"] }
  ],
  "exclude": ["^Uninstall", "^卸载", "官网$"],
  "keepUnlisted": true
}
```

```powershell
# 3) 预览（只读，不写任何东西）/ preview (read-only)
node src\cli.mjs plan -c plan.json

# 4) 确认无误后落地 / apply once satisfied
node src\cli.mjs apply -c plan.json --yes

# 5) 不满意就回滚 / roll back if unhappy
node src\cli.mjs restore .\backup\start2-<时间戳>.bin --yes
```

> 不带 `--yes` 时，`apply` / `restore` / `unpin` **都不会改动系统**，只做完整校验并打印将要发生的事。
> Without `--yes`, `apply`/`restore`/`unpin` **change nothing** — they validate and print what would happen.

---

## 命令一览 / Commands

| 命令 Command | 作用 Purpose | 会改系统？ Mutates? |
|---|---|---|
| `dump` | 解密并打印当前固定区布局 / print the current pinned layout | 否 No |
| `apps [--inventory]` | 列出全部可启动应用 / list every launchable app | 否 No |
| `plan -c plan.json [--inventory]` | 预览分类结果 / preview the classification | 否 No |
| `apply -c plan.json [--inventory] [--yes]` | 备份 + 写入 + 重启开始菜单宿主 / backup, write, restart host | 需 `--yes` |
| `backup [--out DIR]` | 快照 `start2.bin` / snapshot `start2.bin` | 否 No |
| `restore <file> [--yes]` | 回滚到快照 / roll back to a snapshot | 需 `--yes` |
| `unpin <name>... [--yes]` | 取消固定（不卸载）/ unpin without uninstalling | 需 `--yes` |
| `shortcuts` | 扫描失效快捷方式 / scan for dead shortcuts | 否 No |
| `clean-shortcuts [--yes]` | 把失效快捷方式移到备份目录 / move dead shortcuts away | 需 `--yes` |

---

## 工作方式 / How it works

```
start2.bin = 44 字节明文头 + 512 字节填充 + AES-256-CBC(PKCS7) 密文
             ↓ 解密
UTF-8 JSON { pinnedList: [...] }   ← 固定区的唯一真相
```

「分类」就是把 `pinnedList` 里的扁平条目搬进 `pinType: 2` 的文件夹节点：

```jsonc
// 文件夹 / a folder
{ "id": "{GUID}", "pinnedBy": 4, "pinType": 2, "name": "浏览器",
  "items": [ { "id": "W~Chrome", "pinnedBy": 4 } ] }
```

密钥与 IV 由文件自带的 FILETIME 经 MT19937 派生；`W~` 前缀表示 Win32 条目，`P~` 表示打包应用 AUMID。
Keys and IV derive from the file's own FILETIME via MT19937. `W~` marks Win32 entries, `P~` marks packaged-app AUMIDs.

**写入的关键顺序**（否则会被覆盖）：
**The critical write sequence** (otherwise it gets clobbered):

```
备份 → 结束 StartMenuExperienceHost.exe → 等 1.5s → 整体写入 → 等约 4s 让它重启
```

细节见 [`references/start2-format.md`](references/start2-format.md) 与 [`references/workflow.md`](references/workflow.md)。
Details in [`references/start2-format.md`](references/start2-format.md) and [`references/workflow.md`](references/workflow.md).

### ⚠️ 最重要的一条 / The single most important caveat

**不要用"文件字节是否等于写入内容"判断成功。** 宿主加载后会立即重新序列化文件（新时间戳、新填充、新密文），
字节必然不同，但内容正确。若据字节不等去回滚，会把一份**已经生效**的正确布局退掉。
判定成功只能靠：读回 → 解密 → 断言 `pinnedList` 结构。

**Never judge success by byte equality.** The host re-serialises on load, so the bytes always differ while the content
is correct. Rolling back on byte inequality undoes a working layout. Verify by structure instead.

---

## 安全设计 / Safety design

| 机制 Mechanism | 说明 Description |
|---|---|
| 预览优先 Preview-first | 所有破坏性操作默认只预览，需要显式 `--yes` / every destructive action previews unless `--yes` |
| 自动备份 Auto-backup | `apply` / `restore` / `unpin` 写盘前自动快照 / snapshot before every write |
| 头部零臆造 No invented headers | `MAGIC` / `HEADER_CONST` 从原文件复制，绝不硬编码 / header bytes are copied from the live file |
| 未知字段保留 Unknown keys preserved | 只替换 `pinnedList`，其余顶层键原样写回 / only `pinnedList` is replaced |
| 不丢项 Don't lose pins | 方案外的现有固定项默认保留（`keepUnlisted: true`）/ unlisted pins are kept by default |
| 自校验 Self-check | 写盘前验证往返一致；写盘后按结构复核 / round-trip and structural verification |
| 只移不删 Move, never delete | 清理失效快捷方式时是移动到备份目录 / cleanup moves files into a backup folder |

风险与恢复步骤见 [`references/pitfalls.md`](references/pitfalls.md)（含"开始菜单坏了怎么办"）。
Risks and recovery: [`references/pitfalls.md`](references/pitfalls.md).

---

## 自测 / Self-test

```powershell
node test\selftest.mjs
```

```
18 passed, 0 failed
```

包含 16 项离线逻辑检查 + 2 项对本机真实 `start2.bin` 的**只读**校验（不写入）。
16 offline logic checks + 2 **read-only** checks against the live `start2.bin`. Nothing is written.

---

## 引用与致谢 / References and credits

`start2.bin` 的格式规范来自公开逆向资料，**不是本项目原创**；本项目是独立实现 + 实测复核，
并修正了来源资料中的一处 MAGIC 字节序错误、补充了来源未提及的"写后字节必然不等"行为。
完整出处、逐条对应关系、以及"调研过但未采用"的资料清单，见 **[`REFERENCES.md`](REFERENCES.md)**。

The `start2.bin` format spec comes from public reverse-engineering write-ups and is **not original work of this
project**. This project is an independent implementation with empirical re-verification. Full provenance:
**[`REFERENCES.md`](REFERENCES.md)**.

本项目与上述任何作者、项目或 Microsoft **无隶属或背书关系**。
Not affiliated with or endorsed by any of the above authors, projects, or Microsoft.

---

## 隐私 / Privacy

- 本工具**不联网**，不包含任何遥测、上报或分析代码。
  **No network access**, no telemetry, no analytics.
- 仓库中**不含**任何用户数据：没有真实用户名、机器名、绝对用户路径、已安装软件清单或账号信息。
  The repository contains **no user data**: no real usernames, machine names, absolute user paths, installed-software
  lists, or account identifiers. Examples use generic placeholders.
- 所有运行时产物（备份、快照、扫描结果）默认写在项目的 `backup/` 目录下，已在 `.gitignore` 中排除。
  All runtime artefacts (snapshots, scans) land in `backup/` and are git-ignored.
- 本工具只读取你自己的 `start2.bin` 和你自己的应用清单，处理结果只写回你自己的机器。
  It reads only your own `start2.bin` and app inventory, and writes back only to your own machine.

---

## 许可证 / License

[MIT](LICENSE) © 2025 startmenu-pinned-organizer contributors

---

## 免责声明 / Disclaimer

改写 `start2.bin` 属于**非微软支持**的逆向操作。本工具已在特定 Windows build 上实测通过，
并内置备份与回滚，但**仍请自行承担风险**，重要环境下请先完整备份。
Rewriting `start2.bin` is unsupported by Microsoft. This tool was verified on a specific Windows build and ships
with backup/rollback, but **use at your own risk**.
