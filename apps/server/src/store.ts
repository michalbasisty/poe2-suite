import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Tiny JSON-file store for local, single-user data.
 *
 * One file is one thing: reads wait for the pending write, and `update` runs read-change-write
 * inside a per-file queue, so two requests can't overwrite each other's changes or share a temp
 * file. Writes are atomic (unique tmp + rename) and a crash leaves the old file intact.
 */
export class JsonStore {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly dir: string) {}

  async get<T>(name: string, fallback: T): Promise<T> {
    await this.settled(name);
    return this.read(name, fallback);
  }

  async set(name: string, value: unknown): Promise<void> {
    await this.queue(name, () => this.write(name, value));
  }

  /** Read, change and write one file with nothing else touching it in between. */
  async update<T>(name: string, fallback: T, change: (current: T) => T | Promise<T>): Promise<T> {
    return this.queue(name, async () => {
      const next = await change(await this.read(name, fallback));
      await this.write(name, next);
      return next;
    });
  }

  private async read<T>(name: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(join(this.dir, `${name}.json`), "utf8")) as T;
    } catch {
      return fallback;
    }
  }

  private async write(name: string, value: unknown): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const file = join(this.dir, `${name}.json`);
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(tmp, JSON.stringify(value));
    await rename(tmp, file);
  }

  private queue<T>(name: string, job: () => Promise<T>): Promise<T> {
    const next = this.settled(name).then(job);
    // Keep the chain alive after a failed job; the caller still gets the rejection.
    this.queues.set(name, next.catch(() => {}));
    return next;
  }

  private settled(name: string): Promise<unknown> {
    return this.queues.get(name) ?? Promise.resolve();
  }
}
