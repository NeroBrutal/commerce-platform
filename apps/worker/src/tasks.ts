import type { Task, TaskTools } from '@commerce/core';

/** Starts each module's task every so often, never while its last start is still going. */
export class Tasks {
  private readonly startedAt = new Map<string, number>();
  private readonly going = new Map<string, Promise<void>>();

  constructor(private readonly all: readonly Task[]) {}

  startDue(tools: TaskTools, now = Date.now()): void {
    for (const task of this.all) {
      if (this.going.has(task.name)) continue;
      if (now - (this.startedAt.get(task.name) ?? 0) < task.seconds * 1000) continue;
      this.startedAt.set(task.name, now);
      const run = task
        .run(tools)
        // The database or the API is away for a moment: the work waits for the next start.
        .catch((error: unknown) => console.error(`${task.name}: ${(error as Error).stack ?? String(error)}`))
        .finally(() => this.going.delete(task.name));
      this.going.set(task.name, run);
    }
  }

  /** Waits for what was started, when the worker stops. */
  async finish(): Promise<void> {
    await Promise.all(this.going.values());
  }
}
