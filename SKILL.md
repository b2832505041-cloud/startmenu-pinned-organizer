---
name: startmenu-pinned-organizer
description: 给 Windows 11 开始菜单「已固定」区域分类整理——把固定项按类别收进文件夹、取消固定而不卸载、清理失效快捷方式，通过安全改写 start2.bin 落地且全程可回滚。当用户说"给开始菜单分类/整理开始菜单/把已固定的软件归类/取消固定某个软件/开始菜单太乱"时使用。Classify the Windows 11 Start menu pinned area into folders, unpin without uninstalling, and clean dead shortcuts by safely rewriting start2.bin — with backup and rollback. Use when the user says "organize my Start menu", "group my pinned apps", "unpin this app", or "my Start menu is a mess".
---

# 开始菜单固定区分类整理 / Start menu pinned-area organizer

改写 Windows 11 开始菜单固定区的权威数据文件 `start2.bin`，把已固定的应用按类别收进文件夹。
Rewrites `start2.bin` — the authoritative data file behind the Windows 11 pinned area — to group pinned apps into folders.

## 何时使用 / When to use

- "给开始菜单的已固定区域分类" / "把开始菜单整理一下" / "开始菜单太乱了"
- "取消固定某个软件，但别卸载" / "unpin this app but keep it installed"
- "开始菜单里有失效的快捷方式" / dead or duplicate tiles in the pinned area
- "organize my Start menu" / "group my pinned apps" / "my pinned area is a mess"

**不适用 / Not applicable**：Windows 10（用的是 `LayoutModification.xml` 机制，本技能不处理）。
Windows 10 uses a different mechanism and is out of scope.

## 铁律 / Non-negotiables

1. **先备份再写入。** `apply` / `restore` / `unpin` 都会自动备份，但工作开始前手动 `backup` 一次。
   **Back up before writing.** The commands snapshot automatically; still take one manually up front.
2. **绝不臆造文件头。** 前 32 字节从原文件复制，不自己填。
   **Never invent header bytes.** Copy the first 32 bytes from the existing file.
3. **写入前必须停掉 `StartMenuExperienceHost.exe`**，否则会被它回写覆盖。
   **Stop `StartMenuExperienceHost.exe` before writing**, or it flushes a stale layout over yours.
4. **保留未知字段。** 明文 JSON 里除 `pinnedList` 外的键必须原样写回。
   **Preserve unknown keys.** Everything besides `pinnedList` must be written back verbatim.
5. **默认不丢东西。** 方案里没提到的现有固定项默认保留（`keepUnlisted: true`）。
   **Don't lose pins by default.** Existing pins absent from the plan are kept unless explicitly dropped.

## 前置条件 / Requirements

- Windows 11，Node.js ≥ 18 / Windows 11 with Node.js 18+
- 无需管理员权限（`start2.bin` 属于当前用户）/ No admin rights needed

## 流程 / Workflow

### 0. 定位与备份 / Locate and back up

```powershell
node src\cli.mjs backup      # 备份 start2.bin / snapshot the live file
node src\cli.mjs dump        # 只读：当前固定区布局 / read-only: current layout
node src\cli.mjs apps        # 只读：全部可启动应用（分类候选池）/ candidate pool
```

`dump` 输出已按文件夹分层，并把内部 id 翻译成可读名称。
`dump` prints the tree and translates internal ids into readable names.

### 1. 写分类方案 / Write the plan

`plan.json`（示例见 `examples/plan.example.json`）：

```json
{
  "standalone": ["文件资源管理器", "设置"],
  "groups": [
    { "name": "浏览器", "items": ["Google Chrome", "Microsoft Edge"] },
    { "name": "开发工具", "items": ["Windows Terminal", { "appId": "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App" }] }
  ],
  "exclude": ["^Uninstall", "^卸载"],
  "keepUnlisted": true
}
```

成员可以写**显示名**，也可以写 `{ "appId": "..." }` 精确指定（同名应用多时必用）。
Members may be display names or `{ "appId": "..." }` (required when display names collide).

### 2. 预览（只读，必须做）/ Preview (read-only, mandatory)

```powershell
node src\cli.mjs plan -c plan.json
```

**重点看"未匹配的条目"** —— 名字打错只会出现在那里，不会阻止后续写入。
**Check the "unmatched entries" section** — typos show up only there and do not block `apply`.

### 3. 落地 / Apply

```powershell
node src\cli.mjs apply -c plan.json --yes
```

内部顺序：重建布局 → 自校验（重新解密必须与预期明文逐字节一致）→ 自动备份 → 杀 `StartMenuExperienceHost` → 写入 → 等它重启。
Internally: rebuild → self-check (re-decrypt must equal the intended plaintext) → snapshot → kill the host → write → wait for restart.

不加 `--yes` 就是一次带完整校验的预览，不会碰系统。
Without `--yes` it is a fully validated preview that touches nothing.

### 4. 确认 / Verify

打开一次开始菜单。没刷新就 `/` then, if stale:

```powershell
Stop-Process -Name explorer -Force
```

### 5. 不满意就回滚 / Roll back if unhappy

```powershell
node src\cli.mjs restore .\backup\start2-<时间戳>.bin --yes
```

## 其他能力 / Other capabilities

| 需求 | 命令 |
|---|---|
| 取消固定但**不卸载** / unpin without uninstalling | `node src\cli.mjs unpin "计算器" --yes` |
| 扫描失效快捷方式（只读）/ scan dead shortcuts | `node src\cli.mjs shortcuts` |
| 把失效快捷方式**移走**（不删除）/ move dead shortcuts away | `node src\cli.mjs clean-shortcuts --yes` |

## 关键概念 / Key concepts

- **固定区 ≠ 快捷方式目录。** `…\Start Menu\Programs` 管的是「所有应用」列表；删快捷方式不会取消固定。
  **The pinned area is not the shortcuts folder.** Those folders feed *All apps*; deleting shortcuts does not unpin.
- **`W~` vs `P~`**：`W~` 是 Win32（exe 路径、经典 AppID、`steam://` URI），`P~` 是打包应用 AUMID（含 `!`）。写错会得到空白/无响应的图标。
  Wrong prefix → blank or dead tile.
- **文件夹**是 `pinnedList` 里 `pinType: 2` 的项，`items` 是成员；`pinnedList` 的顺序就是显示顺序。
  A folder is a `pinType: 2` entry; order in `pinnedList` is display order.

## 深入文档 / Deeper references

| 文件 | 内容 |
|---|---|
| [`REFERENCES.md`](REFERENCES.md) | **来源与致谢**：格式规范的公开出处、本项目新增/修正的内容 / provenance and credits |
| [`references/start2-format.md`](references/start2-format.md) | 容器字节结构、MT19937+AES 密钥派生、明文 schema / binary layout, key derivation, plaintext schema |
| [`references/workflow.md`](references/workflow.md) | 从备份到回滚的完整命令流程 / full command flow |
| [`references/pitfalls.md`](references/pitfalls.md) | 踩坑清单与开始菜单损坏时的恢复步骤 / pitfalls and recovery |
| [`examples/plan.example.json`](examples/plan.example.json) | 可直接改用的分类方案模板 / plan template |

## 自检 / Self-check

```powershell
node test\selftest.mjs
```

18 项离线检查（编解码往返、方案构建、以及对本机 `start2.bin` 的**只读**往返校验）。
18 offline checks (codec round-trip, plan builder, plus a **read-only** round-trip against the live file).
