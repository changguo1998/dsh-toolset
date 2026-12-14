# c-sync：`lived-sessions` 输出改按显示宽度对齐

条目（接取时同题）：c-sync：`/lived-sessions` 三列在长会话 id 与宽字符别名下错位。

## 1. 背景与判据

- 现状：`renderLivedSessions` 用制表符 `\t` 分隔「别名 / 会话 id / 状态」三列。
- 根因：TUI 渲染命令输出时把 `\t` 固定展开成 4 空格（`TUI/src/app/layout/markdown.ts` 的 `expandCodeTabs`），终端 tab stop 不参与，列宽随前一列内容长度变化；长会话 id（`tui-mxkl8eme-nxih8lkb`）与宽字符别名一出现，后两列即错位。
- 期望：三列按**显示宽度**左对齐，宽字符（CJK / 全角）按 2 计宽，末列不补尾空格。
- 判据（机械）：回执正文匹配 `/^alias +session +state$/m` 与 `/^<别名> +<会话 id> +online$/m`；列间恒为两个空格；宽字符别名行的第三列显示起点与其它行一致。

## 2. 计划改动文件清单

1. `c-sync/src/command.ts`：`renderLivedSessions` 改产出二维行，新增 `alignColumns` / `displayWidth` / `isWide`，`COLUMN_GAP = 2`。
2. `c-sync/tests/command-result.test.ts`：表头与别名行断言由制表符改空格正则。
3. `c-sync/tests/service.test.ts`：命令回调文本断言同上。

## 3. 执行记录

| 编号 | 改动                                                                                                                                                                                        | 结论                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 1    | `renderLivedSessions` 不再拼 `\t`，改为先收集表头与数据行，再交 `alignColumns` 补齐成三列                                                                                                   | 回执仍是单个 `text` 字段，形状不变 |
| 2    | `alignColumns` 逐列取最大显示宽度、列间留 `COLUMN_GAP` 个空格、末列原样（不做 `trimEnd` 之外的裁剪）；`displayWidth` 跳过控制字符                                                           | 末列不产生尾空格                   |
| 3    | `isWide` 覆盖 East Asian Wide / Fullwidth 主要区间（0x1100–0x115F、0x2E80–0xA4CF、0xAC00–0xD7A3、0xF900–0xFAFF、0xFE30–0xFE4F、0xFF00–0xFF60、0xFFE0–0xFFE6），与 TUI 的 `charWidth` 同口径 | 中性别名行与纯 ASCII 行右边界对齐  |
| 4    | 两份用例的断言由 `\t` 改为 `/^alias +session +state$/m` 与 `/^… +… +online$/m`                                                                                                              | c-sync 74 例全过                   |

## 4. 验收

```sh
pnpm -C c-sync run test    # 74 例全过
pnpm run check             # 21 包 OK
pnpm run check:docs        # 通过
```

真机确认（2026-12-14，用户复核）：安装副本 `~/.dsh/profiles/fff/node_modules/@dsh-toolset/c-sync/dist/src/command.js`（mtime 15:10）已含 `alignColumns` 与 `COLUMN_GAP`，用户执行 `/lived-sessions` 后判定「lived-sessions 没有问题」。

可运行检查样例（显示宽度复算，宽字符按 2 计）：

```sh
node --experimental-transform-types --input-type=module -e '
const { renderLivedSessions } = await import("./c-sync/src/command.ts");
const out = renderLivedSessions(
  [
    { alias: "阿甲", sessionId: "tui-abcdefgh-12345678", online: true },
    { alias: "tui-beat", sessionId: "sub-1", online: false },
  ],
  [{ key: "sess-x", holders: [{ owner: "tui-calm" }] }],
);
console.log(out);
const width = (s) => [...s].reduce((w, ch) => w + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1), 0);
for (const line of out.split("\n")) {
  const cells = line.split(/ +/);
  console.log(JSON.stringify(cells[0]), "→ 列 3 显示起点", width(line.slice(0, line.lastIndexOf(cells[2]))) + 1);
}'
```

实测输出：

```text
alias     session                state
阿甲      tui-abcdefgh-12345678  online
tui-beat  sub-1                  offline
tui-calm  sess-x                 online
--- 第三列起始的显示宽度（各行应相同）---
"alias" → 列 3 显示起点 34
"阿甲" → 列 3 显示起点 34
"tui-beat" → 列 3 显示起点 34
"tui-calm" → 列 3 显示起点 34
```

四行第三列显示起点均为 34，宽字符别名（`阿甲`，显示宽 4）与纯 ASCII 别名（`tui-beat`，显示宽 8）右边界对齐；旧实现用 `\t` 时该行会整体左移两格。
