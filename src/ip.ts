/** Addresses and blocks, IPv4 and IPv6 alike: an address is a whole number, 32 or 128 bits long. */
export type Version = 4 | 6;
export interface Address { version: Version; value: bigint }
/** A network: its first address, and how many bits at the front are fixed. */
export interface Block { version: Version; base: bigint; prefix: number }

/** Something typed in that isn't right, with a message to show beside it. */
export class Mistake extends Error {}

export const bits = (version: Version) => (version === 4 ? 32 : 128);
export const size = (b: Block): bigint => 1n << BigInt(bits(b.version) - b.prefix);
export const last = (b: Block): bigint => b.base + size(b) - 1n;

export function parseAddress(text: string): Address {
  const clean = text.trim();
  return clean.includes(':') ? { version: 6, value: parse6(clean) } : { version: 4, value: parse4(clean) };
}

function parse4(text: string): bigint {
  const parts = text.split('.');
  if (parts.length !== 4) throw new Mistake(`"${text}" isn't an address. An IPv4 address has four numbers, like 192.168.1.10.`);
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) throw new Mistake(`"${part}" in ${text} has to be a number from 0 to 255.`);
    // 010 is 8 to some programs and 10 to others, so it's better not to guess.
    if (part.length > 1 && part.startsWith('0')) throw new Mistake(`Write "${Number(part)}" and not "${part}" in ${text}: some programs read a leading zero as octal.`);
    value = (value << 8n) | BigInt(part);
  }
  return value;
}

function parse6(text: string): bigint {
  const wrong = () => new Mistake(`"${text}" isn't an IPv6 address.`);
  const halves = text.split('::');
  if (halves.length > 2) throw wrong();
  const words = (half: string): bigint[] => {
    if (half === '') return [];
    return half.split(':').flatMap((w, i, all) => {
      if (w.includes('.') && i === all.length - 1 && half === halves.at(-1)) {
        const v4 = parse4(w); // the end can be written as IPv4, as in ::ffff:10.0.0.1
        return [v4 >> 16n, v4 & 0xffffn];
      }
      if (!/^[0-9a-f]{1,4}$/i.test(w)) throw wrong();
      return [BigInt(`0x${w}`)];
    });
  };
  const front = words(halves[0]!), back = words(halves[1] ?? '');
  const missing = 8 - front.length - back.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) throw wrong();
  return [...front, ...Array<bigint>(missing).fill(0n), ...back].reduce((n, w) => (n << 16n) | w, 0n);
}

export function format(version: Version, value: bigint): string {
  if (version === 4) return [24n, 16n, 8n, 0n].map(s => (value >> s) & 255n).join('.');
  const words = Array.from({ length: 8 }, (_, i) => Number((value >> BigInt(112 - 16 * i)) & 0xffffn));
  // The longest run of zeros, two or more, becomes :: (RFC 5952). The first one, if there are several as long.
  let start = -1, length = 1;
  for (let i = 0; i < 8; i++) {
    let n = 0;
    while (words[i + n] === 0) n++;
    if (n > length) { start = i; length = n; }
  }
  const hex = (list: number[]) => list.map(w => w.toString(16)).join(':');
  return start < 0 ? hex(words) : `${hex(words.slice(0, start))}::${hex(words.slice(start + length))}`;
}

export const show = (b: Block): string => `${format(b.version, b.base)}/${b.prefix}`;

/** Reads 10.0.0.0/8, or an address with a mask: 10.0.0.0 255.0.0.0. `strict` refuses an address inside the network. */
export function parseBlock(text: string, strict = true): Block {
  const [address, mask, ...rest] = text.trim().split(/\s*\/\s*|\s+/);
  if (!address || !mask || rest.length) throw new Mistake('Write a block as an address and a length, like 10.10.0.0/22.');
  const { version, value } = parseAddress(address);
  const prefix = version === 4 && mask.includes('.') ? maskLength(mask) : /^\d{1,3}$/.test(mask) ? Number(mask) : NaN;
  if (!(prefix <= bits(version))) throw new Mistake(`"/${mask}" isn't a length. For IPv${version} it goes from /0 to /${bits(version)}.`);
  const block = around(version, value, prefix);
  if (strict && block.base !== value) throw new Mistake(`${address} is inside a /${prefix}, not its start. Did you mean ${show(block)}?`);
  return block;
}

/** The block of some length that an address is in. */
export function around(version: Version, value: bigint, prefix: number): Block {
  const host = BigInt(bits(version) - prefix);
  return { version, base: (value >> host) << host, prefix };
}

function maskLength(mask: string): number {
  const value = parse4(mask);
  const ones = value.toString(2).replace(/0+$/, '').length;
  if (value !== 0n && (value.toString(2).length !== 32 || value.toString(2).slice(0, ones).includes('0'))) throw new Mistake(`${mask} isn't a mask: its ones have to come before its zeros.`);
  return value === 0n ? 0 : ones;
}

export const mask = (b: Block): string => format(4, ((1n << BigInt(b.prefix)) - 1n) << BigInt(32 - b.prefix));
/** The mask turned round, as access lists and OSPF want it. */
export const wildcard = (b: Block): string => format(4, size(b) - 1n);

export const contains = (outer: Block, inner: Block | Address): boolean =>
  outer.version === inner.version && ('base' in inner ? inner.prefix >= outer.prefix && around(inner.version, inner.base, outer.prefix).base === outer.base : around(inner.version, inner.value, outer.prefix).base === outer.base);
export const overlap = (a: Block, b: Block): boolean => contains(a, b) || contains(b, a);

/** The first and last address that a device can have. */
export function usable(b: Block): { first: bigint; last: bigint; count: bigint } {
  const n = size(b);
  // IPv4 keeps the first address for the network and the last for broadcast, except on a /31 between two routers
  // (RFC 3021) and a /32. IPv6 has no broadcast, and only its first address is special, as the routers' anycast.
  if (b.version === 4 && b.prefix < 31) return { first: b.base + 1n, last: last(b) - 1n, count: n - 2n };
  if (b.version === 6 && b.prefix < 127) return { first: b.base + 1n, last: last(b), count: n - 1n };
  return { first: b.base, last: last(b), count: n };
}

const SPECIAL: [string, string][] = [
  ['10.0.0.0/8', 'private'], ['172.16.0.0/12', 'private'], ['192.168.0.0/16', 'private'], ['127.0.0.0/8', 'this computer only'], ['169.254.0.0/16', 'made up by a device that got no address (link-local)'],
  ['100.64.0.0/10', "shared by an internet provider's customers"], ['192.0.2.0/24', 'for examples in documents'], ['198.51.100.0/24', 'for examples in documents'], ['203.0.113.0/24', 'for examples in documents'],
  ['224.0.0.0/4', 'multicast'], ['240.0.0.0/4', 'reserved'], ['0.0.0.0/8', 'reserved'],
  ['::1/128', 'this computer only'], ['::/128', 'no address yet'], ['::ffff:0:0/96', 'IPv4 written as IPv6'], ['fe80::/10', 'link-local'], ['fc00::/7', 'private (unique local)'], ['ff00::/8', 'multicast'], ['2001:db8::/32', 'for examples in documents'], ['2000::/3', 'public'],
];

export function kind(a: Address): string {
  const found = SPECIAL.find(([block]) => contains(parseBlock(block), a));
  return found?.[1] ?? (a.version === 4 ? 'public' : 'reserved');
}
