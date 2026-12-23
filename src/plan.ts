import { free, sorted } from './blocks.ts';
import { bits, contains, format, last, Mistake, overlap, parseAddress, parseBlock, show, size, usable, type Block, type Version } from './ip.ts';

/** What one network needs. */
export interface Need {
  name: string;
  /** Addresses for devices, the router's included. For IPv6 it's only checked: every network gets a /64. */
  hosts: number;
  vlan?: number | undefined;
  /** Where it has to be, if it's in use already: an address or a whole block. */
  fixed?: string | undefined;
}

export interface Request {
  block: string;
  needs: Need[];
  /** Room to grow, in percent on top of `hosts`. */
  growth: number;
  /** Give a link between two routers a /31 and not a /30. */
  shortLinks: boolean;
}

export interface Network { need: Need; block: Block; gateway: bigint; usable: bigint; wanted: number }
export interface Plan { whole: Block; networks: Network[]; free: Block[] }

/** The smallest network with room for that many devices. */
export function prefixFor(version: Version, hosts: number, shortLinks = false): number {
  if (version === 6) return 64;
  if (hosts === 1) return 32;
  if (hosts === 2 && shortLinks) return 31;
  for (let prefix = 30; prefix >= 0; prefix--) if (2 ** (32 - prefix) - 2 >= hosts) return prefix;
  throw new Mistake(`${hosts} addresses are more than all of IPv4.`);
}

/**
 * Fits every network into the block. Fixed ones go first. The others go in from the biggest to the smallest, each into
 * the smallest free space that will take it, at its start. Sizes are powers of two, so this never leaves out a network
 * that could have been fitted beside the fixed ones.
 */
export function makePlan(request: Request): Plan {
  const whole = parseBlock(request.block);
  if (!request.needs.length) throw new Mistake('Add at least one network.');
  if (!(request.growth >= 0 && request.growth <= 1000)) throw new Mistake('Growth has to be from 0 to 1000 percent.');
  const names = new Set<string>(), vlans = new Set<number>();
  const wants = request.needs.map((need, i) => {
    const name = need.name.trim();
    if (!name) throw new Mistake(`Network ${i + 1} needs a name.`);
    if (names.has(name.toLowerCase())) throw new Mistake(`There are two networks named ${name}.`);
    names.add(name.toLowerCase());
    if (!Number.isInteger(need.hosts) || need.hosts < 1 || need.hosts > 2 ** 32) throw new Mistake(`${name}: the number of addresses has to be a whole number from 1.`);
    if (need.vlan !== undefined) {
      if (!Number.isInteger(need.vlan) || need.vlan < 1 || need.vlan > 4094) throw new Mistake(`${name}: a VLAN number goes from 1 to 4094.`);
      if (vlans.has(need.vlan)) throw new Mistake(`VLAN ${need.vlan} is used twice.`);
      vlans.add(need.vlan);
    }
    // A link has two ends however much the company grows.
    const wanted = need.hosts <= 2 ? need.hosts : Math.ceil(need.hosts * (100 + request.growth) / 100);
    return { need: { ...need, name }, wanted, prefix: prefixFor(whole.version, wanted, request.shortLinks) };
  });

  const networks: Network[] = [];
  const put = (w: (typeof wants)[number], block: Block) => {
    const u = usable(block);
    networks.push({ need: w.need, wanted: w.wanted, block, gateway: u.first, usable: u.count });
  };
  for (const w of wants) {
    const fixed = w.need.fixed?.trim();
    if (!fixed) continue;
    const block = /[/\s]/.test(fixed) ? parseBlock(fixed) : parseBlock(`${fixed}/${w.prefix}`);
    if (!contains(whole, block)) throw new Mistake(`${w.need.name}: ${show(block)} isn't inside ${show(whole)}.`);
    if (usable(block).count < w.wanted) throw new Mistake(`${w.need.name}: ${show(block)} has room for ${usable(block).count}, and ${w.wanted} are wanted.`);
    const other = networks.find(n => overlap(n.block, block));
    if (other) throw new Mistake(`${w.need.name} and ${other.need.name} would share addresses: ${show(block)} and ${show(other.block)}.`);
    put(w, block);
  }

  const rest = wants.filter(w => !w.need.fixed?.trim()).sort((a, b) => a.prefix - b.prefix); // sort keeps the order of equals
  let spaces = free(whole, networks.map(n => n.block));
  for (const w of rest) {
    const fits = spaces.filter(s => s.prefix <= w.prefix).sort((a, b) => b.prefix - a.prefix || (a.base < b.base ? -1 : 1))[0];
    if (!fits) throw tooSmall(whole, wants.map(x => x.prefix), w.need.name, w.prefix, spaces);
    const block = { ...fits, prefix: w.prefix };
    put(w, block);
    spaces = [...spaces.filter(s => s !== fits), ...free(fits, [block])];
  }
  const at = new Map(networks.map(n => [n.need.name, n]));
  return { whole, networks: [...at.values()].sort((a, b) => (a.block.base < b.block.base ? -1 : 1)), free: sorted(spaces) };
}

function tooSmall(whole: Block, prefixes: number[], name: string, prefix: number, spaces: Block[]): Mistake {
  const need = prefixes.reduce((n, p) => n + (1n << BigInt(bits(whole.version) - p)), 0n);
  if (need <= size(whole)) {
    return new Mistake(`${name} needs a /${prefix}, and no free space that big is left between the fixed networks. The biggest is ${spaces.length ? show([...spaces].sort((a, b) => a.prefix - b.prefix)[0]!) : 'nothing'}.`);
  }
  let enough = whole.prefix;
  while (enough > 0 && 1n << BigInt(bits(whole.version) - enough) < need) enough--;
  return new Mistake(`This doesn't fit: ${show(whole)} has ${size(whole)} addresses and the networks need ${need}. A /${enough} would do.`);
}

/** Says what an address is in a plan. */
export function whatIs(plan: Plan, text: string): string {
  const a = parseAddress(text);
  if (!contains(plan.whole, a)) return `outside ${show(plan.whole)}`;
  const n = plan.networks.find(x => contains(x.block, a));
  if (!n) return 'free: no network has it yet';
  const b = n.block, u = usable(b);
  if (a.version === 4 && b.prefix < 31 && a.value === b.base) return `the network address of ${n.need.name}, so no device can have it`;
  if (a.version === 4 && b.prefix < 31 && a.value === last(b)) return `the broadcast address of ${n.need.name}, so no device can have it`;
  if (a.value === n.gateway) return `the router's address in ${n.need.name}`;
  if (a.value < u.first) return `the routers' anycast address in ${n.need.name}, so no device can have it`;
  return `a device's address in ${n.need.name} (number ${a.value - u.first + 1n} of ${u.count})`;
}

export const range = (n: Network): string => { const u = usable(n.block); return `${format(n.block.version, u.first)} - ${format(n.block.version, u.last)}`; };
