import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';

export interface ServerMetricsSnapshot {
  uptimeSeconds: number;
  cpuPercent: number;
  ramRssMb: number;
  ramHeapUsedMb: number;
  eventLoopDelayMs: number;
  tickDurationMsAvg: number;
  tickDurationMsMax: number;
  messagesPerSecond: number;
  bytesPerSecond: number;
  droppedConnections: number;
  completedMatches: number;
  totalMessages: number;
  totalBytes: number;
}

export class MetricsTracker {
  private readonly startedAt = Date.now();
  private lastCpuUsage = process.cpuUsage();
  private lastSampleTime = Date.now();
  private cpuPercent = 0;

  private tickDurations: number[] = [];
  private msgWindowCount = 0;
  private bytesWindowCount = 0;
  private messagesPerSecond = 0;
  private bytesPerSecond = 0;
  private totalMessages = 0;
  private totalBytes = 0;
  public droppedConnections = 0;
  public completedMatches = 0;

  private elHistogram: IntervalHistogram;
  private sampleTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.elHistogram = monitorEventLoopDelay({ resolution: 20 });
    this.elHistogram.enable();
    this.sampleTimer = setInterval(() => this.sampleInterval(), 1000);
    this.sampleTimer.unref();
  }

  private sampleInterval(): void {
    const now = Date.now();
    const elapsedMs = Math.max(1, now - this.lastSampleTime);
    const diff = process.cpuUsage(this.lastCpuUsage);
    this.lastCpuUsage = process.cpuUsage();
    this.lastSampleTime = now;

    // CPU percentage across single core (100% = 1 full core)
    const totalCpuMs = (diff.user + diff.system) / 1000;
    this.cpuPercent = Number(((totalCpuMs / elapsedMs) * 100).toFixed(2));

    this.messagesPerSecond = Math.round((this.msgWindowCount * 1000) / elapsedMs);
    this.bytesPerSecond = Math.round((this.bytesWindowCount * 1000) / elapsedMs);
    this.msgWindowCount = 0;
    this.bytesWindowCount = 0;
  }

  public recordTickDuration(ms: number): void {
    this.tickDurations.push(ms);
    if (this.tickDurations.length > 180) this.tickDurations.shift();
  }

  public recordTraffic(bytes: number): void {
    this.msgWindowCount += 1;
    this.bytesWindowCount += bytes;
    this.totalMessages += 1;
    this.totalBytes += bytes;
  }

  public getSnapshot(): ServerMetricsSnapshot {
    const mem = process.memoryUsage();
    const avgTick =
      this.tickDurations.length > 0
        ? this.tickDurations.reduce((a, b) => a + b, 0) / this.tickDurations.length
        : 0;
    const maxTick = this.tickDurations.length > 0 ? Math.max(...this.tickDurations) : 0;
    const elMeanMs = Number((this.elHistogram.mean / 1e6).toFixed(2));

    return {
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      cpuPercent: this.cpuPercent,
      ramRssMb: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      ramHeapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
      eventLoopDelayMs: Number.isFinite(elMeanMs) ? elMeanMs : 0,
      tickDurationMsAvg: Number(avgTick.toFixed(3)),
      tickDurationMsMax: Number(maxTick.toFixed(3)),
      messagesPerSecond: this.messagesPerSecond,
      bytesPerSecond: this.bytesPerSecond,
      droppedConnections: this.droppedConnections,
      completedMatches: this.completedMatches,
      totalMessages: this.totalMessages,
      totalBytes: this.totalBytes,
    };
  }

  public stop(): void {
    if (this.sampleTimer) {
      clearInterval(this.sampleTimer);
      this.sampleTimer = null;
    }
    this.elHistogram.disable();
  }
}
