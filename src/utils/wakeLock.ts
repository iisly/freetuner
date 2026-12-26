export class WakeLockManager {
  private sentinel: WakeLockSentinel | null = null;
  private desired = false;

  constructor() {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.desired) {
        void this.acquire();
      }
    });
  }

  isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  }

  isActive(): boolean {
    return this.sentinel !== null && !this.sentinel.released;
  }

  async setDesired(desired: boolean): Promise<void> {
    this.desired = desired;
    if (desired) {
      await this.acquire();
    } else {
      await this.release();
    }
  }

  private async acquire(): Promise<void> {
    if (!this.isSupported() || this.isActive()) return;
    if (document.visibilityState !== 'visible') return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) {
          this.sentinel = null;
        }
      });
      this.sentinel = sentinel;
    } catch {
      // Wake lock can fail if battery saver is enabled or permission denied
      this.sentinel = null;
    }
  }

  private async release(): Promise<void> {
    if (!this.sentinel) return;
    const current = this.sentinel;
    this.sentinel = null;
    try {
      await current.release();
    } catch {
      // ignore
    }
  }
}
