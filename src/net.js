import dns from 'node:dns/promises';
import net from 'node:net';

export async function resolveIPv4(host, timeoutMs) {
  const value = String(host).replace(/^\[|\]$/g, '');
  if (net.isIP(value) === 4) return value;
  if (net.isIP(value) === 6) throw new Error('IPv6 addresses are not supported');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`DNS lookup timed out after ${timeoutMs}ms`)), timeoutMs);
    dns.lookup(value, { family: 4 }).then(
      result => { clearTimeout(timer); resolve(result.address); },
      error => { clearTimeout(timer); reject(error); }
    );
  });
}
