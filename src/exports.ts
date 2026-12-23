import { format, last, mask, show, usable, wildcard } from './ip.ts';
import type { Network, Plan } from './plan.ts';

export function csv(plan: Plan): string {
  const cell = (v: string) => { const safe = /^[=+\-@]/.test(v) ? `'${v}` : v; return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
  const v4 = plan.whole.version === 4;
  const rows = plan.networks.map(n => {
    const u = usable(n.block);
    return [n.need.name, String(n.need.vlan ?? ''), show(n.block), ...(v4 ? [mask(n.block)] : []), format(n.block.version, n.gateway), format(n.block.version, u.first), format(n.block.version, u.last),
      ...(v4 ? [n.block.prefix < 31 ? format(4, last(n.block)) : ''] : []), String(n.need.hosts), String(u.count)];
  });
  const head = ['Name', 'VLAN', 'Network', ...(v4 ? ['Mask'] : []), 'Gateway', 'First address', 'Last address', ...(v4 ? ['Broadcast'] : []), 'Needed', 'Usable'];
  return [head, ...rows].map(r => r.map(cell).join(',') + '\r\n').join('');
}

/** A name as a router takes it: one word, no odd characters. */
const word = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'net';
const vlanOf = (plan: Plan) => {
  const used = new Set(plan.networks.map(n => n.need.vlan));
  let next = 10;
  return new Map(plan.networks.map(n => {
    if (n.need.vlan) return [n, n.need.vlan] as const;
    while (used.has(next)) next += 10;
    used.add(next);
    return [n, next] as const;
  }));
};
const isLan = (n: Network) => n.need.hosts > 2;

/** A start for a Cisco router or layer 3 switch: a VLAN, an interface and a DHCP pool for each network, and OSPF. */
export function cisco(plan: Plan): string {
  const vlans = vlanOf(plan);
  const out = [`! Made from ${show(plan.whole)}. Read it through before you paste it anywhere.`];
  const lans = plan.networks.filter(isLan), links = plan.networks.filter(n => !isLan(n));
  if (plan.whole.version === 6) out.push('ipv6 unicast-routing');
  for (const n of lans) out.push(`vlan ${vlans.get(n)}`, ` name ${word(n.need.name)}`);
  for (const n of lans) {
    const at = format(n.block.version, n.gateway);
    out.push('!', `interface Vlan${vlans.get(n)}`, ` description ${word(n.need.name)}`, n.block.version === 4 ? ` ip address ${at} ${mask(n.block)}` : ` ipv6 address ${at}/${n.block.prefix}`, ' no shutdown');
  }
  if (plan.whole.version === 4) {
    if (lans.length) out.push('!', '! The first ten addresses of each network are kept for routers, switches and printers.');
    for (const n of lans) {
      const u = usable(n.block), until = u.first + 9n < u.last ? u.first + 9n : n.gateway;
      out.push(`ip dhcp excluded-address ${format(4, u.first)} ${format(4, until)}`);
    }
    for (const n of lans) out.push('!', `ip dhcp pool ${word(n.need.name)}`, ` network ${format(4, n.block.base)} ${mask(n.block)}`, ` default-router ${format(4, n.gateway)}`);
    out.push('!', 'router ospf 1', ...plan.networks.map(n => ` network ${format(4, n.block.base)} ${wildcard(n.block)} area 0`));
  }
  for (const n of links) {
    const u = usable(n.block);
    out.push('!', `! ${word(n.need.name)}: ${show(n.block)}, ${u.count === 1n ? `the address is ${format(n.block.version, u.first)}` : `the ends are ${format(n.block.version, u.first)} and ${format(n.block.version, u.first + 1n)}`}`);
  }
  return out.join('\n') + '\n';
}
