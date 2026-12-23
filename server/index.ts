import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { AdminServer } from './admin-server.js';
import { parseServerConfig, type ServerConfig } from './config.js';
import { LanServer } from './lan-server.js';
import { ServerLogger } from './logger.js';
import { MetricsTracker } from './metrics.js';
import { detectLanInterfaces, pickPrimaryLanIp } from './network-info.js';
import { renderQrTerminal } from './qrcode.js';
import { ReplayStore } from './replay-store.js';
import { RoomManager } from './room-manager.js';

export interface RunningServerInstance {
  config: ServerConfig;
  lanServer: LanServer;
  adminServer: AdminServer;
  roomManager: RoomManager;
  metrics: MetricsTracker;
  replayStore: ReplayStore;
  logger: ServerLogger;
  stop: () => Promise<void>;
}

export async function startPixelFightsServer(
  config: ServerConfig,
  options: { silent?: boolean; managePidFile?: boolean; handleSignals?: boolean } = {},
): Promise<RunningServerInstance> {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    throw new Error('Refusing to start PIXEL FIGHTS server as root. Please run as a normal user.');
  }

  const logger = new ServerLogger();
  const metrics = new MetricsTracker();
  const replayStore = new ReplayStore(config.replaysDir, logger);
  const roomManager = new RoomManager(config, logger, metrics, replayStore);

  let stopping = false;
  let stopFn: () => Promise<void> = async () => {};

  const lanServer = new LanServer(config, roomManager, logger);
  const adminServer = new AdminServer(config, roomManager, metrics, replayStore, logger, () => {
    void stopFn().then(() => {
      if (options.handleSignals) process.exit(0);
    });
  });

  stopFn = async () => {
    if (stopping) return;
    stopping = true;
    logger.info('server', 'Initiating graceful shutdown...');
    roomManager.stop();
    await Promise.all([lanServer.stop(), adminServer.stop()]);
    metrics.stop();
    if (options.managePidFile && existsSync(config.pidFile)) {
      try {
        unlinkSync(config.pidFile);
      } catch {
        // ignore
      }
    }
    if (!options.silent) {
      console.log('\nPIXEL FIGHTS — LAN SERVER stopped cleanly.');
    }
  };

  try {
    await lanServer.start();
    await adminServer.start();
    roomManager.start();
  } catch (err) {
    await stopFn();
    throw err;
  }

  if (options.managePidFile) {
    writeFileSync(
      config.pidFile,
      JSON.stringify({
        pid: process.pid,
        lanPort: config.lanPort,
        adminPort: config.adminPort,
        startedAt: new Date().toISOString(),
      }),
      'utf8',
    );
  }

  if (!options.silent) {
    printStartupBanner(config);
  }

  if (options.handleSignals) {
    const onSig = () => {
      void stopFn().then(() => process.exit(0));
    };
    process.on('SIGINT', onSig);
    process.on('SIGTERM', onSig);
  }

  return {
    config,
    lanServer,
    adminServer,
    roomManager,
    metrics,
    replayStore,
    logger,
    stop: stopFn,
  };
}

function printStartupBanner(config: ServerConfig): void {
  const ifaces = detectLanInterfaces();
  const primaryIp = pickPrimaryLanIp(config.lanHost);
  const gameUrl = primaryIp ? `http://${primaryIp}:${config.lanPort}` : `http://127.0.0.1:${config.lanPort}`;
  const adminUrl = `http://127.0.0.1:${config.adminPort}`;

  console.log('');
  console.log('======================================================');
  console.log('  PIXEL FIGHTS — LAN SERVER');
  console.log('======================================================');
  console.log(`  Version:            ${config.version}`);
  console.log(`  Server Status:      RUNNING`);
  console.log(`  Local IP Address:   ${primaryIp ?? 'No active LAN interface detected (loopback only)'}`);
  if (ifaces.length > 1) {
    console.log('  Detected Interfaces:');
    for (const i of ifaces) {
      console.log(`    - ${i.name}: http://${i.address}:${config.lanPort}`);
    }
  }
  console.log(`  Game URL:           ${gameUrl}`);
  console.log(`  Administration URL: ${adminUrl} (local host only)`);
  console.log(`  Listening Port:     ${config.lanPort} (LAN) / ${config.adminPort} (Admin Loopback)`);
  console.log(`  Connected Players:  0 / ${config.maxPlayers}`);
  console.log(`  Active Rooms:       0 / ${config.maxRooms}`);
  console.log(`  Active Matches:     0`);
  console.log(`  Match Recording:    ${config.recordingEnabled ? 'ENABLED' : 'DISABLED'}`);
  console.log(`  Internet Required:  NO`);
  console.log('======================================================');
  console.log('  Scan QR Code on phones connected to the same Wi-Fi:');
  console.log('');
  console.log(renderQrTerminal(gameUrl));
  console.log('');
  console.log('  Press Ctrl+C or run ./scripts/stop-server.sh to stop.');
  console.log('======================================================');
}

// Run directly when executed as main CLI script
const isDirectMain =
  process.argv[1] &&
  (process.argv[1].endsWith('server/index.ts') || process.argv[1].endsWith('server/index.js'));

if (isDirectMain) {
  const cfg = parseServerConfig();
  startPixelFightsServer(cfg, { silent: false, managePidFile: true, handleSignals: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n[ERROR] Port already in use (${err.message}).`);
      console.error('Another server may be running. Check ./scripts/server-status.sh or specify --port <PORT> --admin-port <ADMIN_PORT>.');
    } else {
      console.error('\n[ERROR] Failed to start PIXEL FIGHTS LAN Server:', err.message);
    }
    process.exit(1);
  });
}
