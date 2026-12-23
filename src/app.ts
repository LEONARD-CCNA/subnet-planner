import { clashes, readList, summarise } from './blocks.ts';
import { cisco, csv } from './exports.ts';
import { around, bits, format, kind, last, mask, Mistake, parseAddress, parseBlock, show, size, usable, wildcard, type Block } from './ip.ts';
import { fromLink, toLink } from './link.ts';
import { makePlan, range, whatIs, type Need, type Plan, type Request } from './plan.ts';
import { question } from './practice.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);

/** Makes an element. Text goes in as text, never as HTML. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e ? Object.assign(e, { [k]: v }) : e.setAttribute(k, String(v));
  e.append(...children);
  return e;
}
const count = (n: bigint | number) => (n > 10n ** 15n ? `2^${n.toString(2).length - 1}` : n.toLocaleString('en'));
const say = (e: unknown) => { if (!(e instanceof Mistake)) throw e; return e.message; };

const EXAMPLE: Request = {
  block: '10.10.0.0/22', growth: 10, shortLinks: false,
  needs: [{ name: 'Students Wi-Fi', hosts: 400, vlan: 30 }, { name: 'Labs', hosts: 110, vlan: 20 }, { name: 'Staff', hosts: 55, vlan: 10 }, { name: 'Servers', hosts: 12, vlan: 5, fixed: '10.10.3.0' }, { name: 'Cameras', hosts: 24, vlan: 40 }, { name: 'Link to town campus', hosts: 2 }],
};

// ---- Plan

let plan: Plan | undefined;

function addRow(need: Partial<Need> = {}): HTMLTableRowElement {
  const box = (name: string, value: unknown, props: Record<string, unknown> = {}) => el('td', {}, el('input', { name, value: value ?? '', 'aria-label': props['placeholder'], autocomplete: 'off', spellcheck: false, ...props }));
  const row = el('tr', {}, box('name', need.name, { placeholder: 'Name', maxLength: 60 }), box('hosts', need.hosts, { placeholder: 'Addresses', type: 'number', min: 1 }), box('vlan', need.vlan, { placeholder: 'VLAN', type: 'number', min: 1, max: 4094 }),
    box('fixed', need.fixed, { placeholder: 'Keep at', className: 'mono' }), el('td', {}, el('button', { type: 'button', title: 'Remove this network', onclick: () => { row.remove(); update(); } }, 'Remove')));
  $('needs').append(row);
  return row;
}

function request(): Request {
  const needs = [...document.querySelectorAll('#needs tr')].map((row): Need => {
    const value = (name: string) => row.querySelector<HTMLInputElement>(`[name=${name}]`)!.value.trim();
    return { name: value('name'), hosts: Number(value('hosts')), ...(value('vlan') && { vlan: Number(value('vlan')) }), ...(value('fixed') && { fixed: value('fixed') }) };
  });
  return { block: input('block').value, growth: Number(input('growth').value), shortLinks: input('short').checked, needs: needs.filter(n => n.name || n.hosts || n.fixed) };
}

function load(r: Request): void {
  input('block').value = r.block;
  input('growth').value = String(r.growth);
  input('short').checked = r.shortLinks;
  $('needs').replaceChildren();
  r.needs.forEach(addRow);
  update();
}

function update(): void {
  const r = request();
  history.replaceState(null, '', `#${toLink(r)}`);
  $('did').textContent = '';
  try {
    plan = makePlan(r);
    $('mistake').hidden = true;
    $('result').hidden = false;
    $('result').classList.remove('stale');
    draw(plan);
    ask();
  } catch (e) {
    $('mistake').textContent = say(e);
    $('mistake').hidden = false;
    $('result').hidden = !plan; // the last good plan stays in view, faded, while something is half typed
    $('result').classList.add('stale');
  }
}

interface Piece { block: Block; name: string; used: number }

/** Draws the space as four lines, so that small networks beside a big one can still be seen. */
function drawMap(p: Plan): void {
  const pieces: Piece[] = [...p.networks.map(n => ({ block: n.block, name: n.need.name, used: Number(BigInt(n.need.hosts) * 100n / (n.usable || 1n)) })), ...p.free.map(block => ({ block, name: 'free', used: 0 }))].sort((a, b) => (a.block.base < b.block.base ? -1 : 1));
  const cut = Math.min(2, bits(p.whole.version) - p.whole.prefix);
  const line = size(p.whole) >> BigInt(cut);
  const lines = Array.from({ length: 2 ** cut }, (_, i) => {
    const from = p.whole.base + line * BigInt(i), to = from + line - 1n;
    return el('div', { className: 'line' }, ...pieces.filter(x => x.block.base <= to && last(x.block) >= from).map(x => {
      const a = x.block.base > from ? x.block.base : from, b = last(x.block) < to ? last(x.block) : to;
      const e = el('div', { className: `piece ${x.name === 'free' ? 'free' : ''}`, title: `${x.name}: ${show(x.block)}` }, el('b', {}, x.name), show(x.block));
      e.style.flexGrow = String(Number((b - a + 1n) * 1000n / line) || 1);
      e.style.flexBasis = '0';
      e.style.setProperty('--used', `${x.used}%`);
      return e;
    }));
  });
  $('map').replaceChildren(...lines);
  $('map').setAttribute('aria-label', `The space in ${show(p.whole)}: ${pieces.map(x => `${x.name} ${show(x.block)}`).join(', ')}`);
}

function draw(p: Plan): void {
  const v4 = p.whole.version === 4;
  const taken = p.networks.reduce((n, x) => n + size(x.block), 0n);
  $('whole').textContent = show(p.whole);
  $('sum').textContent = `${count(taken)} of ${count(size(p.whole))} addresses in ${p.networks.length} network${p.networks.length === 1 ? '' : 's'}, ${p.free.length ? `${count(size(p.whole) - taken)} free` : 'none free'}`;
  $('legend').textContent = 'Each line is a quarter of the block. The darker part of a network is what you need now.';
  drawMap(p);
  const head = ['Network', 'VLAN', 'Block', ...(v4 ? ['Mask'] : []), 'Router', 'Addresses for devices', 'Needed', 'Room for'];
  const rows = p.networks.map(n => el('tr', {}, el('td', {}, n.need.name), el('td', {}, String(n.need.vlan ?? '')), el('td', { className: 'mono' }, show(n.block)), ...(v4 ? [el('td', { className: 'mono' }, mask(n.block))] : []),
    el('td', { className: 'mono' }, format(p.whole.version, n.gateway)), el('td', { className: 'mono' }, range(n)), el('td', { className: 'n' }, count(n.need.hosts)), el('td', { className: 'n' }, count(n.usable))));
  const free = p.free.map(b => el('tr', { className: 'free' }, el('td', {}, 'free'), el('td'), el('td', { className: 'mono' }, show(b)), ...(v4 ? [el('td', { className: 'mono' }, mask(b))] : []), el('td'), el('td'), el('td'), el('td', { className: 'n' }, count(usable(b).count))));
  $('table').replaceChildren(el('thead', {}, el('tr', {}, ...head.map((h, i) => el('th', { className: i >= head.length - 2 ? 'n' : '' }, h)))), el('tbody', {}, ...rows, ...free));
  if (!$('code').hidden) $('code').textContent = cisco(p);
}

function ask(): void {
  const form = $<HTMLFormElement>('ask'), text = new FormData(form).get('address') as string;
  let answer = '';
  if (text && plan) try { answer = `It's ${whatIs(plan, text)}.`; } catch (e) { answer = say(e); }
  form.querySelector('output')!.textContent = answer;
}

$('add').onclick = () => addRow().querySelector('input')!.focus();
$('plan').addEventListener('input', e => { if ((e.target as HTMLElement).closest('#ask')) ask(); else update(); });
$<HTMLFormElement>('ask').onsubmit = e => e.preventDefault();
$('print').onclick = () => print();
$('config').onclick = () => { if (!plan) return; $('code').hidden = !$('code').hidden; $('code').textContent = cisco(plan); };
$('save').onclick = () => {
  if (!plan) return;
  const a = el('a', { href: URL.createObjectURL(new Blob([csv(plan)], { type: 'text/csv' })), download: 'subnets.csv' });
  a.click();
  URL.revokeObjectURL(a.href);
};
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); $('did').textContent = 'Copied.'; } catch { $('did').textContent = "The browser didn't allow it. The page's address is the link: copy that."; }
};

// ---- Look up

function look(): void {
  const facts: [string, string][] = [];
  try {
    const text = input('one').value.trim();
    const a = parseAddress(text.split(/[/\s]/)[0]!);
    const b = /[/\s]/.test(text) ? parseBlock(text, false) : around(a.version, a.value, bits(a.version));
    const u = usable(b);
    facts.push(['Address', format(a.version, a.value)], ['Kind', kind(a)], ['Network', show(b)]);
    if (a.version === 4) facts.push(['Mask', mask(b)], ['Wildcard', wildcard(b)]);
    if (a.version === 4 && b.prefix < 31) facts.push(['Broadcast', format(4, last(b))]);
    facts.push(['Addresses for devices', `${format(a.version, u.first)} - ${format(a.version, u.last)}`], ['How many', count(u.count)]);
    if (a.version === 4) facts.push(['In binary', a.value.toString(2).padStart(32, '0').replace(/(.{8})(?=.)/g, '$1.')]);
    if (b.prefix > 0) facts.push(['Next one like it', last(b) + 1n < 1n << BigInt(bits(a.version)) ? show({ ...b, base: last(b) + 1n }) : 'none, this is the last']);
  } catch (e) { facts.push(['', say(e)]); }
  $('facts').replaceChildren(...facts.flatMap(([k, v]) => [el('dt', {}, k), el('dd', { className: k === 'Kind' ? '' : 'mono' }, v)]));
}
input('one').oninput = look;

// ---- Lists

function lists(): void {
  const list = (title: string, lines: string[]) => [el('h3', {}, title), el('div', { className: 'mono' }, ...lines.flatMap(l => [l, el('br')]))];
  try {
    const blocks = readList($<HTMLTextAreaElement>('many').value);
    const less = summarise(blocks), shared = clashes(blocks);
    const total = less.reduce((n, b) => n + size(b), 0n);
    $('answers').replaceChildren(...(blocks.length ? [...list(`The same addresses in the fewest blocks: ${less.length}, with ${count(total)} addresses`, less.map(show)),
      ...(shared.length ? list('These share addresses', shared.map(([a, b]) => (show(a) === show(b) ? `${show(a)} is there twice` : `${show(b)} is inside ${show(a)}`))) : [el('h3', {}, 'No two of them share addresses.')])] : []));
  } catch (e) { $('answers').replaceChildren(el('p', { role: 'alert' }, say(e))); }
}
$('many').oninput = lists;

// ---- Practise

let q = question(), tried = false, right = 0, asked = 0;
function next(): void {
  q = question();
  tried = false;
  const box = $<HTMLFormElement>('quiz').elements.namedItem('answer') as HTMLInputElement;
  $('question').textContent = q.ask;
  box.value = '';
  box.placeholder = q.like;
  $('verdict').textContent = '';
}
$<HTMLFormElement>('quiz').onsubmit = e => {
  e.preventDefault();
  const given = new FormData($<HTMLFormElement>('quiz')).get('answer') as string;
  if (!given.trim()) return;
  const good = q.right(given);
  if (!tried) { asked++; if (good) right++; } // only the first try counts
  tried = true;
  $('verdict').textContent = good ? `Right. ${q.why}` : `Not quite. It's ${q.answer}. ${q.why}`;
  $('score').textContent = `${right} of ${asked} right.`;
};
$('next').onclick = next;

$('tabs').onclick = e => {
  const tab = (e.target as HTMLElement).dataset['tab'];
  if (!tab) return;
  for (const b of $('tabs').querySelectorAll('button')) { const on = b.dataset['tab'] === tab; b.setAttribute('aria-pressed', String(on)); $(b.dataset['tab']!).hidden = !on; }
};

load(fromLink(location.hash) ?? EXAMPLE);
addEventListener('hashchange', () => load(fromLink(location.hash) ?? EXAMPLE));
look(); lists(); next();
