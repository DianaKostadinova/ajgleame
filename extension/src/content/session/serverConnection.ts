import { settings } from "../../config/settings";

const { firstRetryDelayMs, longestRetryDelayMs } = settings.server;

/** Whether the server answers. While it does not, requests pause a little longer each time. */
export class ServerConnection {
  private down = false;
  private retryDelayMs = firstRetryDelayMs;
  private pausedUntil = 0;
  private readonly recoveryListeners: (() => void)[] = [];

  get isDown(): boolean {
    return this.down;
  }

  get canRequest(): boolean {
    return Date.now() >= this.pausedUntil;
  }

  get nextRetryAt(): number {
    return this.pausedUntil;
  }

  onRecovery(listener: () => void): void {
    this.recoveryListeners.push(listener);
  }

  reportFailure(): void {
    this.down = true;
    if (!this.canRequest) return; // several requests failed together: count them once
    this.pausedUntil = Date.now() + this.retryDelayMs;
    this.retryDelayMs = Math.min(this.retryDelayMs * 2, longestRetryDelayMs);
  }

  reportSuccess(): void {
    if (!this.down) return;
    this.down = false;
    this.retryDelayMs = firstRetryDelayMs;
    this.pausedUntil = 0;
    this.recoveryListeners.forEach((listener) => listener());
  }
}
