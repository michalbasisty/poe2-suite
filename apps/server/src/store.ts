import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Tiny JSON-file store for local, single-user data. Writes are atomic (tmp + rename). */
export class JsonStore {
  constructor(private readonly dir: string) {}

  async get<T>(name: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(join(this.dir, `${name}.json`), "utf8")) as T;
    } catch {
      return fallback;
    }
  }

  async set(name: string, value: unknown): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const file = join(this.dir, `${name}.json`);
    await writeFile(`${file}.tmp`, JSON.stringify(value));
    await rename(`${file}.tmp`, file);
  }
}
