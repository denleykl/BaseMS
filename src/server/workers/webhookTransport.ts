import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/**
 * Webhook URLs are customer input that our servers will connect to. Every resolved address
 * is checked at connect time, so a hostname cannot pass validation and then rebind to the
 * metadata service or an internal host. Redirects are never followed.
 */
// One list per family: Node matches IPv4 addresses against IPv4-mapped IPv6 subnets.
const blockedV4 = new BlockList();
const blockedV6 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const)
  blockedV4.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::", 128], ["::1", 128], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["2002::", 16],
  ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const)
  blockedV6.addSubnet(network, prefix, "ipv6");

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  return family === 4 ? blockedV4.check(address, "ipv4") : blockedV6.check(address, "ipv6");
}

export class BlockedAddressError extends Error {
  constructor(host: string) {
    super(`Refusing to connect to a private or reserved address (${host})`);
    this.name = "BlockedAddressError";
  }
}

const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
    if (error) return callback(error, "", 4);
    const first = addresses[0];
    if (!first || addresses.some(({ address }) => isPrivateAddress(address)))
      return callback(new BlockedAddressError(hostname), "", 4);
    if (options.all) return callback(null, addresses);
    return callback(null, first.address, first.family);
  });
};

/** Returns a reason the URL is unacceptable, or null. Used when an endpoint is created. */
export function webhookUrlProblem(raw: string, allowPrivateNetwork: boolean): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Enter a full URL, such as https://example.com/webhooks.";
  }
  if (url.username || url.password) return "Remove the credentials from the URL.";
  if (allowPrivateNetwork) return /^https?:$/.test(url.protocol) ? null : "Use an http or https URL.";
  if (url.protocol !== "https:") return "Use an https URL.";
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || /\.(localhost|local|internal|home\.arpa)$/.test(host) || (isIP(host) && isPrivateAddress(host)))
    return "Use a publicly reachable address.";
  return null;
}

export interface WebhookTransport {
  post(input: { url: string; body: string; headers: Record<string, string>; timeoutMs: number }): Promise<{ status: number }>;
}

export function createWebhookTransport(options: { allowPrivateNetwork: boolean }): WebhookTransport {
  return {
    post: ({ url, body, headers, timeoutMs }) =>
      new Promise((resolve, reject) => {
        const target = new URL(url);
        const host = target.hostname.replace(/^\[|\]$/g, "");
        if (!options.allowPrivateNetwork && isIP(host) && isPrivateAddress(host)) {
          reject(new BlockedAddressError(host));
          return;
        }
        const send = target.protocol === "https:" ? httpsRequest : httpRequest;
        const request = send(
          target,
          {
            method: "POST",
            headers: { ...headers, "Content-Length": String(Buffer.byteLength(body)) },
            signal: AbortSignal.timeout(timeoutMs),
            agent: false,
            ...(options.allowPrivateNetwork ? {} : { lookup: publicOnlyLookup }),
          },
          (response) => {
            // The status line is all we need; do not let a receiver stream at us.
            const status = response.statusCode ?? 0;
            response.destroy();
            resolve({ status });
          },
        );
        request.on("error", (error) =>
          reject(error.name === "AbortError" || error.name === "TimeoutError" ? new Error(`Timed out after ${timeoutMs} ms`) : error),
        );
        request.end(body);
      }),
  };
}
