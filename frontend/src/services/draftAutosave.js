export class DraftAutosave {
  constructor(save, onError, delay = 650) {
    this.save = save;
    this.onError = onError;
    this.delay = delay;
    this.pending = new Map();
    this.writing = new Map();
  }

  schedule(fileId, draft) {
    clearTimeout(this.pending.get(fileId)?.timer);
    const timer = setTimeout(() => this.flush(fileId).catch(this.onError), this.delay);
    this.pending.set(fileId, {draft, timer});
  }

  async flush(fileId) {
    const next = this.pending.get(fileId);
    if (!next) return this.writing.get(fileId);
    clearTimeout(next.timer);
    this.pending.delete(fileId);

    const previous = this.writing.get(fileId);
    const write = Promise.resolve(previous).catch(() => {}).then(() => this.save(fileId, next.draft));
    this.writing.set(fileId, write);
    try {
      await write;
    } catch (error) {
      if (!this.pending.has(fileId) && this.writing.get(fileId) === write) {
        this.pending.set(fileId, {draft: next.draft});
      }
      throw error;
    } finally {
      if (this.writing.get(fileId) === write) this.writing.delete(fileId);
    }
  }

  flushAll() {
    for (const fileId of this.pending.keys()) this.flush(fileId).catch(this.onError);
  }
}
