# 踩坑与风险 / Pitfalls and risks

按"最容易踩"排序。每条都给出了规避方式。
Ordered by how easy it is to get wrong. Each entry includes the mitigation.

---

## 头号陷阱 / The number one trap

### 用「文件字节是否等于我写入的内容」判断成功 → 必然误判

`StartMenuExperienceHost.exe` **加载文件后会立刻把它重新序列化**：换一个新的 FILETIME（因此换密钥、换填充、换密文长度），
内容不变但字节完全不同。实测中写入 40140 字节、回读 40492 字节，但解密后的 `pinnedList` 完全正确。

`StartMenuExperienceHost.exe` **re-serialises the file as soon as it loads it** — new FILETIME, therefore new key,
new padding, new ciphertext length. Same content, different bytes. Observed: wrote 40140 B, read back 40492 B,
yet the decrypted `pinnedList` was exactly right.

**最危险的后果**：如果你据"字节不等"判定写入失败并**回滚**，你会把一份已经生效、完全正确的布局退回去。
Worst case: judging by byte inequality and rolling back **undoes a perfectly good layout**.

→ 判定成功只能靠 **读回 → 解密 → 断言 `pinnedList` 形状**。本技能的 `apply` / `unpin` 就是这么做的：
  它比对的是"预期固定项的 id 集合"是否全部出现在回读结果里，而不是字节。
→ Verify by **read back → decrypt → assert the shape of `pinnedList`**. `apply`/`unpin` compare the *set of expected
  pin ids* against the read-back result — never raw bytes.

---

## 致命级 / Critical

### 1. 在 `StartMenuExperienceHost.exe` 运行时写入

它把布局放在内存里，退出时**回写** `start2.bin`。运行中写入 = 被覆盖 = "改了没生效，过一会儿又变回去"。
It caches the layout in memory and flushes it back on exit. Writing while it runs gets clobbered — the change appears to silently revert.

→ 先 `taskkill /IM StartMenuExperienceHost.exe /F`，等 1–2 秒再写，写完等约 4 秒让它重启。本技能的 `apply` 已内置。
→ Stop the host first, wait, write, then wait for it to come back. `apply` does this for you.

### 2. 改完立刻关机 / 注销

刚写完、`StartMenuExperienceHost` 还没重启完成时关机或注销，可能触发旧布局回写。
Shutting down or signing out before the host has restarted can flush a stale layout back.

→ 写完等 4 秒以上，并打开一次开始菜单确认看到新布局，然后再关机。
→ Wait a few seconds, open the Start menu once to confirm, then shut down.

### 3. 臆造 `magic` / `header const`

文件前 32 字节含义未确认。自己填零或换成别的值，Windows 可能直接判定文件损坏，开始菜单固定区变空。
The first 32 bytes are not understood. Inventing them can make Windows treat the file as corrupt and blank the pinned area.

→ **永远从原文件复制**这两个字段。本技能的实现就是这样做的。
→ **Always copy these fields from the existing file.** This implementation does exactly that.

### 4. 丢掉未知的顶层键

明文 JSON 里除了 `pinnedList` 还有别的东西。只写 `{"pinnedList": ...}` 会丢状态。
The plaintext JSON has keys besides `pinnedList`. Writing only `pinnedList` loses state.

→ 读出来的对象整体改、整体写；只替换 `pinnedList`。本技能就是这么做的。
→ Mutate the parsed object and write it back whole, replacing only `pinnedList`.

### 5. 没有备份

→ 任何写入前先 `backup`。`apply` / `restore` / `unpin` 都会自动先备份一份，但**手动先备份一次**仍然值得。
→ Always snapshot first. `apply`/`restore`/`unpin` snapshot automatically, but a manual snapshot before you start costs nothing.

---

## 容易踩 / Easy to get wrong

### 6. 以为删快捷方式能取消固定

`%ProgramData%\Microsoft\Windows\Start Menu\Programs` 和 `%APPDATA%\...\Programs` 管的是**「所有应用」列表**。
删掉它们，固定区纹丝不动；反过来改 `start2.bin` 也不会影响「所有应用」。
Those folders feed the **All apps** list. Deleting them does not unpin anything, and editing `start2.bin` does not change All apps.

### 7. `P~` 与 `W~` 前缀混用

- `W~` → Win32：exe 路径、经典 AppID、`steam://` URI
- `P~` → 打包应用 AUMID（含 `!`）

前缀写错，固定项会变成空白图标或点击无反应。
A wrong prefix yields a blank tile or a tile that does nothing when clicked.

→ 本技能用 `toPinnedId()` 自动判定：含 `!` 走 `P~`，否则 `W~`。
→ `toPinnedId()` decides automatically: contains `!` → `P~`, otherwise `W~`.

### 8. 同名应用

`Get-StartApps` 里同名不同 AppID 很常见（同一软件的 32/64 位、不同通道、不同版本）。
按显示名匹配会**全部**命中，可能固定出一堆你只想要一个的东西。
Duplicate display names are common (32/64-bit builds, channels, versions). Name matching pins **all** of them.

→ 需要精确控制时，在 `plan.json` 里用 `{ "appId": "..." }` 写完整 AppID。先用 `apps --json` 查。
→ Use `{ "appId": "..." }` for exact control; look the value up with `apps --json`.

### 9. 显示名里有特殊字符

有些应用名用的是特殊 Unicode 冒号/空格（例如某些驱动面板）。肉眼看着一样的字符串其实不相等。
Some display names contain unusual Unicode punctuation; two visually identical strings may not compare equal.

→ 用 `apps --json` 复制 AppID，别手打名称。
→ Copy the AppID from `apps --json` instead of retyping the name.

### 10. 复用还是重建文件夹 id

文件夹 id 是 `{GUID}`。每次生成新 GUID，Windows 会把它当成一个新文件夹（位置、拖拽排序、展开状态等可能重置）。
A folder id is a `{GUID}`. Minting a new one makes Windows treat the folder as brand new.

→ 本技能对**同名**文件夹复用原有 id；只有新文件夹才生成新 GUID。
→ This skill reuses the existing id for same-named folders; only new folders get a fresh GUID.

### 11. 预览里没报错就以为万事大吉

`plan` 的"未匹配条目"才是关键输出。名字打错时它只会在那里列一行，不会阻止你 `apply`。
The "unmatched entries" section is the important part. A typo shows up there and does not block `apply`.

→ 每次 `apply` 前看一眼未匹配数是否为 0（或用 `--drop-unlisted` 之外仍保留未列出项，避免静默丢失）。
→ Check that the unmatched count is 0 before applying.

### 12. 覆盖文件的方式

目标文件可能被占用。用 `Copy-Item -Force` 覆盖可能失败或产生半截文件。
The target may be locked; `Copy-Item -Force` can fail or leave a partial file.

→ 用 `[IO.File]::WriteAllBytes($dst, $bytes)` 或 Node 的 `fs.writeFileSync` 一次性写入。本技能用后者。
→ Use a single whole-buffer write (`fs.writeFileSync` in this skill).

### 13. 改动量过大

一次性把上百个固定项重排成几十个文件夹，视觉上冲击很大，而且一旦不满意回滚也只是回到原点。
Reorganising hundreds of pins at once is jarring, and rolling back only returns you to the start.

→ 先 `plan` 看效果，分几次 `apply`（每次都会自动备份），逐步逼近。
→ Preview with `plan`, then apply in a few passes (each one snapshots first).

### 14. 云同步可能把布局冲回来

Windows 的「设置备份 / 记住我的首选项」会把开始菜单布局纳入同步（注册表 `settingsbackup` 下确实存在
`...@w-starttiledata;@per.startlayout` 键）。在登录或还原设置时，它**可能**用云端版本覆盖你本地的改动。

Windows *Settings Backup* syncs the Start layout (the `settingsbackup` registry keys exist). On sign-in or restore it
**may** overwrite your local change with the cloud copy.

→ 如果整理结果在下次登录后"自己变回去了"，先检查是否开启了设置备份。
→ If your layout reverts after signing in, check whether Settings Backup is enabled.

> ⚠️ 顺带提醒：那个注册表键的 `Data` 是一个十几 KB 的二进制 blob，**内含机器名与用户名等身份信息**。
> 不要为了"找校验值"去读取或采集它 —— 它不是 `start2.bin` 的校验和。
> That registry value is a large binary blob containing machine/user identifiers. It is **not** a checksum for
> `start2.bin` — do not collect it.

---

## 不要尝试的路线 / Dead ends (already ruled out)

### UI 自动化 / UI automation —— 已验证不可行

想用 UIA / 键鼠注入去"点"开始菜单里的项目来分类，是被实测否决的路线：

- `StartMenuExperienceHost.exe` 的**可见窗口数为 0**，UIA `FromHandle` 无从下手
- `Shell_TrayWnd` 里的 `StartButton` 存在，但**不支持 `InvokePattern`**（调用报"不支持的模式"）
- 归一化坐标 `mouse_event` 点击开始按钮**不会打开**开始菜单；`keybd_event` 对这个 shell UI 同样不生效
- 未声明 DPI 感知时，元素 `BoundingRectangle` 可能为空 → 坐标全变 `0 0`

在某个具体 build 上共 9 次尝试全部失败。**唯一可靠的数据通路就是直接读写 `start2.bin`。**
Nine attempts failed on the tested build. Directly reading/writing `start2.bin` is the only reliable path.

### 用「开始菜单目录」代替固定区 / Using the shortcuts folder instead

见上文第 6 条：那两个目录管的是「所有应用」列表，**不是**固定区。
See item 6 above: those folders feed *All apps*, not the pinned area.

### 读缓存文件当数据源 / Reading cache files as a data source

`TempState\StartUnifiedTileModelCache.dat` 里**能**扫出 `W~` / `P~` 标识串，但**没有顺序、没有分类、没有文件夹结构**，
只能当旁证，不能当真相。`LocalState\88000963` 是 JSON 但用途无关。
The cache file contains `W~`/`P~` identifiers but no ordering or folder structure — circumstantial only.

---

## 声明 / What this skill deliberately does not do

- **不卸载任何应用** / Never uninstalls anything
- **不改注册表** / Never touches the registry
- **不删除快捷方式** — `clean-shortcuts` 只做**移动**到备份目录 / Never deletes shortcuts; `clean-shortcuts` only moves them
- **不联网** — 纯本地文件读写 / No network access, purely local file I/O
- **不碰「所有应用」列表** / Never modifies the All apps list

## 出事了怎么办 / If the Start menu looks broken

按严重程度 / in order of severity:

1. **布局没变** → 重启资源管理器：`Stop-Process -Name explorer -Force`
2. **固定区空了 / 图标点不动** → 先恢复备份：
   ```powershell
   node src\cli.mjs restore .\backup\start2-<最近的时间戳>.bin --yes
   ```
   然后打开一次开始菜单 / then open the Start menu once
3. **开始菜单完全打不开** → 用文件管理器（或 `Win+R` → `cmd`）把备份复制回去：
   ```powershell
   copy /y "<备份路径>\start2-xxxx.bin" "%LOCALAPPDATA%\Packages\Microsoft.Windows.StartMenuExperienceHost_cw5n1h2txyewy\LocalState\start2.bin"
   ```
   然后注销一次 / then sign out and back in
4. **都失败** → 删掉 `start2.bin`，Windows 会重建一个**默认**固定区（会丢失你原有的固定项，所以这是最后手段）：
   ```powershell
   del "%LOCALAPPDATA%\Packages\Microsoft.Windows.StartMenuExperienceHost_cw5n1h2txyewy\LocalState\start2.bin"
   ```
