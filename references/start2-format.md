# start2.bin 文件格式 / The start2.bin file format

> 本文档描述的是**逆向所得**的观察结论，不是微软公开规范。Windows 功能更新可能改变格式。
> This describes **reverse-engineered** behaviour, not a published Microsoft spec. Windows feature updates may change it.
>
> **格式知识的出处 / Provenance**：规范来自公开逆向资料（Reddit r/Windows11 *"Start Menu's start2.bin File Format Explained"*
> 与 Bartłomiej Mróz 的 *AutoUnattend* `docs/discoveries.md`），**不是本项目原创**。本项目做的是独立实现与实测复核，
> 并修正了来源资料中的一处字节序错误。完整清单见 [`../REFERENCES.md`](../REFERENCES.md)。
> The spec comes from public reverse-engineering write-ups, **not from this project**. See [`../REFERENCES.md`](../REFERENCES.md).

## 1. 它是什么 / What it is

Windows 11 开始菜单「已固定」区域（pinned area）的**唯一权威数据源**是：

```
%LOCALAPPDATA%\Packages\Microsoft.Windows.StartMenuExperienceHost_cw5n1h2txyewy\LocalState\start2.bin
```

它不是快捷方式目录：

| 你可能以为的位置 / What you might expect | 实际作用 / What it actually does |
|---|---|
| `%ProgramData%\Microsoft\Windows\Start Menu\Programs` | 「所有应用」列表的快捷方式 / shortcuts for the **All apps** list |
| `%APPDATA%\Microsoft\Windows\Start Menu\Programs` | 当前用户的「所有应用」快捷方式 / per-user All apps shortcuts |
| **`LocalState\start2.bin`** | **已固定区域的布局 / the pinned-area layout (this file)** |

因此：**删快捷方式不会取消固定，改 start2.bin 才能改固定区。** 反之亦然。
Deleting shortcuts does **not** unpin anything; only start2.bin controls the pinned area — and vice versa.

## 2. 容器结构 / Container layout

文件由一段 44 字节头部 + 512 字节随机填充区（被密文切开）+ AES 密文组成。

```
偏移 Offset  长度 Size  字段 Field
0x00        16         magic            原样保留 / copied verbatim from the existing file
0x10        16         header const     原样保留 / copied verbatim
0x20         4         ftLow            FILETIME 低 32 位 / low 32 bits
0x24         4         ftHigh           FILETIME 高 32 位 / high 32 bits
0x28         4         totalLen         密文长度 + 0x200 / ciphertext length + 0x200
0x2C       prePad      随机填充 / random padding  (prePad = 0..511)
0x2C+prePad  ctLen     AES-256-CBC 密文 / ciphertext
...       余下         随机填充，填满 512 - prePad 字节 / remaining padding
```

推导关系 / Derived relations:

```
fileSize = 44 + totalLen
ctLen    = totalLen - 0x200
```

`magic` 与 `header const` 的含义未被逆向确认；不要臆造，**从原文件复制**。
The meaning of `magic` / `header const` is not confirmed; never invent them — **copy them from the existing file**.

## 3. 密钥派生 / Key derivation

密钥材料由 `ftLow`/`ftHigh` 通过 MT19937 生成，不含任何机器绑定的秘密。

```js
// 1) 对称密钥与 IV / symmetric key + IV
const symMt   = new MT19937((ftHigh ^ ftLow ^ 0x3B21D91E) >>> 0);
const keySeed = symMt.gen();
const keyLen  = 64 + uniformUint(symMt, 64);   // 64..127
const ivSeed  = symMt.gen();
const key     = alphaNumeric(keySeed, keyLen).subarray(0, 32);
const iv      = alphaNumeric(ivSeed, 16);

// 2) 填充 / padding
const padMt  = new MT19937((0x00AF4D97 ^ ftLow) >>> 0);
const prePad = padMt.gen() & 0x1FF;            // 0..511
const pad    = 512 bytes, each padMt.gen() & 0xFF
```

`alphaNumeric(seed, len)` 用标准 MT19937（同样的 twist/temper 参数），反复取 `gen()` 直到 `floor(v / 0x60) <= 0x2AAAAA9`，产出 `(v % 0x60) + 0x20`，即 `0x20..0x7F` 的可打印 ASCII。

`alphaNumeric(seed, len)` repeatedly draws MT19937 words until `floor(v / 0x60) <= 0x2AAAAA9`, emitting `(v % 0x60) + 0x20` — printable ASCII in `0x20..0x7F`.

`ftLow`/`ftHigh` 来自 `(unixMs + 11644473600000) * 10000`，即 .NET FILETIME。
`ftLow`/`ftHigh` come from `(unixMs + 11644473600000) * 10000` — a .NET FILETIME.

### 填充内容不被校验 / Padding bytes are not validated

实测中真实文件的填充字节**并不等于** MT 流（对 6 份真实文件逐字节比对，6/6 不匹配），
而用 MT 流重新生成填充的写入又**全部被 Windows 接受** —— 说明只有**长度分配**（`prePad`）有意义，字节内容随意。
本实现仍用 MT 流生成填充，只是为便于复现，不代表它被校验。

Across six real files, the padding bytes did **not** match the MT stream, yet writes that *did* use the MT stream were all
accepted by Windows. Only the split point (`prePad`) matters; the bytes themselves are not checked. This implementation
still fills them from the MT stream for reproducibility — not because it is required.

### 没有校验和字段 / There is no checksum field

容器里除了 44 字节头部就没有别的元数据了（`0x2C` 之后只有填充和密文）；
明文 JSON 里也**没有** `hash` / `crc` / `checksum` / `digest` / `signature` 之类的字段（已对真实明文做过正则扫描）。
真正"必须算对"的量只有三个：`ftLow`/`ftHigh`（同时是密钥种子）、`totalLen`、`prePad`。

Beyond the 44-byte header there is no metadata (only padding and ciphertext); the plaintext JSON contains no
`hash`/`crc`/`checksum`/`digest`/`signature` field. Only three derived values must be right: `ftLow`/`ftHigh`
(which double as key seeds), `totalLen`, and `prePad`.

## 4. 明文结构 / Plaintext structure

解密后是 UTF-8 JSON，**不是**二进制树：

```json
{
  "pinnedList": [
    { "id": "W~Microsoft.Windows.Explorer", "pinnedBy": 4 },
    {
      "id": "{8f1c9b3a-....}",     // 文件夹 id，带花括号的 GUID
      "pinnedBy": 4,
      "pinType": 2,                 // 2 = 文件夹 / folder
      "name": "浏览器",              // 文件夹显示名
      "items": [ { "id": "W~Chrome", "pinnedBy": 4 } ]
    }
  ],
  "...": "其他顶层键原样保留 / keep any other top-level keys untouched"
}
```

### id 前缀 / id prefixes

| 前缀 | 含义 | 例子 |
|---|---|---|
| `W~` | Win32 来源：exe 路径、经典 AppID、`steam://` URI | `W~Chrome`、`W~D:\App\x.exe`、`W~steam://rungameid/1551360` |
| `P~` | 打包应用（UWP/MSIX）的 AUMID，含 `!` | `P~Microsoft.WindowsNotepad_8wekyb3d8bbwe!App` |

`pinnedBy` 观察值为 `4`。改写已有项时**保留其原值**最安全；新项用 `4`。
`pinnedBy` was observed as `4`. Preserve the existing value when rewriting an existing pin; use `4` for new ones.

`pinnedList` 的**顺序就是固定区的显示顺序**；文件夹内的 `items` 顺序同理。
The order of `pinnedList` is the display order of the pinned area; likewise `items` inside a folder.

其他顶层键（例如尺寸/状态类字段）在观察中出现过但未逐一确认含义，**必须原样保留**。
Other top-level keys were observed but not individually confirmed; **always preserve them verbatim**.

## 5. 最小可复现实现 / Minimal reference implementation

```js
import fs from 'node:fs';
import { readLayout, buildLayout } from '../src/start2-core.mjs';

const file = defaultStart2Path();
const { json, magic, headerConst } = readLayout(file);   // 解密 / decrypt

json.pinnedList = [ /* 你的新布局 / your new layout */ ];

const { bin } = buildLayout(json, { magic, headerConst }); // 重新加密 / re-encrypt
// 只有在 StartMenuExperienceHost 停止后才写入 / only write after stopping the host
fs.writeFileSync(file, bin);
```

完整命令见 [`references/workflow.md`](workflow.md)。
See [`references/workflow.md`](workflow.md) for the full command flow.

## 6. 为什么必须先停掉 StartMenuExperienceHost

`StartMenuExperienceHost.exe` 会在内存中持有这份布局，并在退出/刷新时**回写** `start2.bin`。
如果你在它运行时写入，你的改动会被它随后的回写覆盖，表现为"改了但没生效/过一会儿又变回去"。

`StartMenuExperienceHost.exe` holds the layout in memory and flushes it back on exit/refresh.
Writing while it runs gets overwritten by that flush — which looks like "the change silently reverted".

正确顺序 / Correct order: 结束进程 → 等 1–2 秒 → 写入 → 等它自动重启（约 4 秒）。
Stop the process → wait 1–2 s → write → let Windows restart it (~4 s).

## 7. 兼容性与风险 / Compatibility and risk

- 仅适用于 Windows 11 的开始菜单（Windows 10 的 `LayoutModification.xml` 机制不同，本技能不适用）。
  Windows 11 only. Windows 10 uses a different `LayoutModification.xml` mechanism — out of scope.
- 格式不是公开 API，属于逆向结果；重大更新后可能失效。失效时应能检测出来：解密会抛异常。
  Not a public API. A major update can break it; the failure is detectable because decryption throws.
- **务必先备份**。本技能的 `apply` 会在写入前自动备份。
  **Always back up.** This skill's `apply` snapshots automatically before writing.
