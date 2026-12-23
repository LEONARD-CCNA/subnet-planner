import assert from 'node:assert/strict';
import { isIPv4, isIPv6 } from 'node:net';
import { test } from 'node:test';
import { contains, format, kind, last, mask, Mistake, overlap, parseAddress, parseBlock, show, usable, wildcard } from '../src/ip.ts';

test('IPv4 addresses', () => {
  assert.equal(parseAddress(' 192.168.1.10 ').value, 3232235786n);
  for (const a of ['0.0.0.0', '255.255.255.255', '10.0.0.1']) assert.equal(format(4, parseAddress(a).value), a);
  for (const bad of ['', '1.2.3', '1.2.3.4.5', '1.2.3.256', '1.2.3.-4', '1.2.3.4a', '1..3.4', '1.2.3. 4', '010.0.0.1']) assert.throws(() => parseAddress(bad), Mistake, bad);
});

test('IPv6 addresses, written the short way', () => {
  for (const [long, short] of [
    ['2001:0db8:0000:0000:0000:0000:0000:0001', '2001:db8::1'], ['0:0:0:0:0:0:0:0', '::'], ['::1', '::1'], ['1::', '1::'], ['2001:db8:0:1:1:1:1:1', '2001:db8:0:1:1:1:1:1'],
    ['2001:0:0:1:0:0:0:1', '2001:0:0:1::1'], ['2001:db8:0:0:1:0:0:1', '2001:db8::1:0:0:1'], ['FE80::ABCD', 'fe80::abcd'], ['::ffff:10.0.0.1', '::ffff:a00:1'], ['1:2:3:4:5:6:7::', '1:2:3:4:5:6:7:0'],
  ] as const) assert.equal(format(6, parseAddress(long).value), short);
  for (const bad of [':', ':::', '1::2::3', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7:8::', 'g::', '12345::', '::1%eth0', '1.2.3.4::', ':1:2:3:4:5:6:7']) assert.throws(() => parseAddress(bad), Mistake, bad);
});

test('the parser agrees with the one in Node', () => {
  let seed = 1;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const letters = '0123456789abcdef:::::...';
  let good = 0;
  for (let i = 0; i < 200_000; i++) {
    const text = i % 2 ? Array.from({ length: 2 + random(7) }, () => (random(4) ? random(0x10000).toString(16) : '')).join(':') : Array.from({ length: 2 + random(12) }, () => letters[random(letters.length)]).join('');
    let ours = true;
    try { parseAddress(text); } catch (e) { assert.ok(e instanceof Mistake); ours = false; }
    assert.equal(ours, isIPv4(text) || isIPv6(text), text);
    if (ours) {
      good++;
      const a = parseAddress(text);
      assert.equal(parseAddress(format(a.version, a.value)).value, a.value, text);
    }
  }
  assert.ok(good > 1000, `${good} good ones`);
});

test('blocks, with a length or a mask', () => {
  assert.equal(show(parseBlock('10.10.0.0/22')), '10.10.0.0/22');
  assert.equal(show(parseBlock('10.10.0.0 255.255.252.0')), '10.10.0.0/22');
  assert.equal(show(parseBlock('10.10.0.0 / 22')), '10.10.0.0/22');
  assert.equal(show(parseBlock('0.0.0.0 0.0.0.0')), '0.0.0.0/0');
  assert.equal(show(parseBlock('2001:db8::/32')), '2001:db8::/32');
  assert.equal(show(parseBlock('10.10.1.77/22', false)), '10.10.0.0/22');
  assert.throws(() => parseBlock('10.10.1.0/22'), /Did you mean 10\.10\.0\.0\/22/);
  for (const bad of ['10.0.0.0', '10.0.0.0/33', '10.0.0.0/', '10.0.0.0/a', '::/129', '10.0.0.0 255.0.255.0', '10.0.0.0 0.0.0.255', '10.0.0.0/8/8', '10.0.0.0/255.0.0.1']) assert.throws(() => parseBlock(bad), Mistake, bad);
});

test('masks and usable addresses', () => {
  const b = (t: string) => parseBlock(t);
  for (const [block, m, w, first, end, count] of [
    ['192.168.1.64/26', '255.255.255.192', '0.0.0.63', '192.168.1.65', '192.168.1.126', 62], ['10.0.0.0/8', '255.0.0.0', '0.255.255.255', '10.0.0.1', '10.255.255.254', 16777214],
    ['10.0.0.4/30', '255.255.255.252', '0.0.0.3', '10.0.0.5', '10.0.0.6', 2], ['10.0.0.4/31', '255.255.255.254', '0.0.0.1', '10.0.0.4', '10.0.0.5', 2], ['10.0.0.4/32', '255.255.255.255', '0.0.0.0', '10.0.0.4', '10.0.0.4', 1],
  ] as const) {
    const u = usable(b(block));
    assert.deepEqual([mask(b(block)), wildcard(b(block)), format(4, u.first), format(4, u.last), Number(u.count)], [m, w, first, end, count]);
  }
  assert.equal(mask(b('0.0.0.0/0')), '0.0.0.0');
  assert.equal(format(6, usable(b('2001:db8::/64')).first), '2001:db8::1');
  assert.equal(usable(b('2001:db8::/127')).count, 2n);
  assert.equal(format(6, last(b('2001:db8::/64'))), '2001:db8::ffff:ffff:ffff:ffff');
});

test('what is inside what', () => {
  const b = parseBlock;
  assert.ok(contains(b('10.0.0.0/8'), b('10.1.0.0/16')) && !contains(b('10.1.0.0/16'), b('10.0.0.0/8')));
  assert.ok(overlap(b('10.1.0.0/16'), b('10.0.0.0/8')) && !overlap(b('10.0.0.0/16'), b('10.1.0.0/16')));
  assert.ok(!contains(b('0.0.0.0/0'), b('::/0')));
  for (const [a, k] of [['10.1.1.1', 'private'], ['172.32.0.1', 'public'], ['172.31.0.1', 'private'], ['8.8.8.8', 'public'], ['224.0.0.5', 'multicast'], ['fe80::1', 'link-local'], ['2001:db8::1', 'for examples in documents'], ['2a00:1450::1', 'public'], ['::', 'no address yet']] as const) assert.equal(kind(parseAddress(a)), k, a);
});
