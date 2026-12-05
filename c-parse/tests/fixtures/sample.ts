import { readFileSync } from "node:fs";

export interface Options {
  path: string;
  limit?: number;
}

export function load(options: Options): string {
  return readFileSync(options.path, "utf8");
}

export class Store {
  private items: string[] = [];

  add(item: string): void {
    this.items.push(item);
  }

  list(): string[] {
    return this.items;
  }
}

const store = new Store();

export default store;
