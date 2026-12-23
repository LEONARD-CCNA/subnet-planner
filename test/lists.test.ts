import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clashes, free, fromRange, hull, readList, summarise } from '../src/blocks.ts';
import { last, Mistake, parseAddress, parseBlock, show, type Block } from '../src/ip.ts';
import { question } from '../src/practice.ts';

const list = (text: string) => readList(text);
const shown = (b: Block[]) => b.map(show).join(' ');

test('ranges become blocks', () => {
  const range = (a: string, b: string) => shown(fromRange(4, parseAddress(a).value, parseAddress(b).value));
  assert.equal(range('10.0.0.0', '10.0.0.255'), '10.0.0.0/24');
  assert.equal(range('10.0.0.10', '10.0.0.20'), '10.0.0.10/31 10.0.0.12/30 10.0.0.16/30 10.0.0.20/32');
  assert.equal(range('0.0.0.0', '255.255.255.255'), '0.0.0.0/0');
  assert.equal(range('255.255.255.255', '255.255.255.255'), '255.255.255.255/32');
});

test('lists are read, summarised, and checked for clashes', () => {
  assert.equal(shown(summarise(list('10.0.1.0/24\n10.0.0.0/24, 10.0.2.0/23'))), '10.0.0.0/22');
  assert.equal(shown(summarise(list('10.0.1.0/24; 10.0.2.0/24'))), '10.0.1.0/24 10.0.2.0/24', 'side by side but not a pair');
  assert.equal(shown(summarise(list('10.0.0.0/24 \n 10.0.0.128/25 \n 10.0.0.0/24'))), '10.0.0.0/24');
  assert.equal(shown(summarise(list('0.0.0.0/1\n128.0.0.0/1\n::/0'))), '0.0.0.0/0 ::/0');
  assert.equal(shown(list('10.0.0.5')), '10.0.0.5/32');
  assert.equal(shown(list('10.0.0.5 - 10.0.0.6')), '10.0.0.5/32 10.0.0.6/32');
  assert.equal(shown(list('10.0.0.77/24')), '10.0.0.0/24');
  assert.throws(() => list('10.0.0.6-10.0.0.5'), Mistake);
  assert.throws(() => list('10.0.0.6-::1'), Mistake);
  assert.deepEqual(clashes(list('10.0.0.0/24\n10.0.0.0/25\n10.0.0.64/26\n10.0.1.0/24\n10.0.0.200')).map(p => shown(p)), ['10.0.0.0/24 10.0.0.0/25', '10.0.0.0/25 10.0.0.64/26', '10.0.0.0/24 10.0.0.200/32']);
  assert.equal(show(hull(list('10.0.1.0/24\n10.0.2.0/24'))), '10.0.0.0/22');
});

test('random lists keep exactly their addresses', () => {
  let seed = 5;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 2000; i++) {
    const blocks = Array.from({ length: 1 + random(6) }, () => { const host = random(5); return { version: 4 as const, base: BigInt(random(64 >> host) << host), prefix: 32 - host }; });
    const set = (bs: Block[]) => { const s = Array(64).fill(0); for (const b of bs) for (let a = b.base; a <= last(b); a++) s[Number(a)]++; return s; };
    const less = summarise(blocks), before = set(blocks), after = set(less);
    for (let a = 0; a < 64; a++) assert.equal(after[a], before[a] ? 1 : 0);
    // Putting the same addresses together from scratch can't do better.
    let best = 0;
    for (let a = 0; a < 64;) { if (!before[a]) { a++; continue; } let b = a; while (b + 1 < 64 && before[b + 1]) b++; best += fromRange(4, BigInt(a), BigInt(b)).length; a = b + 1; }
    assert.equal(less.length, best);
    const left = set(free(parseBlock('0.0.0.0/26'), blocks));
    for (let a = 0; a < 64; a++) assert.equal(left[a], before[a] ? 0 : 1);
  }
});

test('practice questions accept their own answers and no others', () => {
  let seed = 3;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const kinds = new Set<string>();
  for (let i = 0; i < 5000; i++) {
    const q = question(random);
    kinds.add(q.ask.replace(/[\d./]+/g, '#'));
    assert.ok(q.right(` ${q.answer} `), `${q.ask} ${q.answer}`);
    assert.ok(!q.right('') && !q.right('1.2.3.4') && !q.right('/99'), q.ask);
    assert.doesNotMatch(q.why, /NaN|undefined|-\d/);
  }
  assert.ok(kinds.size >= 10, [...kinds].join('\n'));
  const smallest = (() => { for (;;) { const q = question(random); if (q.ask.startsWith('What is the smallest')) return q; } })();
  assert.ok(smallest.right(smallest.answer.slice(1)), 'the slash can be left out');
});
