export class TtlCache<T> {
  private entry: { value: T; expiresAt: number } | null = null;

  constructor(private readonly ttlMs: number) {}

  get(): T | null {
    if (!this.entry) {
      return null;
    }
    if (Date.now() >= this.entry.expiresAt) {
      this.entry = null;
      return null;
    }
    return this.entry.value;
  }

  set(value: T): void {
    this.entry = {
      value,
      expiresAt: Date.now() + this.ttlMs,
    };
  }

  clear(): void {
    this.entry = null;
  }
}
