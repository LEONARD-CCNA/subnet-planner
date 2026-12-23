import type { Need, Request } from './plan.ts';

/** Puts a whole plan into the end of the page's address, so that it can be bookmarked or sent. It never reaches a server. */
export function toLink(r: Request): string {
  const p = new URLSearchParams({ b: r.block });
  if (r.growth) p.set('g', String(r.growth));
  if (r.shortLinks) p.set('s', '1');
  for (const n of r.needs) {
    const parts = [n.name, String(n.hosts), String(n.vlan ?? ''), n.fixed ?? ''];
    while (!parts.at(-1)) parts.pop();
    p.append('n', parts.map(v => v.replace(/[\\~]/g, c => `\\${c}`)).join('~'));
  }
  return p.toString();
}

export function fromLink(text: string): Request | undefined {
  const p = new URLSearchParams(text.replace(/^#/, ''));
  const block = p.get('b');
  if (block === null) return undefined;
  const needs = p.getAll('n').slice(0, 500).map((n): Need => {
    // Split at ~, except after a backslash.
    const parts = [...n.matchAll(/((?:\\.|[^\\~])*)(?:~|$)/gs)].map(m => m[1]!.replace(/\\(.)/gs, '$1'));
    const [name = '', hosts = '', vlan = '', fixed = ''] = parts;
    return { name, hosts: Number(hosts), ...(vlan && { vlan: Number(vlan) }), ...(fixed && { fixed }) };
  });
  return { block, needs, growth: Number(p.get('g') ?? 0), shortLinks: p.get('s') === '1' };
}
