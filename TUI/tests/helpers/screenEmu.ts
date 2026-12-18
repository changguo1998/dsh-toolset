// TUI/tests/helpers/screenEmu.ts — 测试侧极简终端模拟器
//
// 只实现渲染层用到的控制序列（CSI H/K/J、CR、LF、SGR 与私有模式忽略），
// 用于把 Screen/Renderer 写出的报文还原成「屏幕单元格」，断言**屏幕上实际留下的
// 字形**与当前帧一致——帧正确但屏幕残留（增量重写漏擦）这类问题只能在这一层发现。

import { displayWidth } from "../../src/app/layout.ts";

export class ScreenEmu {
  public cols: number;
  public rows: number;
  /** 屏幕单元格（按显示列索引；宽字符第二格为 ""） */
  private cells: string[][];
  private row = 0;
  private col = 0;
  private pendingWrap = false;
  /** 触底滚屏次数（`scroll: true` 时统计；能发现「帧比终端高」把整屏顶掉一行） */
  scrollCount = 0;
  /** `scroll: true` = 按真实 VT 语义处理触底换行/自动换行（整屏上滚一格）。
   *  缺省 false 保留旧行为（底行钳位），既有断言不受影响。 */
  private opts: { scroll?: boolean };

  constructor(cols: number, rows: number, opts: { scroll?: boolean } = {}) {
    this.cols = cols;
    this.rows = rows;
    this.opts = opts;
    this.cells = Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => " "),
    );
  }

  /** 下移一行；到末行则按需滚屏（`scroll` 关时钳位，与旧行为一致） */
  private nextRow(): void {
    if (this.row < this.rows - 1) {
      this.row++;
      return;
    }
    if (this.opts.scroll !== true) return; // 旧行为：底行钳位
    this.cells.shift();
    this.cells.push(Array.from({ length: this.cols }, () => " "));
    this.scrollCount++;
  }

  /** 喂入渲染层输出报文（逐**码点**解析 CSI / 文本）——
   *  星平面字符（如 Nerd Font plane-15 图标 U+F0000+）是**一个**字符、宽 1 列，
   *  必须整体取码点；按 UTF-16 单元逐个处理会把代理对当两格，整行多出列数而假性折行。 */
  feed(s: string): void {
    let i = 0;
    while (i < s.length) {
      const ch = String.fromCodePoint(s.codePointAt(i)!);
      const step = ch.length; // 1（BMP）或 2（代理对）个 UTF-16 单元
      if (ch === "\x1b") {
        const m = /^\x1b\[([0-9;?]*)([A-Za-z~])/.exec(s.slice(i));
        if (m) {
          const [, params = "", cmd = ""] = m;
          if (cmd === "H") {
            const [r, c] = params.split(";");
            // 真实终端把越界行/列**钳制**在屏幕内（不滚屏）：定位到屏外时只是
            // 停在最后一行/最后一列，故「渲染器认为的尺寸 > 实际终端」不会滚屏
            this.row = Math.min(this.rows - 1, Math.max(0, Number(r ?? 1) - 1));
            this.col = Math.min(this.cols - 1, Math.max(0, Number(c ?? 1) - 1));
            this.pendingWrap = false;
          } else if (cmd === "K") {
            // 0K：从当前光标列擦到行尾（不清光标左侧，与终端一致）
            this.clearRow(this.row, this.col);
          } else if (cmd === "J") {
            // 2J：整屏擦除；0J/J：从光标擦到屏尾
            const from = params === "2" ? 0 : this.row;
            for (let r = from; r < this.rows; r++) {
              this.clearRow(r, r === this.row ? this.col : 0);
            }
          }
          i += m[0].length;
          continue;
        }
        i += step; // 其余转义（SGR/私有模式）忽略
        continue;
      }
      if (ch === "\r") {
        this.col = 0;
        this.pendingWrap = false;
        i += step;
        continue;
      }
      if (ch === "\n") {
        this.nextRow();
        i += step;
        continue;
      }
      if (ch >= " ") {
        const w = displayWidth(ch);
        if (this.pendingWrap || this.col + w > this.cols) {
          this.nextRow();
          this.col = 0;
          this.pendingWrap = false;
        }
        this.cells[this.row]![this.col] = ch;
        for (let k = 1; k < w; k++) this.cells[this.row]![this.col + k] = "";
        this.col += w;
        if (this.col >= this.cols) {
          this.col = this.cols - 1;
          this.pendingWrap = true;
        }
      }
      i += step;
    }
  }

  private clearRow(r: number, from: number): void {
    for (let c = from; c < this.cols; c++) this.cells[r]![c] = " ";
  }

  /** 第 r 行屏幕文本（行尾空格裁剪；宽字符第二格不重复计入） */
  line(r: number): string {
    return (this.cells[r] ?? []).join("").replace(/\s+$/, "");
  }

  /** 第 r 行按显示列切片（from 起 width 列） */
  slice(r: number, from: number, width: number): string {
    return (this.cells[r] ?? [])
      .slice(from, from + width)
      .join("")
      .replace(/\s+$/, "");
  }

  /** 屏幕非空的行号列表（调试用） */
  inkRows(): number[] {
    const out: number[] = [];
    for (let r = 0; r < this.rows; r++) if (this.line(r) !== "") out.push(r);
    return out;
  }
}
