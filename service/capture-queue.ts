type Task = {
  id: string;
  key: string;
  priority: number;
  run: (slot: number) => Promise<void>;
  cancel: () => void;
};

export class CaptureQueue {
  private pending: Task[] = [];
  private active = new Map<number, Task>();
  private closed = false;
  enqueue(task: Task) {
    if (this.closed || this.pending.length >= 2048) return false;
    this.pending.push(task);
    this.drain();
    return true;
  }
  promote(key: string, priority: number) {
    const job = this.pending.find((t) => t.key === key);
    if (job) job.priority = Math.min(job.priority, priority);
    this.drain();
  }
  cancel(id?: string) {
    const removed = this.pending.filter((t) => !id || t.id === id);
    this.pending = this.pending.filter((t) => id && t.id !== id);
    for (const t of removed) t.cancel();
  }
  close() {
    this.closed = true;
    this.cancel();
  }
  private drain() {
    for (let slot = 0; slot < 3; slot++) {
      if (this.active.has(slot)) continue;
      const background = [...this.active.values()].filter((t) => t.priority === 2).length;
      let best = background >= 2 ? 2 : 3,
        index = -1;
      for (const [i, t] of this.pending.entries())
        if (t.priority < best) {
          best = t.priority;
          index = i;
          if (!best) break;
        }
      if (index < 0) return;
      const task = this.pending.splice(index, 1)[0]!;
      this.active.set(slot, task);
      void Promise.resolve()
        .then(() => task.run(slot))
        .catch((e) => {
          console.error('Capture failed', e);
          task.cancel();
        })
        .finally(() => {
          this.active.delete(slot);
          this.drain();
        });
    }
  }
}
