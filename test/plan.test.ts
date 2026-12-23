import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cisco, csv } from '../src/exports.ts';
import { bits, contains, Mistake, overlap, parseBlock, show, size } from '../src/ip.ts';
import { fromLink, toLink } from '../src/link.ts';
import { makePlan, prefixFor, range, whatIs, type Request } from '../src/plan.ts';

const request = (block: string, needs: Request['needs'], more: Partial<Request> = {}): Request => ({ block, needs, growth: 0, shortLinks: false, ...more });
const net = (name: string, hosts: number, fixed?: string) => ({ name, hosts, fixed });
const brief = (r: Request) => makePlan(r).networks.map(n => `${n.need.name} ${show(n.block)}`);

test('the sums everyone learns', () => {
  assert.deepEqual(brief(request('192.168.1.0/24', [net('A', 60), net('B', 28), net('C', 12), net('D', 2), net('E', 100)])),
    ['E 192.168.1.0/25', 'A 192.168.1.128/26', 'B 192.168.1.192/27', 'C 192.168.1.224/28', 'D 192.168.1.240/30']);
  const p = makePlan(request('192.168.1.0/24', [net('A', 100)]));
  assert.deepEqual(p.free.map(show), ['192.168.1.128/25']);
  assert.equal(range(p.networks[0]!), '192.168.1.1 - 192.168.1.126');
});

test('the right size for a number of devices', () => {
  for (const [hosts, prefix] of [[1, 32], [2, 30], [3, 29], [6, 29], [7, 28], [14, 28], [15, 27], [126, 25], [127, 24], [254, 24], [255, 23], [65534, 16], [65535, 15]] as const) assert.equal(prefixFor(4, hosts), prefix, `${hosts}`);
  assert.equal(prefixFor(4, 2, true), 31);
  assert.equal(prefixFor(6, 5000), 64);
  assert.throws(() => prefixFor(4, 2 ** 32), Mistake);
  assert.deepEqual(brief(request('10.0.0.0/16', [net('A', 100), net('L', 2)], { growth: 30 })), ['A 10.0.0.0/24', 'L 10.0.1.0/30'], 'growth, except for links');
});

test('fixed networks stay, and the rest goes round them', () => {
  assert.deepEqual(brief(request('10.0.0.0/24', [net('Big', 60), net('Old', 20, '10.0.0.0'), net('Small', 10), net('Block', 5, '10.0.0.240/28')])),
    ['Old 10.0.0.0/27', 'Small 10.0.0.224/28', 'Block 10.0.0.240/28', 'Big 10.0.0.64/26'].sort((a, b) => Number(a.split('.')[3]!.split('/')[0]) - Number(b.split('.')[3]!.split('/')[0])));
  for (const [needs, why] of [
    [[net('A', 20, '10.0.1.0')], /isn't inside/], [[net('A', 20, '10.0.0.16')], /Did you mean 10\.0\.0\.0\/27/], [[net('A', 20, '10.0.0.0'), net('B', 5, '10.0.0.8/29')], /share addresses/], [[net('A', 20, '10.0.0.0/28')], /room for 14, and 20/],
    [[net('A', 100), net('B', 2, '10.0.0.0'), net('C', 2, '10.0.0.128')], /no free space that big.*10\.0\.0\.64\/26/],
  ] as [Request['needs'], RegExp][]) assert.throws(() => makePlan(request('10.0.0.0/24', needs)), why);
});

test('mistakes are explained', () => {
  for (const [r, why] of [
    [request('10.0.0.0/24', []), /at least one/], [request('10.0.0.0/24', [net('A', 200), net('B', 100)]), /need 384\. A \/23 would do/], [request('10.0.0.0/24', [net('', 1)]), /needs a name/], [request('10.0.0.0/24', [net('A', 1), net('a ', 1)]), /two networks named a/],
    [request('10.0.0.0/24', [net('A', 0)]), /whole number/], [request('10.0.0.0/24', [net('A', 1.5)]), /whole number/], [request('10.0.0.0/24', [net('A', NaN)]), /whole number/], [request('10.0.0.0/24', [{ ...net('A', 5), vlan: 4095 }]), /1 to 4094/],
    [request('10.0.0.0/24', [{ ...net('A', 5), vlan: 5 }, { ...net('B', 5), vlan: 5 }]), /VLAN 5 is used twice/], [request('10.0.0.0/24', [net('A', 5)], { growth: -1 }), /Growth/], [request('10.0.0.0', [net('A', 5)]), /Write a block/],
  ] as [Request, RegExp][]) assert.throws(() => makePlan(r), (e: Error) => e instanceof Mistake && why.test(e.message));
});

/** Tries every way of placing networks, to compare with. Only for small blocks. */
function possible(space: number, sizes: number[], taken: boolean[]): boolean {
  if (!sizes.length) return true;
  const [n, ...rest] = sizes as [number, ...number[]];
  for (let at = 0; at < space; at += n) {
    if (taken.slice(at, at + n).some(Boolean)) continue;
    const next = [...taken];
    next.fill(true, at, at + n);
    if (possible(space, rest, next)) return true;
  }
  return false;
}

test('thousands of random plans: nothing overlaps, nothing is lost, and "no" means impossible', () => {
  let seed = 11, fits = 0, not = 0;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 4000; i++) {
    const needs = Array.from({ length: 1 + random(5) }, (_, k) => {
      const hosts = [1, 2, 3, 6, 9, 14][random(6)]!;
      const s = 2 ** (32 - prefixFor(4, hosts));
      return net(`n${k}`, hosts, random(3) ? undefined : `10.0.0.${random(32 / s) * s}`);
    });
    const r = request('10.0.0.0/27', needs);
    let plan;
    try { plan = makePlan(r); } catch (e) {
      assert.ok(e instanceof Mistake);
      if (/share addresses/.test(e.message)) continue;
      const taken = Array<boolean>(32).fill(false);
      for (const n of needs) if (n.fixed) { const s = 2 ** (32 - prefixFor(4, n.hosts)), at = Number(n.fixed.split('.')[3]); taken.fill(true, at, at + s); }
      assert.ok(!possible(32, needs.filter(n => !n.fixed).map(n => 2 ** (32 - prefixFor(4, n.hosts))), taken), `${JSON.stringify(needs)}: ${e.message}`);
      not++;
      continue;
    }
    fits++;
    const all = [...plan.networks.map(n => n.block), ...plan.free];
    all.forEach((a, x) => { assert.ok(contains(plan.whole, a)); all.slice(x + 1).forEach(b => assert.ok(!overlap(a, b))); });
    assert.equal(all.reduce((n, b) => n + size(b), 0n), 32n);
    for (const n of plan.networks) assert.ok(n.usable >= BigInt(n.need.hosts) && show(parseBlock(show(n.block))) === show(n.block));
  }
  assert.ok(fits > 500 && not > 200, `${fits} fitted, ${not} did not`);
});

test('IPv6', () => {
  const p = makePlan(request('2001:db8:10::/62', [net('A', 5), net('B', 5000), net('C', 9, '2001:db8:10:2::')]));
  assert.deepEqual(p.networks.map(n => show(n.block)), ['2001:db8:10::/64', '2001:db8:10:2::/64', '2001:db8:10:3::/64'], 'B goes in the smaller gap');
  assert.deepEqual(p.free.map(show), ['2001:db8:10:1::/64']);
  assert.throws(() => makePlan(request('2001:db8::/64', [net('A', 5), net('B', 5)])), /A \/63 would do/);
  assert.equal(bits(6), 128);
});

test('what an address is', () => {
  const p = makePlan(request('10.0.0.0/24', [net('A', 60), net('L', 2)], { shortLinks: true }));
  for (const [a, what] of [['10.0.0.0', /network address of A/], ['10.0.0.1', /router's address in A/], ['10.0.0.2', /number 2 of 62/], ['10.0.0.63', /broadcast address of A/], ['10.0.0.64', /router's address in L/], ['10.0.0.65', /number 2 of 2/], ['10.0.0.66', /free/], ['10.0.1.1', /outside/]] as const) assert.match(whatIs(p, a), what);
  assert.match(whatIs(makePlan(request('2001:db8::/64', [net('A', 5)])), '2001:db8::'), /anycast/);
});

test('exports', () => {
  const p = makePlan(request('10.0.0.0/24', [{ ...net('Staff, 1st floor', 20), vlan: 20 }, net('=Évil', 5), net('To town', 2)]));
  assert.equal(csv(p).split('\r\n')[1], '"Staff, 1st floor",20,10.0.0.0/27,255.255.255.224,10.0.0.1,10.0.0.1,10.0.0.30,10.0.0.31,20,30');
  assert.match(csv(p), /^'=Évil,,10\.0\.0\.32\/29/m);
  const config = cisco(p);
  assert.match(config, /vlan 20\n name Staff-1st-floor\nvlan 10\n name Evil\n/);
  assert.match(config, /interface Vlan20\n description Staff-1st-floor\n ip address 10\.0\.0\.1 255\.255\.255\.224\n no shutdown/);
  assert.match(config, /ip dhcp excluded-address 10\.0\.0\.1 10\.0\.0\.10\nip dhcp excluded-address 10\.0\.0\.33 10\.0\.0\.33\n/);
  assert.match(config, /network 10\.0\.0\.40 0\.0\.0\.3 area 0/);
  assert.match(config, /! To-town: 10\.0\.0\.40\/30, the ends are 10\.0\.0\.41 and 10\.0\.0\.42/);
  assert.match(cisco(makePlan(request('2001:db8::/63', [net('A', 5)]))), /ipv6 address 2001:db8::1\/64/);
});

test('a plan survives being a link', () => {
  const r = request('10.0.0.0/24', [{ name: 'A~b\\c & é=#', hosts: 5, vlan: 7, fixed: '10.0.0.0/28' }, { name: 'x~', hosts: 9 }, { name: 'y', hosts: 3, fixed: '10.0.0.64' }], { growth: 15, shortLinks: true });
  assert.deepEqual(fromLink('#' + toLink(r)), r);
  assert.equal(fromLink(''), undefined);
  assert.deepEqual(fromLink('b=1&n=&n=a~b'), { block: '1', growth: 0, shortLinks: false, needs: [{ name: '', hosts: 0 }, { name: 'a', hosts: NaN }] });
});
