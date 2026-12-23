export type LogLevel = 'info' | 'warn' | 'error';

export interface LogEntry {
  time: string;
  level: LogLevel;
  scope: string;
  message: string;
}

export class ServerLogger {
  private readonly entries: LogEntry[] = [];
  private readonly maxEntries = 300;
  public errorCount = 0;

  public log(level: LogLevel, scope: string, message: string): void {
    const entry: LogEntry = {
      time: new Date().toISOString(),
      level,
      scope,
      message,
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
    if (level === 'error') {
      this.errorCount += 1;
    }
  }

  public info(scope: string, message: string): void {
    this.log('info', scope, message);
  }

  public warn(scope: string, message: string): void {
    this.log('warn', scope, message);
  }

  public error(scope: string, message: string): void {
    this.log('error', scope, message);
  }

  public getRecent(limit = 80): LogEntry[] {
    return this.entries.slice(-limit);
  }
}
