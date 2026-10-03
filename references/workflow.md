# 完整流程 / Full workflow

从零开始把开始菜单固定区整理成分类文件夹的完整步骤。
End-to-end steps to turn the pinned area into classified folders.

> 全程只读命令都不需要 `--yes`。任何会改动系统的命令都必须显式加 `--yes`。
> Read-only commands never need `--yes`. Anything that modifies the system requires an explicit `--yes`.

---

## 步骤 0 · 环境 / Step 0 — Requirements

- Windows 11（开始菜单固定区为 `start2.bin` 机制）/ Windows 11
- Node.js ≥ 18 / Node.js 18 or newer

```powershell
node src\cli.mjs help
```

---

## 步骤 1 · 先备份 / Step 1 — Back up first

```powershell
node src\cli.mjs backup
```

输出示例 / Sample output:

```
已备份 / backup saved: ...\backup\start2-20250101-120000.bin
来源 / source: %LOCALAPPDATA%\Packages\Microsoft.Windows.StartMenuExperienceHost_...\LocalState\start2.bin (37740 bytes)
```

**这一步不做任何修改，随时可以跳过重来。但不要跳过它。**
This changes nothing and can be repeated freely — but do not skip it.

---

## 步骤 2 · 读现状 / Step 2 — Read the current state

```powershell
node src\cli.mjs dump
```

会打印当前所有固定项，按"文件夹 / 独立项"分层展示，并把内部 id 翻译成可读名称（名称来自 `Get-StartApps`）。
Prints every current pin, folder by folder, translating internal ids into readable names.

需要机器可读时 / For machine-readable output:

```powershell
node src\cli.mjs dump --json > layout-now.json
```

要列出**所有可启动应用**（分类时的候选池）/ List **all launchable apps** (the candidate pool):

```powershell
node src\cli.mjs apps
node src\cli.mjs apps --json > apps.json
```

---

## 步骤 3 · 写分类方案 / Step 3 — Write the classification plan

新建 `plan.json`。三种写法都支持：

```json
{
  "standalone": ["文件资源管理器", "设置", "记事本", "计算器"],
  "groups": [
    { "name": "浏览器",   "items": ["Google Chrome", "Microsoft Edge"] },
    { "name": "开发工具", "items": ["Windows PowerShell", "命令提示符", "Node.js"] },
    { "name": "影音媒体", "items": [{ "appId": "Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic" }] }
  ],
  "exclude": ["^Uninstall", "^卸载", "官网$", "^Website$"],
  "keepUnlisted": true
}
```

| 字段 | 作用 |
|---|---|
| `standalone` | 固定在文件夹**外面**的项 / pins that stay outside any folder |
| `groups[].name` | 文件夹显示名 / folder display name |
| `groups[].items` | 成员，写**显示名**或完整 AppID 都可以 / members, by display name or raw AppID |
| `exclude` | 正则，按显示名过滤，命中者不会被固定 / regexes applied to display names |
| `keepUnlisted` | 默认 `true`：方案里没写的现有固定项**保留**（追加到末尾）。设为 `false` 才会丢弃 |

匹配规则 / Matching rules (first hit wins):

1. `W~`/`P~` 开头 → 直接当 id / used as-is
2. 含 `\` 或 `.exe|.lnk|.url|.bat` 结尾 → 当文件路径 / treated as a path
3. 含 `!` → 当 AUMID / treated as an AUMID
4. 其余 → 与 `Get-StartApps` 的**显示名精确匹配**（大小写不敏感回退）

---

## 步骤 4 · 预览（只读）/ Step 4 — Preview (read-only)

```powershell
node src\cli.mjs plan -c plan.json
```

输出包含三块关键信息 / three key sections:

- **新布局预览** — 文件夹与成员、每组的数量 / the resulting tree
- **未匹配的条目** — 名字写错了会列在这里，不会静默漏掉 / typos surface here instead of vanishing
- **将被移除** — 仅当 `keepUnlisted: false` 时才有内容 / only when `keepUnlisted: false`

这一条命令不会写入任何东西。反复调整 `plan.json` 直到预览符合预期。
This command writes nothing. Iterate on `plan.json` until the preview is right.

---

## 步骤 5 · 落地 / Step 5 — Apply

```powershell
node src\cli.mjs apply -c plan.json --yes
```

`apply` 会依次 / `apply` performs, in order:

1. 重新构建新布局 / rebuild the new layout
2. **自校验**：新文件解密回来必须与预期明文逐字节一致，否则中止 / self-check: decrypt must equal the intended plaintext, else abort
3. **自动备份**当前 `start2.bin` / snapshot the current file
4. 结束 `StartMenuExperienceHost.exe`，等待 1.5 秒 / stop the host, wait 1.5 s
5. 写入新文件 / write the new file
6. 等待约 4 秒，报告该进程是否已重新运行 / wait ~4 s and report whether the host came back

不加 `--yes` 时第 3–6 步不会发生，等同于一次带完整校验的预览。
Without `--yes`, steps 3–6 never run; it behaves as a fully validated preview.

### 生效 / Making it visible

一般情况下开始菜单下次打开时即为新布局。若没刷新 / Usually the next Start-menu open shows the new layout. If it looks stale:

- 按 `Win` 键打开再关闭一次 / open and close the Start menu once
- 仍未刷新则重启资源管理器 / restart Explorer:
  ```powershell
  Stop-Process -Name explorer -Force
  ```

---

## 步骤 6 · 回滚 / Step 6 — Roll back

```powershell
node src\cli.mjs backup          # 看看有哪些快照 / see available snapshots
node src\cli.mjs restore .\backup\start2-20250101-120000.bin --yes
```

`restore` 会先验证快照能被解密，再备份当前状态，然后才写入。
`restore` validates that the snapshot decrypts, snapshots the current state, and only then writes.

---

## 附 · 取消固定但不卸载 / Appendix — Unpin without uninstalling

```powershell
node src\cli.mjs unpin "计算器" "记事本" --yes
```

只从 `pinnedList` 中移除条目；**应用本体、快捷方式、注册表都不动**。
Removes entries from `pinnedList` only. The application, its shortcuts, and the registry are untouched.

## 附 · 清理失效快捷方式 / Appendix — Dead shortcut cleanup

```powershell
node src\cli.mjs shortcuts                 # 只读扫描 / read-only scan
node src\cli.mjs clean-shortcuts --yes     # 移走（不是删除）/ move away (never delete)
```

`clean-shortcuts` 把目标已不存在的 `.lnk`/`.url` **移动**到 `backup\startmenu-shortcuts-<时间戳>\`，
保持原有的相对目录结构，然后清理因此变空的目录。全程没有删除操作。
`clean-shortcuts` **moves** `.lnk`/`.url` files whose target no longer exists into a timestamped backup folder,
preserving the relative directory structure, then prunes directories that became empty. Nothing is deleted.

---

## 典型一次完整会话 / A typical session

```powershell
node src\cli.mjs backup
node src\cli.mjs dump
node src\cli.mjs apps --json > apps.json     # 挑选分类时参考
# 编辑 plan.json ...
node src\cli.mjs plan -c plan.json           # 反复确认
node src\cli.mjs apply -c plan.json --yes
# 打开开始菜单确认；不满意就 restore
```
