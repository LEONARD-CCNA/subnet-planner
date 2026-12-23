import { around, contains, format, last, mask, parseAddress, parseBlock, show, size, usable, wildcard, type Block } from './ip.ts';
import { prefixFor } from './plan.ts';

export interface Question { ask: string; /** What the answer should look like. */ like: string; answer: string; right: (given: string) => boolean; why: string }

/** Makes up a subnetting question. `random` gives numbers from 0 up to 1, so that tests can choose. */
export function question(random: () => number = Math.random): Question {
  const int = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
  const pick = <T>(list: T[]): T => list[int(0, list.length - 1)]!;
  const prefix = int(17, 30);
  const value = pick([() => 10n << 24n | BigInt(int(0, 0xffffff)), () => 172n << 24n | BigInt(int(16, 31)) << 16n | BigInt(int(0, 0xffff)), () => 192n << 24n | 168n << 16n | BigInt(int(0, 0xffff))])();
  const b = around(4, value, prefix), u = usable(b);
  const host = `${format(4, value)}/${prefix}`;
  const step = 2 ** ((32 - prefix) % 8 || 8), octet = Math.ceil(prefix / 8);
  const how = `A /${prefix} has the mask ${mask(b)}. In octet ${octet} the networks go up in steps of ${step}, so this one runs from ${format(4, b.base)} to ${format(4, last(b))}.`;
  const address = (ask: string, answer: bigint): Question => ({ ask, like: '10.0.0.1', answer: format(4, answer), why: how, right: g => { try { return parseAddress(g).value === answer; } catch { return false; } } });
  const count = (ask: string, answer: bigint, why: string): Question => ({ ask, like: '100', answer: String(answer), why, right: g => g.replace(/[\s,]/g, '') === String(answer) });
  const other = random() < 0.5 ? b.base + BigInt(int(0, Number(size(b)) - 1)) : (value ^ size(b)) & 0xffffffffn;

  return pick([
    () => address(`What is the network address of ${host}?`, b.base),
    () => address(`What is the broadcast address of ${host}?`, last(b)),
    () => address(`What is the first address a device can have in the network of ${host}?`, u.first),
    () => address(`What is the last address a device can have in the network of ${host}?`, u.last),
    () => ({ ...address(`Write /${prefix} as a mask.`, parseAddress(mask(b)).value), like: '255.255.0.0', why: `${prefix} ones and then ${32 - prefix} zeros make ${mask(b)}.` }),
    () => ({ ...address(`What is the wildcard mask for a /${prefix}?`, parseAddress(wildcard(b)).value), like: '0.0.255.255', why: `It's the mask ${mask(b)} turned round: take each number away from 255.` }),
    () => count(`How many devices fit in a /${prefix}?`, u.count, `${32 - prefix} bits are left for devices. 2 to the power of ${32 - prefix} is ${size(b)}, less the network and broadcast addresses.`),
    () => {
      const hosts = int(3, 2000), need = prefixFor(4, hosts);
      return {
        ask: `What is the smallest network, as a /length, with room for ${hosts} devices?`, like: '/24', answer: `/${need}`, right: (g: string) => g.trim().replace(/^\//, '') === String(need),
        why: `A /${need} has room for ${2 ** (32 - need) - 2}, and a /${need + 1} for only ${2 ** (31 - need) - 2}.`,
      };
    },
    () => {
      const yes = contains(b, { version: 4, value: other });
      return { ask: `Are ${host} and ${format(4, other)}/${prefix} in the same network?`, like: 'yes or no', answer: yes ? 'yes' : 'no', right: (g: string) => g.trim().toLowerCase().startsWith(yes ? 'y' : 'n'), why: `${how} ${format(4, other)} is ${yes ? 'inside' : 'outside'} that.` };
    },
    () => {
      const two: Block[] = [around(4, b.base, prefix - 1)].flatMap(p => [{ ...p, prefix }, { ...p, prefix, base: p.base + size(b) }]);
      const sum = around(4, b.base, prefix - 1);
      return { ask: `Which single network covers exactly ${two.map(show).join(' and ')}?`, like: '10.0.0.0/23', answer: show(sum), right: (g: string) => { try { return show(parseBlock(g)) === show(sum); } catch { return false; } }, why: `They sit side by side, and the first one starts where a /${prefix - 1} can start.` };
    },
  ])();
}
