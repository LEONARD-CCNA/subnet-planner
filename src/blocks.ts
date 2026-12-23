import { around, bits, contains, last, Mistake, parseAddress, parseBlock, type Block, type Version } from './ip.ts';

/** The fewest blocks that cover a range exactly. */
export function fromRange(version: Version, from: bigint, to: bigint): Block[] {
  const out: Block[] = [];
  while (from <= to) {
    // The biggest block that can start here, and doesn't go past the end.
    let host = 0;
    while (host < bits(version) && !(from & (1n << BigInt(host))) && from + (1n << BigInt(host + 1)) - 1n <= to) host++;
    out.push({ version, base: from, prefix: bits(version) - host });
    from += 1n << BigInt(host);
  }
  return out;
}

const order = (a: Block, b: Block) => a.version - b.version || (a.base < b.base ? -1 : a.base > b.base ? 1 : a.prefix - b.prefix);
export const sorted = (blocks: Block[]) => [...blocks].sort(order);

/** The fewest blocks that hold exactly the same addresses: what a router would advertise. */
export function summarise(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const b of sorted(blocks)) {
    const before = out.at(-1);
    if (before && contains(before, b)) continue;
    out.push(b);
    for (;;) {
      const [x, y] = out.slice(-2);
      if (!x || !y || x.version !== y.version || x.prefix !== y.prefix || x.prefix === 0) break;
      const both = around(x.version, x.base, x.prefix - 1);
      if (both.base !== x.base || !contains(both, y) || x.base === y.base) break;
      out.splice(-2, 2, both);
    }
  }
  return out;
}

/** What's left of a block when others are taken out of it. */
export function free(whole: Block, taken: Block[]): Block[] {
  const out: Block[] = [];
  let from = whole.base;
  for (const t of sorted(taken)) {
    if (t.base > from) out.push(...fromRange(whole.version, from, t.base - 1n));
    if (last(t) >= from) from = last(t) + 1n;
  }
  if (from <= last(whole)) out.push(...fromRange(whole.version, from, last(whole)));
  return out;
}

/** The smallest single block around some others. It may hold more than they do. */
export function hull(blocks: Block[]): Block {
  const [first] = blocks;
  if (!first) throw new Mistake('There is nothing to put together.');
  const from = blocks.reduce((n, b) => (b.base < n ? b.base : n), first.base);
  const to = blocks.reduce((n, b) => (last(b) > n ? last(b) : n), 0n);
  let prefix = Math.min(...blocks.map(b => b.prefix));
  while (last(around(first.version, from, prefix)) < to) prefix--;
  return around(first.version, from, prefix);
}

/** Reads a list with one block, address or range (10.0.0.5 - 10.0.0.20) on each line. */
export function readList(text: string): Block[] {
  return text.split(/[\n,;]+/).map(l => l.trim()).filter(Boolean).flatMap(line => {
    const range = line.split(/\s*[-\u2013]\s*/);
    if (range.length === 2) {
      const [a, b] = range.map(parseAddress) as [ReturnType<typeof parseAddress>, ReturnType<typeof parseAddress>];
      if (a.version !== b.version || a.value > b.value) throw new Mistake(`${line} has to go from a lower address to a higher one.`);
      return fromRange(a.version, a.value, b.value);
    }
    if (/[/\s]/.test(line)) return [parseBlock(line, false)];
    const a = parseAddress(line);
    return [{ version: a.version, base: a.value, prefix: bits(a.version) }];
  });
}

/** Pairs in a list that share addresses. */
export function clashes(blocks: Block[]): [Block, Block][] {
  const out: [Block, Block][] = [];
  const open: Block[] = []; // blocks around the one we're at, outermost first
  for (const b of sorted(blocks)) {
    while (open.length && !contains(open.at(-1)!, b)) open.pop();
    if (open.length) out.push([open.at(-1)!, b]);
    open.push(b);
  }
  return out;
}

