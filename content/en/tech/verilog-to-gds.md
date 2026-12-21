---
author: "Harshanu"
title: "From 334 Lines of Verilog to a Sky130 Chip Layout"
date: 2026-12-20
description: "AES-256 and SHA-256 pushed through Yosys, OpenROAD and OpenLane2 onto sky130. What a real chip layout, its mask layers and pins actually mean — and how to check the design byte-for-byte against OpenSSL."
tags: ["verilog", "openlane", "yosys", "openroad", "sky130", "klayout", "asic", "aes", "sha256", "gdsii"]
thumbnail: https://photos.harshanu.space/api/v1/t/9ba23aa8477ff5486c503388f1cb1f879e29fc83/081gaa0s/fit_1280
---

## Introduction

I trained as an Electronics and Communication engineer, then spent the next thirteen and a half years doing infrastructure and software, and recently got curious about what is actually under all the crypto I use every day. Not the maths — I'm fine with the maths — the *silicon*.

So I wrote some Verilog: AES-256, SHA-256 and the register-bus glue between them — 334 lines across three files. Then I pushed it through the open-source tool chain until it came out the other end as a **GDS file**: 169 MB of polygons that describe, down to the nanometre, where every transistor and every wire would sit on a piece of sky130 silicon.

It will never be fabricated. But the file is real, the geometry came out of my own laptop, and if you point KLayout at it you can see the power grid, the ports and all 147,212 placed cells. That felt worth writing down, mostly for me, and a bit for you.

<div style="margin:1.6rem 0;padding:.9rem 1rem;border-left:4px solid rgba(217,119,6,.85);border-radius:.55rem;background:rgba(217,119,6,.08);font-size:.95em">
<strong>Heads up:</strong> this is a hobby chip, not tape-out-ready silicon. It does AES-256 (ECB, encrypt-only) and SHA-256 only, misses the slow timing corner, and has no side-channel hardening. ECB is here only as the simplest single-block demo: never use ECB for real data, because identical plaintext blocks give identical ciphertext. Real systems use an authenticated mode such as AES-GCM. <a href="#what-this-is-not">What this is not &darr;</a>
</div>

## First, the words

Crypto vocabulary is genuinely messy, and it tripped me up when I started reading hardware forums. Here is the table I wish someone had handed me.

<div style="overflow-x:auto;margin:1.4rem 0">
<table style="width:100%;border-collapse:separate;border-spacing:0;font-size:.92em;line-height:1.45;border:1px solid rgba(128,128,128,.35);border-radius:.65rem;overflow:hidden">
<thead>
<tr style="background:rgba(128,128,128,.12)">
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">Algorithm</th>
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">Category</th>
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">Key</th>
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">Main job</th>
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">Typical use</th>
</tr>
</thead>
<tbody>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22);white-space:nowrap"><strong>AES</strong></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(37,99,235,.12);border:1px solid rgba(37,99,235,.4);font-size:.86em;white-space:nowrap">Symmetric</span></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Shared secret key</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Hide data (confidentiality)</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Disk encryption, TLS payloads, VPNs</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22);white-space:nowrap"><strong>SHA-256</strong></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(147,51,234,.12);border:1px solid rgba(147,51,234,.4);font-size:.86em;white-space:nowrap">Hash</span></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">None</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Fingerprint / integrity check</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Checksums, fingerprints, building block of HMAC, HKDF and PBKDF2 (not a password hash on its own)</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22);white-space:nowrap"><strong>HMAC</strong></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(217,119,6,.12);border:1px solid rgba(217,119,6,.4);font-size:.86em;white-space:nowrap">MAC</span></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Shared secret key</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Verify message wasn't altered and came from a peer</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">API request signing, session tokens</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22);white-space:nowrap"><strong>RSA</strong></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(22,163,74,.12);border:1px solid rgba(22,163,74,.4);font-size:.86em;white-space:nowrap">Asymmetric</span></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Public + private key</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Key transport, signatures (legacy/compat encryption)</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Certificates, SSH/TLS compatibility, legacy systems</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22);white-space:nowrap"><strong>ECDSA</strong></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(13,148,136,.12);border:1px solid rgba(13,148,136,.4);font-size:.86em;white-space:nowrap">Signature</span></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Public + private key</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Prove identity/authenticity</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">TLS certs, hardware tokens, blockchain txns</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;white-space:nowrap"><strong>Ed25519</strong></td>
<td style="padding:.55rem .75rem"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(13,148,136,.12);border:1px solid rgba(13,148,136,.4);font-size:.86em;white-space:nowrap">Signature</span></td>
<td style="padding:.55rem .75rem">Public + private key</td>
<td style="padding:.55rem .75rem">Fast, modern signatures with fewer footguns</td>
<td style="padding:.55rem .75rem">SSH keys, software updates, modern protocols</td>
</tr>
</tbody>
</table>
</div>

The GDS I made implements the first two rows. That's it. No RSA, no ECDSA, no Ed25519 — big-integer and elliptic-curve arithmetic in hardware is a project of its own, and not the one I wanted this time. Also worth saying: this is not an attempt at being *more* secure, or post-quantum, or an alternative to anything. It's for fun, and to find out how things work under the hood.

## How a chip gets made, in words a software person already knows

This was the single most useful thing I figured out, so here it is as one picture.

![The five-stage build pipeline: RTL, simulation, synthesis, place-and-route and GDSII, with each stage's tool, artifact and software-build equivalent. The sky130 PDK sits beneath the five steps as their shared target, not a sixth stage.](https://photos.harshanu.space/api/v1/t/a4100d757996b96afc06f419e2ee4a9753d27318/081gaa0s/fit_1920)

The mapping I'd use: **RTL** is source code — except it describes *parallel hardware*, not steps. A **testbench** is the unit tests you run on your laptop. **Synthesis** (Yosys) is the compiler, and the **netlist** it emits is an object file: correct, portable, useless on its own. **Floorplan and place-and-route** (OpenROAD) is the linker *and* loader, except the address space is square millimetres. The **PDK** (sky130) is the target architecture plus libc — you cannot retarget without it. **DRC, LVS and STA** are the CI gates: does it build, does it match, does it meet the SLO. And **GDSII** is the release binary; its SHA-256 is the digest you put next to the download.

The analogy that surprised me is the last one. A netlist is **not** a program. There is no fetch, no decode, no execute. An AES round in my design is a lump of NAND and XOR cells and flip-flops that is expected to settle down within one clock period, all at once. Every "instruction" is permanently wired. That is why the build takes hours instead of seconds — the tools are doing geometry and physics, not codegen.

## What's inside the block

Before the geometry, the logic. `crypto_top` is a small memory-mapped peripheral: a register file, two independent engines, and a one-shot launcher between them.

![Inside the crypto block: a register file (CTRL, STATUS, KEY0–7, IN0–15, OUT0–7) feeds a launcher that snapshots the inputs and fires a one-cycle go into either the AES-256 engine (17 clocks per block) or the SHA-256 engine (66 clocks per block); the result lands in OUT and irq pulses for one clock.](/images/crypto-top-architecture.png)

**AES-256 is iterative, not unrolled.** There is exactly one round's worth of hardware — 16 S-boxes, ShiftRows (which is just wiring), MixColumns (XORs and a multiply-by-2 in AES's 8-bit finite field) and a 128-bit AddRoundKey — reused under a round counter. One clock loads the plaintext, then AddRoundKey(0), 13 full rounds, a final round without MixColumns, and one clock to latch the ciphertext: **17 clocks per block**. The S-box is a 256-entry `case` table that Yosys turns into gates, not a ROM. The one expensive choice is the key schedule: it is fully combinational, so all 60 round-key words exist at once. That saves storing round keys but costs 52 more S-boxes and a long XOR chain.

**SHA-256 is iterative too.** One compression round per clock over the eight working words `a`–`h`, with the message schedule kept as a 16-word circular buffer that computes `W[t]` on the fly instead of storing all 64. One load clock, 64 rounds, one clock to add the result back into the chaining value: **66 clocks per 512-bit block**. The chaining value `h0`–`h7` survives between launches, so a long message is just repeated launches with `sha_init` set on the first block only. Padding is software's job.

**There is no big central FSM.** Each engine is a counter: idle, load, rounds, done. `crypto_top` arms on a CTRL write, waits for both engines to be idle, copies KEY and IN into private snapshot registers, and fires a one-cycle `go`. The snapshot means software can refill IN while an operation runs. It also costs 768 of the design's 3,509 flip-flops, after Yosys merges the 128 bits the AES and SHA snapshots have in common. When an engine pulses `done`, its result is copied into OUT and `irq` pulses for one cycle. Add two clocks of bus-side launch, and it is 19 clocks from the CTRL write to `irq` for an AES block and 68 for a SHA block — 1.52 µs and 5.44 µs at the 80 ns (12.5 MHz) clock target.

## Opening the file

The GDS came out of an OpenLane2 ClassicFlow run on 19 December. I read it back with a small parser I wrote (no EDA tool involved): 228 cell definitions, 13,469,483 records, and one detail I liked — **99.89%** of the polygons are plain rectangles. Only 2,693 have more than four corners. A chip layout is, overwhelmingly, axis-aligned boxes.

![70 µm of local interconnect — mcon, li1, met1, via and met2 — most of it plain axis-aligned rectangles.](https://photos.harshanu.space/api/v1/t/bf87a53f4b8d5a2ea460747f4f8860d0493f9e69/081gaa0s/fit_1280)

## The layers

sky130 gives you a stack of mask layers, each identified by a `(layer, datatype)` pair that you read straight out of the GDS. This file uses 33 distinct pairs, and the datatype tells you what kind of shape it is: `/20` is the drawing itself (1.85 million shapes), `/44` is a cut or implant opening (561 thousand), `/16` marks a pin (106 top-level pin shapes), and text labels are separate TEXT elements, mostly on metal layers, with text-type 5.

![The sky130 stack used in crypto_top.gds: diff and poly sit under licon1→li1→mcon→met1, and vias climb through met2 to met5. The bottom panels list the front-end layers and the datatype counts.](https://photos.harshanu.space/api/v1/t/d58c4db83138d30abd28ebe79dbf7c1cbe7bc708/081gaa0s/fit_1920)

The front end is where the transistors live: `nwell` (64/20) hosts PMOS, `diff` (65/20) is the source/drain silicon, `tap` (65/44) ties the p-substrate to VGND and the n-well to VPWR, and `poly` (66/20) is the gate — poly crossing diff makes a transistor. `licon1` (66/44) lifts diff or poly to `li1` (67/20), the local cell wire; `mcon` (67/44) lifts li1 to `met1` (68/20). Above that there are five metal layers (`met1`–`met5`, 68/20–72/20) joined by four via cuts (`via`–`via4`, 68/44–71/44).

Here is met1, first metal, on its own:

![met1 (68/20) alone, a 70 µm window at about 47 nm per pixel, showing the dense local routing and the via enclosure stubs.](https://photos.harshanu.space/api/v1/t/a164fed3979adc66ef7b46de089f7b21a2269a7e/081gaa0s/fit_1280)

and here is poly, which is where the actual switching happens:

![poly (66/20) alone: polysilicon gates running across the diffusion strips.](https://photos.harshanu.space/api/v1/t/4fc7dae478051a4884147303fa1f5c37ac7a0b29/081gaa0s/fit_1280)

Took me a while to spot that the dense little 320 x 60 nm rectangles all over met1 are not slivers or garbage. They are the metal that has to extend around each via. OpenROAD emits the enclosure as its own rectangle next to the wire, which is why the layer looks like a mess of confetti until you render the vias on top of it. Individually those boxes are far below the minimum width; the *union* is what the foundry measures, which is how DRC still comes back at zero.

I'll be honest about one thing here. My first attempts at rendering this came out looking like corrupted video. That was my fault twice over: first, I hadn't normalised rectangle corners after a mirrored cell placement, so every R180 and M* instance collapsed to a single pixel; second, li1's shapes alone add up to about 113% of the window's area (they overlap), so painting all the metals opaquely on top of each other gives you a solid sheet. Every useful picture below is either one layer at a time, or a group of layers that don't physically overlap.

![26 µm with the metal taken away: nwell, diffusion, taps, poly gates and their contacts.](https://photos.harshanu.space/api/v1/t/9c6bd6eecb89776f7602e1e72e7209b117378250/081gaa0s/fit_1280)

![The met4 / via4 / met5 power grid across the whole core, with 1.6 µm VPWR and VGND straps.](https://photos.harshanu.space/api/v1/t/916553e6f46dcc9104e2de58950b6a81deac1432/081gaa0s/fit_1280)

## The pins

A port on a block is just a bit of metal, marked as a pin, where a router in a larger chip would connect. (Real package bond pads are far bigger.) I pulled the port geometry out of the DEF and matched it to the GDS:

<div style="overflow-x:auto;margin:1.4rem 0">
<table style="width:100%;border-collapse:separate;border-spacing:0;font-size:.92em;line-height:1.45;border:1px solid rgba(128,128,128,.35);border-radius:.65rem;overflow:hidden">
<thead>
<tr style="background:rgba(128,128,128,.12)">
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">Signal</th>
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">Pins</th>
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">Direction</th>
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">Where</th>
</tr>
</thead>
<tbody>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)"><code>clk</code>, <code>rst_n</code>, <code>we</code>, <code>re</code></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">4</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">input</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">met3 (3); <code>re</code> on met2, bottom-left corner</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)"><code>addr[7:0]</code></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">8</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">input</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">met3, left edge</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)"><code>wdata[31:0]</code></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">32</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">input</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">met2 (25), met3 (7)</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)"><code>rdata[31:0]</code></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">32</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">output</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">met2 (21), met3 (11)</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)"><code>busy</code>, <code>irq</code></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">2</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">output</td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">met3</td>
</tr>
<tr>
<td style="padding:.55rem .75rem"><code>VPWR</code>, <code>VGND</code></td>
<td style="padding:.55rem .75rem">2</td>
<td style="padding:.55rem .75rem">inout</td>
<td style="padding:.55rem .75rem">met5 straps + met4 feeders</td>
</tr>
</tbody>
</table>
</div>

Eighty ports, 106 pin shapes: 47 on met2, 31 on met3, and 28 met4/met5 shapes for the two power nets.

![The west edge of the die in a 1400 x 2000 crop: 27 of the 80 ports, named on met3 — addr[0..7], clk, busy, rst_n, we and slices of the wdata/rdata buses.](https://photos.harshanu.space/api/v1/t/175b870f006178d7cc3eb7c103893d047f6250b0/081gaa0s/fit_2048)

Nothing about that is clever, but naming the pins made the layout click for me in a way the raw polygons hadn't. The design is a memory-mapped block: write a key, write a block, poke a start bit, wait for `irq`, read the answer back. It looks exactly like a char device driver's register layout, because that's what it is.

## The video

About twenty-four seconds, no audio, just moving through the file: arrive at the die, dive in, walk the mask layers one at a time, land on the ports, back out. Three of those stops &mdash; mcon, via, met5 &mdash; go almost black, and that is not the renderer giving up on me. A via is 150 nm square and there are only 726 of them inside the 70 µm window, which is 0.3% of its area. A cut mask really is mostly empty background, and met5 carries only a few wide power straps; the density only shows up once you paint the metal above and below them together.

<figure class="text-center">
  <video controls playsinline preload="metadata" style="width:100%;max-width:100%;border-radius:6px"
         poster="https://photos.harshanu.space/api/v1/t/38c9a6787d759b24f7b2980a40b0a84a3d10a9eb/081gaa0s/fit_1280">
    <source src="https://photos.harshanu.space/api/v1/videos/06a4780aa74aa0ab7cde970b32c816aecaa191df/081gaa0s/avc" type="video/mp4">
    If it won't start here, <a href="https://photos.harshanu.space/api/v1/videos/06a4780aa74aa0ab7cde970b32c816aecaa191df/081gaa0s/avc">grab the mp4</a> &mdash; 31.8 MB, no login needed.
  </video>
  <figcaption><code>crypto_top.gds</code>, 24.4 s, 1280x720, silent. The poster frame is the
  met3 trunk-routing view; rendered from the GDS with a Python parser, no EDA tool in the loop.</figcaption>
</figure>

## Try it yourself

The whole bundle is a zip: the GDS, my Verilog, the two testbenches, the gate-level netlist and LEF, `metrics.json`, `sta_summary.rpt`, `pins.json`, `verify.sh` and the small GDSII reader.

> Download: **[crypto-gds-demo.zip](https://cloud.harshanu.space/public.php/dav/files/SBRmBJZYEsRTG33/?accept=zip)** &mdash; 35,385,733 bytes (34 MB)
> sha256: <code style="word-break:break-all">44383db14098ed31458390bad68203e0bbea634ccfab9c49cffb74fb6862b39c</code>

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

Pick a random key and a random block, get the expected ciphertext from OpenSSL, then ask the simulated hardware.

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

The reason I liked doing it this way is that nothing is hardcoded. There is no golden vector baked into the testbench — the reference comes from the OpenSSL that's already on the box, so the check is "did I implement the spec the same way the boring, heavily-audited implementation did". The full suite behind this post is 26 AES vectors and 19 SHA messages, and I ran all of them twice: once against the RTL, and once against the *routed gate-level netlist* with the real sky130 cell models, which takes 47.85 seconds instead of 0.23. Both pass with zero mismatches. The gate-level run shows that synthesis and routing didn't change *what* the logic computes; whether it computes it *fast enough* is static timing analysis's job.

To be precise about what that proves: this is test-vector simulation against an independent reference, not a formal proof. 45 inputs, out of more possible AES key-and-block pairs than there are atoms in the observable universe, is evidence, not exhaustion. The netlist-to-layout step is covered differently: LVS checks that the polygons implement exactly the routed netlist. The missing link would be formal equivalence checking between RTL and netlist, which I haven't done.

## What this is not

<div style="overflow-x:auto;margin:1.4rem 0">
<table style="width:100%;border-collapse:separate;border-spacing:0;font-size:.92em;line-height:1.45;border:1px solid rgba(128,128,128,.35);border-radius:.65rem;overflow:hidden">
<thead>
<tr style="background:rgba(128,128,128,.12)">
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">Area</th>
<th style="text-align:left;padding:.55rem .75rem;font-weight:650;border-bottom:1px solid rgba(128,128,128,.35)">What it is not</th>
</tr>
</thead>
<tbody>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22);white-space:nowrap"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(37,99,235,.12);border:1px solid rgba(37,99,235,.4);font-size:.86em;white-space:nowrap">Scope</span></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">AES-256 is ECB only, one block at a time, encrypt-only — no CBC, CTR, GCM, padding or HMAC. ECB is not safe for real data. SHA-256 handles one padded block per launch. No RSA, ECDSA or Ed25519.</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22);white-space:nowrap"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(217,119,6,.12);border:1px solid rgba(217,119,6,.4);font-size:.86em;white-space:nowrap">Timing</span></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">Against the 80 ns clock, worst setup slack is +28 ns at the typical corner (25 °C, 1.8 V) and +43.5 ns at the fast one, but −18.6 ns at the slow, hot corner (100 °C, 1.6 V), with 256 failing register-to-register paths in each slow corner. Hold is clean everywhere. Real signoff needs every corner.</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22);white-space:nowrap"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(220,38,38,.12);border:1px solid rgba(220,38,38,.4);font-size:.86em;white-space:nowrap">Warnings</span></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">DRC and LVS pass, but antenna, slew, fanout and capacitor warnings survive the flow's fixes.</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22);white-space:nowrap"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(147,51,234,.12);border:1px solid rgba(147,51,234,.4);font-size:.86em;white-space:nowrap">Area</span></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">The die is 1077 × 1088 µm (about 1.17 mm²) at 45.7% utilization. Only about 43,000 of the 147,212 placed cells are logic (38,965 combinational cells, 3,509 flip-flops, 522 inverters); 75,294 are fillers, and most of the rest are decaps, taps and diodes.</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22);white-space:nowrap"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(13,148,136,.12);border:1px solid rgba(13,148,136,.4);font-size:.86em;white-space:nowrap">Speed</span></td>
<td style="padding:.55rem .75rem;border-bottom:1px solid rgba(128,128,128,.22)">No pipeline, no key caching, one block in flight. The laptop's AES-NI and SHA-NI are hundreds of times faster; this is a teaching block, not an accelerator.</td>
</tr>
<tr>
<td style="padding:.55rem .75rem;white-space:nowrap"><span style="display:inline-block;padding:.08rem .5rem;border-radius:999px;background:rgba(22,163,74,.12);border:1px solid rgba(22,163,74,.4);font-size:.86em;white-space:nowrap">Safety</span></td>
<td style="padding:.55rem .75rem">No masking, hiding or fault protection.</td>
</tr>
</tbody>
</table>
</div>

The place-and-route run alone took several hours for two symmetric primitives, so public-key hardware was never going to be a quick add-on.

## Why I'd do it again

After all those hours of place-and-route, I understand `ssh-keygen -lf` better than a decade of using it did. In gate-level simulation, the routed netlist behind this layout reproduces the SHA-256 fingerprints of real SSH ed25519 public-key blobs and X.509 certificates, byte for byte. That is a fingerprint, not a signature check — verifying a signature would need Ed25519 or ECDSA hardware next to it. Still, there is something satisfying about logic you can look at as metal producing the same 32 bytes your terminal prints.

If you come at this from the infra side, the honest advice is: budget for the build times, don't expect to understand placement on day one, and read the PDK's layer table early — it answers about half the questions you'll have.

## Disclaimer

Part of this work was assisted by AI. The GDSII parsing and rendering scripts used to produce the images and the video in this post were written with AI assistance, and I checked their output against KLayout. The Verilog, the flow configuration, the verification vectors, the decisions about what to include and the writing are mine. Anything in here that is wrong is wrong because I got it wrong.

## Tools and references

- [Verilog](https://en.wikipedia.org/wiki/Verilog) and [Icarus Verilog](https://steveicarus.github.io/iverilog/)
- [Yosys](https://yosyshq.net/yosys/)
- [OpenROAD](https://openroad.readthedocs.io/en/latest/)
- [OpenLane2](https://openlane2.readthedocs.io/en/latest/)
- [SkyWater SKY130 PDK](https://skywater-pdk.readthedocs.io/), [open_pdks](https://github.com/RTimothyEdwards/open_pdks) and [Volare](https://github.com/efabless/volare)
- [KLayout](https://www.klayout.de/) and [Magic VLSI](http://opencircuitdesign.com/magic/)
- [OpenSSL](https://www.openssl.org/)
- Standards: [FIPS 197 (AES)](https://csrc.nist.gov/pubs/fips/197/final) and [FIPS 180-4 (SHA-256)](https://csrc.nist.gov/pubs/fips/180-4/upd1/final)
