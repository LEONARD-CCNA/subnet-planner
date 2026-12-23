# subnet-planner

Say which networks you need and how many devices each has, and it fits them into your block of addresses with the least waste (VLSM). It draws the space, lists every network with its mask, router and usable addresses, and gives you the result as CSV or as a start for a Cisco config. It also looks up single addresses, sums up lists of blocks, and has subnetting questions to practise with. IPv4 and IPv6.

It's one HTML file of about 30 KB. Everything happens on the page, so it works from a USB stick with no network, which is when you tend to need it.

![A /22 divided into six networks](docs/plan.png)

## Try it

```bash
npm install
npm run build
```

Then open `dist/index.html` in a browser. There's nothing to run and nothing to host.

## What it does

**Plan.** Networks go in from the biggest to the smallest, each into the smallest gap that takes it. A network that's in use already can be kept where it is, and the rest goes round it. You can ask for room to grow, and for a /31 on links between two routers. If something doesn't fit, it says why and how big a block would do.

The plan is in the page's address, so a bookmark saves it and a link shares it. The part after `#` never leaves the browser.

**Look up.** Type `192.168.10.77/26` or `10.1.2.3 255.255.240.0` and see the network, broadcast, range, wildcard mask, what kind of address it is, and its bits.

**Lists.** Paste blocks, addresses and ranges. It gives the fewest blocks that hold exactly the same addresses, which is what you'd advertise in a routing protocol or write in an access list, and points out the ones that share addresses.

**Practise.** Ten kinds of question, from "what is the broadcast address of 172.16.44.9/21?" to summarising two networks, with the working shown after each answer.

![A practice question with its explanation](docs/practice.png)

## Is it right?

Subnetting is easy to get nearly right, so the tests don't only check examples:

- 200,000 random strings are read as addresses, and the answer has to agree with Node's own parser each time.
- 4,000 random plans in a small block are checked for overlaps and lost addresses. Whenever the planner says that something doesn't fit, a slow search through every arrangement has to agree that it's impossible.
- 2,000 random lists are summarised, and every address is compared one by one before and after.

## Limits

- The Cisco config is a starting point: VLANs, interfaces, DHCP pools and OSPF in one area. It has no trunks, no access lists and no passwords. Read it through, and don't paste it into something that's running.
- For IPv6 every network gets a /64, as is usual, and no DHCP is written.
- It plans once. It doesn't keep a record of which device has which address. For that, look at NetBox or phpIPAM.

## How it's built

TypeScript without a framework, packed into one file by esbuild. The parts that calculate (`ip.ts`, `blocks.ts`, `plan.ts`, `practice.ts`) know nothing about the page, and addresses are whole numbers of 32 or 128 bits, so both versions of IP go through the same code.

```bash
npm run check
npm test
```

CI also opens the finished page in Chrome and checks that a plan shows up.

## Licence

MIT
