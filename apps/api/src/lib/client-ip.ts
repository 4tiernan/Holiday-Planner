import { BlockList, isIP, isIPv4, isIPv6 } from 'node:net';

const unmap = (ip: string) => (ip.toLowerCase().startsWith('::ffff:') && isIPv4(ip.slice(7)) ? ip.slice(7) : ip);
const family = (ip: string) => (isIPv6(ip) ? 'ipv6' : 'ipv4');

/** Believes CF-Connecting-IP only when the TCP connection comes from a configured proxy. */
export function clientIpResolver(trusted: string[]) {
  const proxies = new BlockList();
  for (const entry of trusted) {
    const [ip = '', prefix] = entry.split('/');
    if (!isIP(ip)) throw new Error(`TRUSTED_PROXY_IPS contains an invalid address: ${entry}`);
    if (prefix === undefined) proxies.addAddress(ip, family(ip));
    else proxies.addSubnet(ip, Number(prefix), family(ip));
  }
  return (socketIp: string | undefined, cfHeader: string | string[] | undefined) => {
    const peer = unmap(socketIp ?? '');
    if (isIP(peer) && proxies.check(peer, family(peer)) && typeof cfHeader === 'string' && isIP(cfHeader.trim()))
      return unmap(cfHeader.trim());
    return peer || 'unknown';
  };
}

/** One IPv6 customer controls a whole /64, so rate limits group by it. */
export function rateKey(ip: string) {
  if (!isIPv6(ip)) return ip;
  const [head = '', tail] = ip.split('%')[0]!.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return full.slice(0, 4).map((p) => parseInt(p, 16).toString(16)).join(':') + '::/64';
}
