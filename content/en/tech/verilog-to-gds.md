---
author: "Harshanu"
title: "I Turned 334 Lines of Verilog Into a GDS File"
date: 2026-12-20
description: "An IT guy's first go at chip design: AES-256 and SHA-256 in Verilog, pushed all the way to a real GDSII layout with Yosys, OpenROAD and OpenLane2 on sky130. What the layers and pins actually are, and how to check the hardware against OpenSSL yourself."
tags: ["verilog", "openlane", "yosys", "openroad", "sky130", "klayout", "asic", "aes", "sha256", "gdsii"]
thumbnail: https://photos.harshanu.space/api/v1/t/9ba23aa8477ff5486c503388f1cb1f879e29fc83/081gaa0s/fit_1280
---

## Introduction

I trained as an Electronics and Communication engineer, then spent the next thirteen and a half years doing infrastructure and software, and recently got curious about what is actually under all the crypto I use every day. Not the maths — I'm fine with the maths — the *silicon*.

So I wrote some Verilog. AES-256 and SHA-256, 334 lines total. Then I pushed it all the way through the open-source tool chain until it came out the other end as a **GDS file**: 169 MB of polygons that describe, to a few tens of nanometres, where every transistor and every wire would sit on a piece of sky130 silicon.

None of this is production grade. It is not tape-out ready, it misses several things a real chip needs, and the timing only closes at the typical corner. But the file is real, the geometry came out of my own laptop, and if you point KLayout at it you can see the power grid and the ports and all 147,212 of the placed cells. That felt worth writing down, mostly for me, and a bit for you.

## First, the words

Crypto vocabulary is genuinely messy, and it tripped me up when I started reading hardware forums. Here is the table I wish someone had handed me.

| Algorithm | Category | Key type | Main job | Typical use |
|---|---|---|---|---|
| AES | Symmetric encryption | Shared secret key | Hide data (confidentiality) | Disk encryption, TLS payloads, VPNs |
| SHA-256 | Cryptographic hash | None | Fingerprint / integrity check | Checksums, blockchains, password hashing (with KDFs) |
| HMAC | Message Authentication Code | Shared secret key | Verify message wasn't altered and came from a peer | API request signing, session tokens |
| RSA | Asymmetric (public-key) | Public + private key | Key exchange, signatures (legacy/compat encryption) | Certificates, SSH/TLS compatibility, legacy systems |
| ECDSA | Digital signature | Public + private key | Prove identity/authenticity | TLS certs, hardware tokens, blockchain txns |
| Ed25519 | Digital signature | Public + private key | Fast, modern signatures with fewer footguns | SSH keys, software updates, modern protocols |

The GDS I made implements the first two rows. That's it. No RSA, no ECDSA, no Ed25519 — those would have taken several more hours and I wasn't interested enough. Also worth saying: this is not an attempt at being *more* secure, or post-quantum, or an alternative to anything. It's for fun, and to find out how things work under the hood.

## How a chip gets made, in words a software person already knows

This was the single most useful thing I figured out, so here it is as one picture.

![The path from Verilog to GDSII: RTL, simulation, synthesis with Yosys, floorplan and place-and-route with OpenROAD, and the resulting GDSII, with the PDK, signoff checks and "what a netlist is not" alongside.](https://photos.harshanu.space/api/v1/t/ded674697cba2b48f8de4405072ec43a8f022564/081gaa0s/fit_1920)

The mapping I'd use:

| Chip design | The software thing it actually is |
|---|---|
| RTL (Verilog) | Source code — but it describes *parallel hardware*, not steps |
| Testbench + simulator | Unit tests you run on your laptop |
| Synthesis (Yosys) | The compiler: turns code into a lower-level representation |
| Netlist | Object files: correct, portable, useless on its own |
| Floorplan / place & route (OpenROAD) | Linker *and* loader, except the address space is square millimetres |
| PDK (sky130) | The target architecture plus libc — you can't retarget without it |
| DRC / LVS / STA | CI gates: does it build, does it match, does it meet the SLO |
| GDSII | The release binary, and its container digest is a SHA-256 |

The thing that surprised me is the last row. A netlist is **not** a program. There is no fetch, no decode, no execute. An AES round in my design is a lump of NAND and XOR cells and flip-flops that is expected to settle down within one clock period, all at once. Every "instruction" is permanently wired. That is why the build takes hours instead of seconds — the tools are doing geometry and physics, not codegen.

## Opening the file

The GDS came out of an OpenLane2 ClassicFlow run on 19 December. Reading it back with a small parser I wrote (all 169 MB, no EDA tool involved):

| What | Number |
|---|---|
| Cells defined in the file | 228 |
| Instances placed in the top cell | 147,212 |
| BOUNDARY (polygon) elements | 2,411,645 |
| PATH elements (the VPWR / VGND straps) | 461 |
| TEXT labels | 57,374 |
| Total records | 13,469,483 |
| Die | 1077.3 x 1088.1 um |
| sha256 of the GDS | `63aa9b19...4566` |

One detail I liked: **99.89%** of those 2.4 million polygons are plain rectangles. Only 2,693 are genuinely multi-cornered shapes. A chip layout is, overwhelmingly, axis-aligned boxes.

![The whole die from crypto_top.gds, every mask layer painted in sky130 stack order.](https://photos.harshanu.space/api/v1/t/9ba23aa8477ff5486c503388f1cb1f879e29fc83/081gaa0s/fit_1280)

## The layers

sky130 gives you a stack of mask layers, each identified by a `(layer, datatype)` pair that you read straight out of the GDS. This file uses 33 of them, and the datatype tells you what kind of shape it is: `/20` is the drawing itself (1.85 million of them), `/44` is a cut or implant opening (561 thousand), `/16` marks a pin, and text labels sit on the metal layer with a text-type of 5.

| Layer | G/D | What it is |
|---|---|---|
| nwell | 64/20 | A doped region that hosts PMOS transistors |
| diff | 65/20 | Doped silicon — source and drain |
| tap | 65/44 | Substrate contacts tied to ground |
| poly | 66/20 | Polysilicon gates. Where poly crosses diff, you get a transistor |
| licon1 | 66/44 | Contact cut from diff/poly up to li1 |
| li1 | 67/20 | Local interconnect, the "wires inside the cell" layer |
| mcon | 67/44 | Contact cut from diffusion up to li1 |
| met1 ... met5 | 68/20 ... 72/20 | The five real metal layers, via cuts at 68/44, 69/44, 70/44, 71/44 |

Here is met1, first metal, on its own:

![met1 (68/20) alone, a 70 um window at about 47 nm per pixel, showing the dense local routing and the via enclosure stubs.](https://photos.harshanu.space/api/v1/t/a164fed3979adc66ef7b46de089f7b21a2269a7e/081gaa0s/fit_1280)

and here is poly, which is where the actual switching happens:

![poly (66/20) alone: polysilicon gates running across the diffusion strips.](https://photos.harshanu.space/api/v1/t/6f0ed1498b6fc79f3b2e4545116e2d7370a47cf6/081gaa0s/fit_1280)

Took me a while to spot that the dense little 320 x 60 nm rectangles all over met1 are not slivers or garbage. They are the metal that has to extend around each via. OpenROAD emits the enclosure as its own rectangle next to the wire, which is why the layer looks like a mess of confetti until you render the vias on top of it. Individually those boxes are far below the minimum width; the *union* is what the foundry measures, which is how DRC still comes back at zero.

I'll be honest about one thing here. My first attempts at rendering this came out looking like corrupted video. That was my fault twice over: first, I hadn't normalised rectangle corners after a mirrored cell placement, so every R180 and M* instance collapsed to a single pixel; second, li1 alone covers about 113% of its own window in area (it's an overlapping strap field), so painting all the metals opaquely on top of each other is guaranteed to give you a solid sheet at any scale. Every useful picture below is either one layer at a time, or a group of layers that don't physically overlap.

![Twenty six microns with the metal taken away: nwell, diffusion, taps, poly gates and their contacts.](https://photos.harshanu.space/api/v1/t/9c6bd6eecb89776f7602e1e72e7209b117378250/081gaa0s/fit_1280)

![The met4 / via4 / met5 power grid across the whole core, with 1.6 um VPWR and VGND straps.](https://photos.harshanu.space/api/v1/t/916553e6f46dcc9104e2de58950b6a81deac1432/081gaa0s/fit_1280)

## The pins

A port on a chip is just a bit of metal, marked as a pin, that the wire bond or the bump will land on. I pulled the port geometry out of the DEF and matched it to the GDS:

| Signal | Count | Layer |
|---|---|---|
| clk, rst_n, we, re | 4 | input |
| addr[7:0] | 8 | input |
| wdata[31:0] | 32 | input |
| rdata[31:0] | 32 | output |
| busy, irq | 2 | output |
| VPWR, VGND | 2 | inout, on met5 |

Eighty ports, 106 pin shapes. 47 of them are on met2 — 28 along the top edge, 18 along the bottom, one in the corner — 31 sit on met3 down the left edge, and the two power nets are met5 straps running the length of the die with met4 feeding them.

![The west edge of the die with named ports on met3: addr[0..7], clk, busy and part of the rdata bus.](https://photos.harshanu.space/api/v1/t/__PP_PORTSW__/081gaa0s/fit_2048)

Nothing about that is clever, but naming the pins made the layout click for me in a way the raw polygons hadn't. The design is a memory-mapped block: write a key, write a block, poke a start bit, wait for `irq`, read the answer back. It looks exactly like a char device driver's register layout, because that's what it is.

## The video

About twenty-four seconds, no audio, just moving through the file: arrive at the die, dive in, walk the mask layers one at a time, land on the ports, back out. Three of those stops &mdash; mcon, via, met5 &mdash; go almost black, and that is not the renderer giving up on me. A via is 150 nm square and there are only 726 of them inside the 70 um window, which is 0.3% of its area. A single contact mask really is mostly empty background; the density only shows up once you paint the metal above and below it together.

<figure class="text-center">
  <video controls playsinline preload="metadata" style="width:100%;max-width:100%;border-radius:6px"
         poster="https://photos.harshanu.space/api/v1/t/__PP_POSTER__/081gaa0s/fit_1280">
    <source src="https://photos.harshanu.space/api/v1/videos/06a4780aa74aa0ab7cde970b32c816aecaa191df/081gaa0s/avc" type="video/mp4">
    If it won't start here, <a href="https://photos.harshanu.space/api/v1/videos/06a4780aa74aa0ab7cde970b32c816aecaa191df/081gaa0s/avc">grab the mp4</a> &mdash; 31 MB, no login needed.
  </video>
  <figcaption><code>crypto_top.gds</code>, 24.4 s, 1280x720, silent. Rendered from the GDS with a
  Python parser, no EDA tool in the loop.</figcaption>
</figure>

## Try it yourself

The whole bundle is a zip: the GDS, my Verilog, the two testbenches, the gate-level netlist, the DEF/LEF, `metrics.json` and a small GDSII reader.

> Download: **[crypto-gds-demo.zip](https://cloud.harshanu.space/public.php/dav/files/SBRmBJZYEsRTG33/?accept=zip)** &mdash; 35,385,733 bytes (34 MB)
> sha256: `44383db14098ed31458390bad68203e0bbea634ccfab9c49cffb74fb6862b39c`

```shell
unzip crypto-gds-demo.zip
cd crypto-gds-demo
```

You need Icarus Verilog for the simulation and OpenSSL to act as the reference implementation.

```shell
sudo apt install iverilog        # Debian / Ubuntu
brew install icarus-verilog      # macOS
```

### AES-256

Pick a random key and a random block, get the expected ciphertext from OpenSSL, then ask the hardware.

```shell
iverilog -g2005 -o /tmp/tb_ecb_one.vvp \
  rtl/aes256.v rtl/sha256.v rtl/crypto_top.v sim/tb_ecb_one.v

KEY=$(openssl rand -hex 32)
PT=$(openssl rand -hex 16)
printf '%s' "$KEY" > /tmp/key.hex
printf '%s' "$PT"  > /tmp/pt.hex
printf '%s' "$PT" | xxd -r -p \
  | openssl enc -aes-256-ecb -K "$KEY" -nopad -nosalt \
  | xxd -p -c 32 | tee /tmp/exp.hex
vvp /tmp/tb_ecb_one.vvp
```

That last line is what this actually looks like on my machine:

```text
GOT    ct=cea24c66ff3b9467973def16ed87a94a
EXPECT ct=cea24c66ff3b9467973def16ed87a94a
OPENSSL_VS_HARDWARE: PASS
sim/tb_ecb_one.v:62: $finish called at 550000 (1ps)
```

### SHA-256

Same idea with a digest. The hardware does one 512-bit block per launch and the testbench does the FIPS-180-4 padding, because that is exactly how real SHA accelerators expose themselves.

```shell
iverilog -g2005 -o /tmp/tb_sha_one.vvp \
  rtl/aes256.v rtl/sha256.v rtl/crypto_top.v sim/tb_sha_one.v

head -c 137 /dev/urandom > /tmp/msg.bin
xxd -p -c1 /tmp/msg.bin > /tmp/msg.hex
openssl dgst -sha256 -binary /tmp/msg.bin \
  | xxd -p -c 64 | tr -d '\n' > /tmp/exp_sha.hex
vvp /tmp/tb_sha_one.vvp
```

```text
MSG      len=137 bytes -> 3 SHA-256 block(s)
GOT      sha256=bf980623c90446d80ec04b7855699aed3011bd871b3f87d775ada5018a3d6872
EXPECT   sha256=bf980623c90446d80ec04b7855699aed3011bd871b3f87d775ada5018a3d6872
OPENSSL_VS_HARDWARE: PASS
sim/tb_sha_one.v:85: $finish called at 3280000 (1ps)
```

Or just run `./verify.sh`, which does both with fresh random inputs every time.

The reason I liked doing it this way is that nothing is hardcoded. There is no golden vector baked into the testbench — the reference comes from the OpenSSL that's already on the box, so the check is "did I implement the spec the same way the boring, heavily-audited implementation did". The full suite behind this post is 26 AES vectors and 19 SHA messages, and I ran all of them twice: once against the RTL, and once against the *routed gate-level netlist* with the real sky130 cell models, which takes 47.85 seconds instead of 0.23. Both pass with zero mismatches.

## What this is not

Worth being straight about, because a DRC-clean report is easy to mistake for "done".

- **Only ECB, one block at a time.** No CBC/CTR/GCM, no decryption path, no padding logic, no HMAC. ECB is the mode you should never use; it's here because it's the shortest one that shows you the datapath.
- **No RSA, ECDSA or Ed25519.** Those need modular arithmetic or elliptic curve math, which is a different and much larger animal.
- **Timing closes at typical and fails at slow.** Setup slack is **+28.17 ns** at `tt` (19.29 MHz) but **−18.57 ns** at `ss_100C_1v60`, which tops out around 10.15 MHz. A real signoff would want every corner.
- **204 antenna nets still violate**, even after the flow inserted 1,370 protection diodes. Also 4,926 max-slew, 367 max-fanout and 81 max-cap warnings.
- **Physically wasteful.** 45.7% utilisation, and only 54,394 of the 147,212 cells in the final netlist are logic or buffers &mdash; 36.9%. The other 92,818 got added by the flow, not by me: 52,950 decapacitors to keep the supply quiet, 22,344 fillers to keep the rows continuous, 16,154 substrate taps and 1,370 antenna diodes. Two out of every three cells on this die exist for a reason that has nothing to do with SHA-256.
- **Pointlessly slow compared to software.** At the typical corner this does about 15.43 MB/s of AES-256 and 17.89 MB/s of SHA-256. OpenSSL 3.5.5 on my i5-1245U, using AES-NI and SHA-NI, does 8.71 GB/s and 2.00 GB/s. The laptop is roughly **564x** and **112x** faster. A hardware accelerator is supposed to beat a CPU; mine doesn't, because it has no pipeline, no key schedule caching and one block in flight.

And the P&R run took 8,295 seconds — about two hours and eighteen minutes — which is why my "several extra hours" for public-key crypto was not a joke.

## Why I'd do it again

Two hours of routing and I understand `ssh-keygen -lf` better than a decade of using it did. The SHA-256 core in this file reproduces the fingerprints of real SSH ed25519 blobs and X.509 certificates, byte for byte, from the netlist that describes the metal. There is something satisfying about a piece of geometry being able to check a signature.

If you come at this from the infra side, the honest advice is: budget for the build times, don't expect to understand placement on day one, and read the PDK's layer table early — it answers about half the questions you'll have.

## Disclaimer

Part of this work was assisted by AI. The GDSII parsing and rendering scripts used to produce the images and the video in this post were written with AI assistance, and I checked their output against KLayout. The Verilog, the flow configuration, the verification vectors, the decisions about what to include and the writing are mine. Anything in here that is wrong is wrong because I got it wrong.
