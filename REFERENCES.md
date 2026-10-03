# 引用与出处 / References and credits

本项目的文件格式知识来自以下公开资料。**格式规范不是本项目原创**，本项目做的是独立实现、实测复核与工程化。
The file-format knowledge below comes from public sources. **The format spec is not original work of this project** —
what this project adds is an independent implementation, empirical re-verification, and tooling.

---

## 1. 直接采用的技术来源 / Directly used sources

### 1.1 `start2.bin` 格式规范（主要来源）

| | |
|---|---|
| **标题** | *Start Menu's start2.bin File Format Explained* |
| **出处** | Reddit · r/Windows11 |
| **帖子 ID** | `1szspqx` |
| **链接** | https://www.reddit.com/r/Windows11/comments/1szspqx/ |
| **采用内容** | 容器偏移表、`MAGIC` / `HEADER_CONST`、`PROV_KEY_DW0` / `PROV_KEY_DW1` / `PAD_SEED_CONST` 常量、MT19937 双流密钥派生、`AlphaNumericKeyGenerator`、`AES-256-CBC-PKCS7` 方案、`file_size = total_payload_length + 0x2C` |

### 1.2 同一规范的另一份公开整理 / Same spec, independently written up

| | |
|---|---|
| **标题** | `docs/discoveries.md` |
| **作者** | Bartłomiej Mróz |
| **项目** | *AutoUnattend Windows install* |
| **链接** | https://git.pg.edu.pl/p829296/autounattend/-/blob/61f247ab26f50726d5cf96cd6ad88b102e4aa256/docs/discoveries.md |
| **采用内容** | 与 1.1 一致的反汇编级说明；本项目用它做**交叉验证**（两份资料互相印证的部分才写进 `references/start2-format.md`） |

### 1.3 微软官方 API 文档（用于排除错误路线）

| | |
|---|---|
| **接口** | `IStartMenuPinnedList`（Win32 Shell COM） |
| **链接** | https://microsoft.github.io/windows-docs-rs/doc/windows/Win32/UI/Shell/struct.IStartMenuPinnedList.html |
| **用途** | 确认该接口只能**固定 / 取消固定**单个项，**没有枚举**已固定项的能力 —— 因此枚举必须走 `start2.bin` 或 `Get-StartApps`（后者只给「所有应用」，不给固定状态） |

---

## 2. 本项目相对来源资料做了什么 / What this project changed or added

- **全部用 Node.js 独立实现**，没有复制任何来源项目的代码；`src/start2-core.mjs` 是从规范重新写的。
  Re-implemented independently in Node.js; no code was copied from the sources.
- **修正了来源资料的 MAGIC 字节序**：资料（1.1）把 `Data4` 写成 `6E DE 0B 81 00 9C 85 51`，
  实测磁盘字节为 `… 85 51 6E DE 0B 81 00 9C`。本项目**永远从原文件复制**这 32 字节，绕开该争议。
  Corrected the MAGIC `Data4` byte order; this project always copies the 32 header bytes from the live file.
- **实测复核**：对 6 份真实 `start2.bin` 逐字节验证偏移表、`file_size` 等式、填充预算恒为 512。
  6/6 successful decryptions with the documented layout.
- **发现并文档化了来源资料未提及的关键行为**：宿主进程加载后会**立即重新序列化**文件
  （换时间戳 / 填充 / 密文），因此**写入后回读的字节必然与写入内容不同**，判定成功必须比对解密后的结构，
  而不是比对字节。见 [`references/pitfalls.md`](pitfalls.md)。
  Documented the "read-back bytes never match" behaviour, which the sources do not cover.
- **填充区结论的修正**：资料称填充字节由 MT 流生成；实测 6/6 不匹配，而改用 MT 流生成填充的写入仍被接受
  → 只有长度分配被校验。见 [`references/start2-format.md`](start2-format.md)。
  Padding *contents* are not validated — only the split point.
- **工程化**：方案文件、预览/落地分离、自动备份、回滚、结构级自校验、离线测试。
  Plan files, preview/apply split, automatic snapshots, rollback, structural self-check, offline tests.

---

## 3. 调研阶段检索到、但**未采用**的相关资料 / Retrieved during research but **not** used

列出这些只为透明：本项目没有依赖它们的结论或代码。
Listed for transparency only — no conclusions or code were taken from them.

- **Raphire/Win11Debloat** — https://github.com/Raphire/Win11Debloat/wiki/Advanced-Features
  （走「开始布局策略 / LayoutModification.xml」路线的 Windows 精简工具，与直接改写 `start2.bin` 是不同机制）
- **Super User · Remove all pinned apps in Start menu using PowerShell** — https://superuser.com/questions/1765044/
- **Microsoft Q&A · Start Menu Layout on Windows 11 24H2** — https://learn.microsoft.com/en-sg/answers/questions/2262222/
- **Microsoft Q&A · pinned apps disappear after sign-out** — https://learn.microsoft.com/en-gb/answers/questions/5524489/
- **Spiceworks Community · customize the "Pinned Apps" list of the Windows 11 Start Layout** — https://community.spiceworks.com/t/how-can-i-customize-the-pinned-apps-list-of-the-windows-11-start-layout/1238453/11
- **CSDN 文库 · PinnedItem PowerShell 模块** — https://wenku.csdn.net/doc/5ef4a48mid

相关背景 / Background reading:

- **Mersenne Twister (MT19937)** — https://en.wikipedia.org/wiki/Mersenne_Twister

---

## 4. 免责声明 / Disclaimer

- 本项目与上述任何作者、项目、Microsoft 公司**均无隶属或背书关系**。
  Not affiliated with or endorsed by any of the above authors, projects, or Microsoft.
- 所有商标归各自所有者。/ All trademarks belong to their respective owners.
- 本方法基于逆向工程，不是微软公开支持的接口，Windows 更新后可能失效。
  Reverse-engineered and unsupported by Microsoft; a Windows update may break it.
