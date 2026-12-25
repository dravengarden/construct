type Task = {
  id: string;
  key: string;
  priority: number;
  run: (slot: number) => Promise<void>;
  cancel: () => void;
  defer?: () => void;
};

export class CaptureQueue {
  private pending: Task[] = [];
  private active = new Map<number, Task>();
  private retries = new Map<Task, ReturnType<typeof setTimeout>>();
  private closed = false;
  private retry(task: Task) {
    // Checks have a waiting caller and cannot be rebuilt from the render store.
    const timer = setTimeout(() => {
      this.retries.delete(task);
      if (!this.enqueue(task)) this.retry(task);
    }, 100);
    this.retries.set(task, timer);
  }
  enqueue(task: Task) {
    if (this.closed) return false;
    if (this.pending.length >= 2048) {
      // Scan backwards to preserve FIFO within the lowest priority.
      let victim = -1,
        lowest = task.priority;
      for (let i = this.pending.length - 1; i >= 0; i--) {
        const candidate = this.pending[i]!;
        if (candidate.priority > lowest) {
          lowest = candidate.priority;
          victim = i;
          if (lowest === 2) break;
        }
      }
      if (victim < 0) return false;
      const [removed] = this.pending.splice(victim, 1);
      if (removed!.defer) removed!.defer();
      else this.retry(removed!);
    }
    this.pending.push(task);
    this.drain();
    return true;
  }
  promote(key: string, priority: number) {
    const job = this.pending.find((t) => t.key === key);
    if (job) job.priority = Math.min(job.priority, priority);
    this.drain();
  }
  cancel(id?: string, keys?: ReadonlySet<string>) {
    const matches = (t: Task) => (!id || t.id === id) && (!keys || keys.has(t.key));
    const removed = this.pending.filter(matches);
    this.pending = this.pending.filter((t) => !matches(t));
    for (const [task, timer] of this.retries) {
      if (!matches(task)) continue;
      clearTimeout(timer);
      this.retries.delete(task);
      removed.push(task);
    }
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
