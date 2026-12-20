// TUI/src/app/adapter/host-config.ts — settings 只读展示与 config-editor 条目配置适配
//
// 旧代 `dsh-panels.ts:428-506` 的 `readSettings` / `configEntries` / `editConfigEntry` 移植：
// 结构面宽松读取宿主 `settings` 与 `configEditor` 服务，一律不 import 宿主包。

import type {
  ConfigEditorLike,
  ConfigEntrySummary,
  SettingsLike,
} from "./types.ts";
import { formatSettingValue } from "./session-records.ts";

/** 读取全部设置（`settings.describe()` 枚举 ns + 当前值，`ns：value` 每行；secret 脱敏）。
 *  服务缺失或读取失败 → undefined。 */
export async function readSettings(
  service: unknown,
): Promise<string | undefined> {
  if (service === null || typeof service !== "object") return undefined;
  const svc = service as SettingsLike;
  if (typeof svc.describe !== "function") return undefined;
  try {
    const descs = svc.describe() ?? [];
    if (descs.length === 0) return "（无设置项）";
    return descs
      .map((d) => {
        const ns = d["ns"];
        const hasSecret =
          Array.isArray(d["secrets"]) && d["secrets"].length > 0;
        const valueText = hasSecret
          ? "<redacted>"
          : formatSettingValue(d["value"]);
        return ns !== undefined && ns !== ""
          ? `${String(ns)}：${valueText}`
          : valueText;
      })
      .join("\n");
  } catch {
    return undefined;
  }
}

/** 列出 config-editor 的可编辑条目（`configuration()` → 纯数据快照）；服务缺失 /
 *  形状不符 / 读取抛错 → undefined。 */
export async function configEntries(
  service: unknown,
): Promise<readonly ConfigEntrySummary[] | undefined> {
  if (service === null || typeof service !== "object") return undefined;
  const svc = service as ConfigEditorLike;
  if (typeof svc.configuration !== "function") return undefined;
  try {
    const rows = svc.configuration() ?? [];
    const out: ConfigEntrySummary[] = [];
    for (const row of rows) {
      const id = row?.entry?.options?.id;
      if (typeof id !== "string" || id === "") continue;
      const name = row.entry.options?.name;
      out.push({
        id,
        name: typeof name === "string" ? name : "",
        inherited: row.inherited ?? {},
        override: row.override ?? {},
      });
    }
    return out;
  } catch {
    return undefined;
  }
}

/** 按 id 重新解析当前 Entry 再调 `configEditor.edit()`：不缓存 Loader 对象（HMR 重载后
 *  旧 Entry 即失效，宿主会以「entry is no longer available」拒绝）。落盘目标由宿主决定：
 *  一般写 profile patch，条目被 home patch 覆盖时写 home patch。服务缺失 → reject 中文
 *  提示；宿主拒绝 → reject 原样文案（上层统一加「编辑失败：」前缀）。 */
export async function editConfigEntry(
  service: unknown,
  id: string,
  change: (
    current: Record<string, unknown>,
    inherited: Record<string, unknown>,
  ) => Record<string, unknown>,
): Promise<void> {
  if (service === null || typeof service !== "object") {
    throw new Error(
      "config-editor 未挂载（profile 未装该插件），条目配置不可编辑",
    );
  }
  const svc = service as ConfigEditorLike;
  if (typeof svc.edit !== "function" || typeof svc.entries !== "function") {
    throw new Error(
      "config-editor 未挂载（profile 未装该插件），条目配置不可编辑",
    );
  }
  const entry = (svc.entries() ?? []).find(
    (candidate) => candidate?.options?.id === id,
  );
  if (entry === undefined) {
    throw new Error(`条目 ${id} 不在可编辑集合内（不存在或无法唯一定位）`);
  }
  await svc.edit(entry, change);
}
