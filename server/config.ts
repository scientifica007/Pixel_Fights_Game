import { resolve } from 'node:path';

export interface ServerConfig {
  lanHost: string;        // '0.0.0.0' or specific LAN interface IPv4
  lanPort: number;        // default 8080
  adminHost: '127.0.0.1'; // strictly loopback only!
  adminPort: number;      // default 8081
  maxPlayers: number;
  maxRooms: number;
  acceptingPlayers: boolean;
  recordingEnabled: boolean;
  clientDistDir: string;
  replaysDir: string;
  pidFile: string;
  version: string;
}

export function parseServerConfig(argv: string[] = process.argv.slice(2)): ServerConfig {
  const getArg = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag);
    if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
    const pref = `${flag}=`;
    const found = argv.find((a) => a.startsWith(pref));
    return found ? found.slice(pref.length) : undefined;
  };

  const lanHost = getArg('--host') ?? process.env.PF_LAN_HOST ?? '0.0.0.0';
  const lanPort = Number(getArg('--port') ?? process.env.PF_LAN_PORT ?? 8080);
  const adminPort = Number(getArg('--admin-port') ?? process.env.PF_ADMIN_PORT ?? 8081);
  const maxPlayers = Number(getArg('--max-players') ?? process.env.PF_MAX_PLAYERS ?? 16);
  const maxRooms = Number(getArg('--max-rooms') ?? process.env.PF_MAX_ROOMS ?? 8);
  const recordingEnabled = !argv.includes('--no-replays') && process.env.PF_REPLAYS !== '0';

  const rootDir = process.cwd();

  return {
    lanHost,
    lanPort: Number.isInteger(lanPort) && lanPort > 0 && lanPort < 65536 ? lanPort : 8080,
    adminHost: '127.0.0.1',
    adminPort: Number.isInteger(adminPort) && adminPort > 0 && adminPort < 65536 ? adminPort : 8081,
    maxPlayers: Number.isInteger(maxPlayers) && maxPlayers >= 2 && maxPlayers <= 64 ? maxPlayers : 16,
    maxRooms: Number.isInteger(maxRooms) && maxRooms >= 1 && maxRooms <= 32 ? maxRooms : 8,
    acceptingPlayers: true,
    recordingEnabled,
    clientDistDir: resolve(rootDir, 'dist-client'),
    replaysDir: resolve(rootDir, getArg('--replays-dir') ?? 'replays'),
    pidFile: resolve(rootDir, '.pixel-fights-server.pid'),
    version: '1.0.0',
  };
}
