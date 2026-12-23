import os from 'node:os';

export interface LanInterfaceInfo {
  name: string;
  address: string;
  priority: number;
}

function scoreInterface(name: string, ip: string): number {
  let score = 0;
  // Prefer private RFC1918 home LAN ranges
  if (ip.startsWith('192.168.')) score += 100;
  else if (ip.startsWith('10.')) score += 85;
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) score += 75;
  else score += 20;

  // Prefer Wi-Fi & primary Ethernet over Docker / virtual bridges
  const lower = name.toLowerCase();
  if (/^(wl|wifi|en|eth)/.test(lower)) score += 50;
  if (/^(docker|br-|veth|virbr|tun|tap|tailscale|wg)/.test(lower)) score -= 90;
  return score;
}

export function detectLanInterfaces(): LanInterfaceInfo[] {
  const ifaces = os.networkInterfaces();
  const list: LanInterfaceInfo[] = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        list.push({
          name,
          address: entry.address,
          priority: scoreInterface(name, entry.address),
        });
      }
    }
  }

  list.sort((a, b) => b.priority - a.priority);
  return list;
}

export function pickPrimaryLanIp(explicitHost?: string): string | null {
  if (explicitHost && explicitHost !== '0.0.0.0' && explicitHost !== '::') {
    return explicitHost;
  }
  const found = detectLanInterfaces();
  return found.length > 0 ? found[0].address : null;
}
