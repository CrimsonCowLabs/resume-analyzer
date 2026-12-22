import { randomBytes } from "node:crypto";
import { subscribe } from "node:diagnostics_channel";
import type { IncomingMessage } from "node:http";
import { isIP, isIPv4, SocketAddress } from "node:net";
import { headers } from "next/headers";
import { once } from "./once";
import { settings } from "./settings";

/**
 * Next.js doesn't tell pages who is at the other end of a connection, and its
 * X-Forwarded-For repeats whatever the client sent. So each request is given a
 * header with that address as it arrives. The header's name is random, so that
 * a client can't send one of its own.
 */
const peerHeader = () =>
  once("peer-header", () => `x-peer-${randomBytes(16).toString("hex")}`);

export function recordPeerAddresses() {
  const name = peerHeader();
  subscribe("http.server.request.start", (message) => {
    const { request } = message as { request: IncomingMessage };
    request.headers[name] = request.socket.remoteAddress;
  });
}

/**
 * Who a request came from, for rate limits. The proxy's header is believed only
 * when the proxy itself made the connection. An IPv6 client usually controls a
 * whole /64, so that is what identifies it.
 */
export async function clientAddress(): Promise<string> {
  const { trustedProxies, clientAddressHeader } = settings();
  const received = await headers();
  const peer = withoutIPv4Mapping(received.get(peerHeader()) ?? "");
  if (!isIP(peer)) return "unknown";

  if (trustedProxies.check(peer, isIPv4(peer) ? "ipv4" : "ipv6")) {
    const claimed = withoutIPv4Mapping(
      received.get(clientAddressHeader)?.trim() ?? "",
    );
    if (isIP(claimed)) return network(claimed);
    once("missing-client-address", () =>
      console.warn(
        `The proxy sent no usable ${clientAddressHeader} header, so its visitors share one rate limit. Check CLIENT_ADDRESS_HEADER.`,
      ),
    );
  } else if (received.has(clientAddressHeader)) {
    once("untrusted-proxy", () =>
      console.warn(
        `${peer} sent a ${clientAddressHeader} header, which was ignored. If that is your proxy, add it to TRUSTED_PROXIES. Until then its visitors share one rate limit.`,
      ),
    );
  }
  return network(peer);
}

const withoutIPv4Mapping = (address: string) =>
  address.replace(/^::ffff:(?=\d+\.)/i, "");

function network(address: string): string {
  if (isIPv4(address)) return address;
  // Puts equal addresses in one form, with :: standing for the missing zeros.
  const { address: normal } = new SocketAddress({ address, family: "ipv6" });
  const [start = "", end] = normal.split("::");
  const before = start ? start.split(":") : [];
  const after = end ? end.split(":") : [];
  const zeros = end === undefined ? 0 : 8 - before.length - after.length;
  const groups = [...before, ...Array<string>(zeros).fill("0"), ...after];
  return `${groups.slice(0, 4).join(":")}::/64`;
}
