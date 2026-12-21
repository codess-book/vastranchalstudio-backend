import { isIP } from 'node:net';

/**
 * The shopper's own address behind Render, for the rate limits. Render's
 * traffic comes through Cloudflare and then Render's proxy, so counting
 * proxies ("trust proxy") can end up at a proxy's address, and then many
 * shoppers would share one limit. Cloudflare always writes the real one in
 * CF-Connecting-IP and replaces any a visitor sends. Used only on Render
 * (env.behindCloudflare): on a server reached directly it could be faked.
 */
export function clientIp(req, _res, next) {
  const ip = req.get('cf-connecting-ip');
  if (ip && isIP(ip)) Object.defineProperty(req, 'ip', { value: ip, configurable: true });
  next();
}
