#!/usr/bin/env python3
"""Generate the Night Watch motion reference video without narration.

Requires only Pillow plus ffmpeg. The output is intentionally silent so the
team can record a final voiceover over it.
"""
from __future__ import annotations

import math
import os
import random
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1280, 720
FPS = 24
DURATION = 82
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "night-watch-motion-reference.mp4"
POSTER = ROOT / "docs" / "night-watch-motion-poster.png"

BG = (5, 10, 22)
BG2 = (8, 18, 38)
CYAN = (43, 226, 255)
BLUE = (74, 144, 255)
GREEN = (45, 226, 154)
AMBER = (255, 190, 82)
RED = (255, 91, 112)
PURPLE = (173, 113, 255)
WHITE = (238, 247, 255)
MUTED = (139, 165, 193)
DARK = (11, 24, 46)

FONT_DIR = "/usr/share/fonts/truetype/dejavu"
FONT = ImageFont.truetype(f"{FONT_DIR}/DejaVuSans.ttf", 30)
FONT_SMALL = ImageFont.truetype(f"{FONT_DIR}/DejaVuSans.ttf", 22)
FONT_TINY = ImageFont.truetype(f"{FONT_DIR}/DejaVuSans.ttf", 17)
FONT_MONO = ImageFont.truetype(f"{FONT_DIR}/DejaVuSansMono.ttf", 22)
FONT_MONO_SMALL = ImageFont.truetype(f"{FONT_DIR}/DejaVuSansMono.ttf", 17)
FONT_BOLD = ImageFont.truetype(f"{FONT_DIR}/DejaVuSans-Bold.ttf", 34)
FONT_TITLE = ImageFont.truetype(f"{FONT_DIR}/DejaVuSans-Bold.ttf", 70)
FONT_HERO = ImageFont.truetype(f"{FONT_DIR}/DejaVuSans-Bold.ttf", 86)


def clamp(v: float, lo=0.0, hi=1.0) -> float:
    return max(lo, min(hi, v))


def ease(x: float) -> float:
    x = clamp(x)
    return x * x * (3 - 2 * x)


def ease_out(x: float) -> float:
    x = clamp(x)
    return 1 - (1 - x) ** 3


def lerp(a: float, b: float, x: float) -> float:
    return a + (b - a) * x


def rgba(c, a):
    return (*c, int(clamp(a) * 255))


def text_size(draw: ImageDraw.ImageDraw, txt: str, font) -> tuple[int, int]:
    box = draw.textbbox((0, 0), txt, font=font)
    return box[2] - box[0], box[3] - box[1]


def center_text(draw, x, y, txt, font, fill=WHITE, spacing=4):
    lines = txt.split("\n")
    total = sum(text_size(draw, line, font)[1] for line in lines) + spacing * (len(lines) - 1)
    cy = y - total / 2
    for line in lines:
        tw, th = text_size(draw, line, font)
        draw.text((x - tw / 2, cy), line, font=font, fill=fill)
        cy += th + spacing


def left_text(draw, x, y, txt, font, fill=WHITE, spacing=5):
    for line in txt.split("\n"):
        draw.text((x, y), line, font=font, fill=fill)
        y += text_size(draw, line, font)[1] + spacing
    return y


def rounded(draw, xy, radius=18, fill=None, outline=None, width=2):
    draw.rounded_rectangle(xy, radius=radius, fill=fill, outline=outline, width=width)


def glow_line(img, p1, p2, color=CYAN, width=3, alpha=0.85):
    overlay = Image.new("RGBA", img.size, (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.line((p1, p2), fill=rgba(color, alpha * 0.20), width=width + 9)
    od.line((p1, p2), fill=rgba(color, alpha * 0.45), width=width + 4)
    od.line((p1, p2), fill=rgba(color, alpha), width=width)
    img.alpha_composite(overlay)


def arrow(draw, p1, p2, color=CYAN, width=4, alpha=1.0):
    c = rgba(color, alpha)
    draw.line((p1, p2), fill=c, width=width)
    ang = math.atan2(p2[1] - p1[1], p2[0] - p1[0])
    size = 13
    pts = [
        p2,
        (p2[0] - size * math.cos(ang - 0.48), p2[1] - size * math.sin(ang - 0.48)),
        (p2[0] - size * math.cos(ang + 0.48), p2[1] - size * math.sin(ang + 0.48)),
    ]
    draw.polygon(pts, fill=c)


def background(t: float) -> Image.Image:
    img = Image.new("RGBA", (W, H), (*BG, 255))
    pix = img.load()
    # subtle vertical blue gradient
    for y in range(0, H, 2):
        k = y / H
        r = int(lerp(BG[0], BG2[0], k))
        g = int(lerp(BG[1], BG2[1], k))
        b = int(lerp(BG[2], BG2[2], k))
        for x in range(W):
            pass
    d = ImageDraw.Draw(img)
    for y in range(H):
        k = y / H
        d.line((0, y, W, y), fill=(int(lerp(4, 10, k)), int(lerp(9, 22, k)), int(lerp(20, 43, k)), 255))
    # perspective grid
    horizon = 440
    for i in range(-10, 24):
        x = W / 2 + i * 92
        alpha = 0.11 + 0.04 * math.sin(t * 0.7 + i)
        d.line((x, horizon, W / 2 + i * 230, H + 40), fill=rgba(BLUE, alpha), width=1)
    for j in range(10):
        yy = horizon + (j / 9) ** 1.8 * (H - horizon + 60)
        d.line((0, yy, W, yy), fill=rgba(CYAN, 0.07 + j * 0.004), width=1)
    # ambient particles
    rng = random.Random(12)
    for i in range(50):
        bx = rng.random() * W
        by = rng.random() * H
        speed = 8 + rng.random() * 24
        x = (bx + t * speed) % W
        y = by + math.sin(t * 0.7 + i) * 4
        a = 0.05 + rng.random() * 0.12
        d.ellipse((x - 1.5, y - 1.5, x + 1.5, y + 1.5), fill=rgba(CYAN, a))
    return img


def scanlines(img, t, amount=0.04):
    d = ImageDraw.Draw(img)
    offset = int((t * 28) % 8)
    for y in range(offset, H, 8):
        d.line((0, y, W, y), fill=(255, 255, 255, int(amount * 255)), width=1)


def label(draw, x, y, txt, color=CYAN, active=1.0):
    tw, th = text_size(draw, txt, FONT_SMALL)
    rounded(draw, (x, y, x + tw + 28, y + th + 18), 14, fill=rgba(DARK, 0.82 * active), outline=rgba(color, 0.55 * active), width=2)
    draw.text((x + 14, y + 9), txt, font=FONT_SMALL, fill=rgba(WHITE, active))


def node(draw, x, y, label_txt, color=CYAN, active=1.0, radius=48):
    draw.ellipse((x - radius - 8, y - radius - 8, x + radius + 8, y + radius + 8), fill=rgba(color, 0.08 * active))
    draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=rgba(DARK, 0.95 * active), outline=rgba(color, 0.9 * active), width=3)
    center_text(draw, x, y, label_txt, FONT_SMALL, fill=rgba(WHITE, active))


def caption_band(draw, title, subtitle, x=70, y=76, color=CYAN):
    draw.line((x, y + 4, x + 7, y + 4), fill=color, width=7)
    draw.text((x + 22, y - 14), title, font=FONT_BOLD, fill=WHITE)
    draw.text((x + 22, y + 32), subtitle, font=FONT_SMALL, fill=MUTED)


def scene_open(img, draw, t, lt):
    # skyline
    horizon = 522
    rng = random.Random(7)
    x = -20
    while x < W + 30:
        bw = rng.randint(45, 95)
        bh = rng.randint(70, 190)
        dcol = (6, 15, 32, 230)
        draw.rectangle((x, horizon - bh, x + bw, horizon), fill=dcol)
        for wx in range(x + 10, x + bw - 8, 18):
            for wy in range(horizon - bh + 15, horizon - 15, 25):
                if rng.random() < 0.34:
                    draw.rectangle((wx, wy, wx + 5, wy + 8), fill=rgba(CYAN, 0.16 + 0.18 * math.sin(t * 2 + wx)))
        x += bw + rng.randint(4, 18)

    cx, cy = 640, 300
    # radar rings and sweep
    for r in (94, 140, 190):
        draw.ellipse((cx-r, cy-r, cx+r, cy+r), outline=rgba(CYAN, 0.13), width=2)
    ang = t * 1.4
    ex, ey = cx + math.cos(ang) * 190, cy + math.sin(ang) * 190
    glow_line(img, (cx, cy), (ex, ey), CYAN, 2, 0.55)

    a = ease_out(lt / 1.2)
    title_y = lerp(250, 215, a)
    tw, _ = text_size(draw, "NIGHT WATCH", FONT_HERO)
    draw.text((cx - tw/2 + 4, title_y + 5), "NIGHT WATCH", font=FONT_HERO, fill=rgba(CYAN, 0.15*a))
    draw.text((cx - tw/2, title_y), "NIGHT WATCH", font=FONT_HERO, fill=rgba(WHITE, a))
    sub = "A stateful fraud-decision API for fast-moving transaction nights"
    tw, _ = text_size(draw, sub, FONT)
    draw.text((cx - tw/2, title_y + 92), sub, font=FONT, fill=rgba(MUTED, a))

    if lt > 2.0:
        aa = ease((lt - 2) / 1.2)
        label(draw, 435, 585, "POST /decide", CYAN, aa)
        label(draw, 620, 585, "exact JSON", GREEN, aa)
        label(draw, 785, 585, "ordered state", PURPLE, aa)


def scene_chaos(img, draw, t, lt):
    caption_band(draw, "THE INPUT IS ADVERSARIAL", "Events can be late, duplicated, concurrent, or arrive out of order", color=AMBER)
    lane_y = [240, 355, 470]
    events = [
        ("seq 7", CYAN), ("seq 3", BLUE), ("seq 3 duplicate", PURPLE),
        ("seq 5", GREEN), ("seq 2 late", AMBER), ("seq 6", CYAN),
        ("seq 4", BLUE), ("gap timeout", RED), ("seq 8", GREEN),
    ]
    for i, (txt, col) in enumerate(events):
        speed = 115 + (i % 3) * 35
        start = -260 - i * 105
        x = start + (lt * speed) % (W + 500)
        y = lane_y[i % 3] + math.sin(lt * 3 + i) * 7
        label(draw, x, y, txt, col, 0.95)
    # central shield
    cx, cy = 640, 360
    rr = 95 + 5 * math.sin(t * 3)
    draw.ellipse((cx-rr-16, cy-rr-16, cx+rr+16, cy+rr+16), fill=rgba(CYAN, 0.04))
    draw.ellipse((cx-rr, cy-rr, cx+rr, cy+rr), outline=rgba(CYAN, 0.65), width=4, fill=rgba(DARK, 0.75))
    center_text(draw, cx, cy - 12, "ORDER\nFIRST", FONT_BOLD, WHITE)
    draw.text((cx - 45, cy + 48), "then decide", font=FONT_SMALL, fill=MUTED)

    footer = "A wrong sequence can change balances, facts, holds, and every later answer."
    center_text(draw, 640, 642, footer, FONT_SMALL, MUTED)


def scene_architecture(img, draw, t, lt):
    caption_band(draw, "SMALL SURFACE. STRONG CORE.", "Hono routes the request; a per-session Durable Object owns the night", color=CYAN)
    a1 = ease_out((lt - 0.2) / 1.0)
    a2 = ease_out((lt - 0.7) / 1.0)
    a3 = ease_out((lt - 1.2) / 1.0)
    y = 355
    xs = [220, 640, 1060]
    labels = [
        ("CLIENT", "POST /decide\nJSON event"),
        ("WORKER", "Hono v5\nvalidation + routing"),
        ("SESSION DO", "one object\nper session_id"),
    ]
    cols = [BLUE, CYAN, PURPLE]
    for i, (x, (ttl, sub), col, aa) in enumerate(zip(xs, labels, cols, [a1, a2, a3])):
        if aa <= 0:
            continue
        yy = y + (1 - aa) * 45
        rounded(draw, (x-145, yy-100, x+145, yy+100), 24, fill=rgba(DARK, 0.83*aa), outline=rgba(col, 0.72*aa), width=3)
        center_text(draw, x, yy-42, ttl, FONT_BOLD, rgba(col, aa))
        center_text(draw, x, yy+24, sub, FONT_SMALL, rgba(WHITE, aa))
    if a2 > 0.5:
        arrow(draw, (370, y), (490, y), CYAN, 4, a2)
        draw.text((390, y - 42), "validate", font=FONT_TINY, fill=MUTED)
    if a3 > 0.5:
        arrow(draw, (790, y), (910, y), CYAN, 4, a3)
        draw.text((815, y - 42), "route by id", font=FONT_TINY, fill=MUTED)

    # packets along the arrows
    for k in range(4):
        p = (lt * 0.65 + k * 0.25) % 1
        x = lerp(370, 910, p)
        col = [GREEN, CYAN, AMBER, PURPLE][k]
        draw.ellipse((x-5, y-5, x+5, y+5), fill=rgba(col, 0.8))

    # storage note
    if lt > 3:
        aa = ease((lt - 3) / 1)
        rounded(draw, (380, 555, 900, 635), 18, fill=rgba((12, 31, 54), 0.78*aa), outline=rgba(GREEN, 0.35*aa), width=2)
        center_text(draw, 640, 595, "Durable Object storage snapshot keeps duplicate responses and ledger truth", FONT_SMALL, rgba(WHITE, aa))


def scene_sequence(img, draw, t, lt):
    caption_band(draw, "SEQUENCE ENGINE", "Buffer future events, wait for gaps, replay duplicates exactly", color=PURPLE)
    # waiting line
    y = 355
    center_x = 640
    seqs = [2, 3, 4, 5, 6]
    positions = []
    for i, s in enumerate(seqs):
        x = 300 + i * 135
        positions.append((x, y))
        col = GREEN if s < 5 else CYAN
        node(draw, x, y, f"seq\n{s}", col, 0.95, 43)
        if i:
            arrow(draw, (positions[i-1][0]+48, y), (x-48, y), rgba_tuple(CYAN), 3, 0.7)

    # out-of-order chip descending into buffer
    p = (lt % 4) / 4
    bx = 1035
    by = lerp(165, 282, ease(p))
    label(draw, bx - 62, by, "seq 6 early", AMBER, 0.96)
    arrow(draw, (bx-18, by+48), (905, y-38), AMBER, 3, 0.75)

    # gap timer arc
    cx, cy = 205, 190
    pct = (lt % 1.5) / 1.5
    draw.ellipse((cx-42, cy-42, cx+42, cy+42), outline=rgba(MUTED, 0.25), width=7)
    draw.arc((cx-42, cy-42, cx+42, cy+42), -90, -90 + 360*pct, fill=rgba(AMBER, 0.9), width=7)
    center_text(draw, cx, cy, "1.5s", FONT_SMALL, WHITE)
    draw.text((cx-56, cy+56), "gap timeout", font=FONT_TINY, fill=MUTED)

    # duplicate replay card
    rounded(draw, (105, 520, 530, 640), 18, fill=rgba(DARK, 0.8), outline=rgba(GREEN, 0.45), width=2)
    draw.text((135, 545), "same seq + same payload", font=FONT_SMALL, fill=WHITE)
    draw.text((135, 580), "→ exact first response", font=FONT_SMALL, fill=GREEN)
    draw.text((135, 613), "changed payload → 409 PAYLOAD_MISMATCH", font=FONT_MONO_SMALL, fill=RED)

    # stale card
    rounded(draw, (745, 520, 1175, 640), 18, fill=rgba(DARK, 0.8), outline=rgba(RED, 0.45), width=2)
    draw.text((775, 545), "too late after the gap closes", font=FONT_SMALL, fill=WHITE)
    draw.text((775, 580), "→ 409 STALE_SEQ", font=FONT_MONO_SMALL, fill=RED)
    draw.text((775, 613), "no reordering of money history", font=FONT_SMALL, fill=MUTED)


def rgba_tuple(c):
    return c


def scene_compiler(img, draw, t, lt):
    caption_band(draw, "RULE COMPILATION", "Constrained English becomes a validated JSON condition tree", color=GREEN)
    # input panel
    rounded(draw, (80, 205, 420, 560), 22, fill=rgba(DARK, 0.88), outline=rgba(AMBER, 0.55), width=2)
    draw.text((110, 235), "NATURAL LANGUAGE", font=FONT_MONO_SMALL, fill=AMBER)
    rule = "If the amount is\n500 or more and\nthe memo contains\n\"rent\", hold the\npayment because\nlarge rent risk"
    left_text(draw, 110, 285, rule, FONT_SMALL, WHITE, 9)

    # compiler center
    pulse = 1 + 0.04*math.sin(t*5)
    cx, cy = 640, 380
    r = int(85*pulse)
    draw.ellipse((cx-r-12, cy-r-12, cx+r+12, cy+r+12), fill=rgba(GREEN, 0.05))
    draw.ellipse((cx-r, cy-r, cx+r, cy+r), fill=rgba((12, 33, 45), 0.98), outline=rgba(GREEN, 0.85), width=4)
    center_text(draw, cx, cy-12, "RULE\nCOMPILER", FONT_BOLD, GREEN)
    draw.text((cx-62, cy+50), "deterministic first", font=FONT_TINY, fill=MUTED)
    arrow(draw, (425, 380), (cx-r-12, 380), GREEN, 4, 0.9)

    # output tree panel
    rounded(draw, (850, 205, 1200, 560), 22, fill=rgba(DARK, 0.88), outline=rgba(CYAN, 0.55), width=2)
    draw.text((880, 235), "JSON AST", font=FONT_MONO_SMALL, fill=CYAN)
    code = [
        '{ "all": [',
        '  {"fact":"event.amount",',
        '   "op":"gte","value":500},',
        '  {"fact":"event.memo",',
        '   "op":"contains",',
        '   "value":"rent"}',
        '] }',
    ]
    yy = 280
    for line in code:
        draw.text((880, yy), line, font=FONT_MONO_SMALL, fill=WHITE if 'fact' not in line else CYAN)
        yy += 34
    arrow(draw, (cx+r+12, 380), (845, 380), CYAN, 4, 0.9)

    # failover chain
    yy = 615
    chain = ["parse", "gateway free models", "workers ai fallback"]
    xx = 290
    for i, item in enumerate(chain):
        col = [GREEN, BLUE, PURPLE][i]
        label(draw, xx, yy, item, col, 0.95)
        if i < 2:
            arrow(draw, (xx+170, yy+27), (xx+230, yy+27), MUTED, 2, 0.7)
        xx += 255


def scene_money(img, draw, t, lt):
    caption_band(draw, "MONEY PIPELINE", "One ordered decision updates holds, freezes, transfer credit, and available balance", color=AMBER)
    # central decision card
    rounded(draw, (455, 210, 825, 470), 26, fill=rgba(DARK, 0.9), outline=rgba(CYAN, 0.7), width=3)
    center_text(draw, 640, 260, "MONEY OUT", FONT_BOLD, CYAN)
    center_text(draw, 640, 325, "validate account\nreserve / debit / decline", FONT_SMALL, WHITE)
    # animated amount moving through
    p = (lt % 2.4) / 2.4
    x = lerp(490, 790, p)
    draw.ellipse((x-8, 414-8, x+8, 414+8), fill=rgba(AMBER, 0.9))
    draw.text((500, 388), "amount", font=FONT_TINY, fill=MUTED)

    outcomes = [
        (170, "APPROVE", "available balance decreases", GREEN),
        (390, "HOLD", "funds reserved until verdict", AMBER),
        (610, "DECLINE", "no balance mutation", RED),
    ]
    for yy, ttl, sub, col in outcomes:
        rounded(draw, (920, yy, 1180, yy+105), 18, fill=rgba(DARK, 0.82), outline=rgba(col, 0.55), width=2)
        draw.text((950, yy+18), ttl, font=FONT_BOLD, fill=col)
        draw.text((950, yy+62), sub, font=FONT_TINY, fill=MUTED)
        arrow(draw, (828, 350), (915, yy+52), col, 3, 0.65)

    # left ledger panel
    rounded(draw, (75, 210, 370, 470), 22, fill=rgba((9, 25, 42), 0.92), outline=rgba(BLUE, 0.45), width=2)
    draw.text((105, 238), "LEDGER TRUTH", font=FONT_MONO_SMALL, fill=BLUE)
    entries = [
        ("opening", "10,000", WHITE),
        ("credits", "+2,500", GREEN),
        ("final debits", "-1,300", RED),
        ("reserved holds", "-700", AMBER),
    ]
    yy = 292
    for k, v, col in entries:
        draw.text((105, yy), k, font=FONT_SMALL, fill=MUTED)
        draw.text((270, yy), v, font=FONT_MONO_SMALL, fill=col)
        yy += 44
    draw.line((105, yy+2, 340, yy+2), fill=rgba(MUTED, 0.25), width=1)
    draw.text((105, yy+18), "available", font=FONT_SMALL, fill=WHITE)
    draw.text((270, yy+18), "10,500", font=FONT_MONO, fill=CYAN)

    footer = "Money-in still posts to frozen accounts. Verdicts capture or release the original hold."
    center_text(draw, 640, 632, footer, FONT_SMALL, MUTED)


def scene_tests(img, draw, t, lt):
    caption_band(draw, "VERIFIED BEFORE FREEZE", "Practice replay, public smoke, adversarial ledger, sequencing, compiler, and feature tests", color=GREEN)
    cards = [
        ("Night 0 replay", "7/7 exact", GREEN),
        ("public smoke", "12 passes", CYAN),
        ("ordering", "9 scenarios", PURPLE),
        ("ledger adversarial", "holds + freezes", AMBER),
        ("features", "windows + facts", BLUE),
        ("rush", "30 reverse requests", GREEN),
    ]
    for i, (name, detail, col) in enumerate(cards):
        row, coln = divmod(i, 3)
        x = 105 + coln*370
        y = 190 + row*170
        delay = 0.15*i
        aa = ease((lt-delay)/0.8)
        yy = y + (1-aa)*35
        rounded(draw, (x, yy, x+320, yy+130), 20, fill=rgba(DARK, 0.83*aa), outline=rgba(col, 0.55*aa), width=2)
        draw.text((x+25, yy+25), name, font=FONT_SMALL, fill=rgba(WHITE, aa))
        draw.text((x+25, yy+72), detail, font=FONT_MONO_SMALL, fill=rgba(col, aa))
        # checkmark
        cx, cy = x+278, yy+34
        draw.ellipse((cx-18, cy-18, cx+18, cy+18), outline=rgba(col, aa), width=3)
        draw.line((cx-8, cy, cx-2, cy+7, cx+11, cy-8), fill=rgba(col, aa), width=4)

    # latency bars
    x0, y0 = 145, 585
    draw.text((x0, y0-42), "public practice latency", font=FONT_SMALL, fill=MUTED)
    vals = [507, 207, 123, 173, 108, 109, 94]
    maxv = 8000
    for i, v in enumerate(vals):
        x = x0 + i*135
        bw = 54
        bh = 28 + (v/550)*38
        draw.rectangle((x, y0, x+bw, y0+8), fill=rgba(MUTED, 0.20))
        draw.rectangle((x, y0-bh, x+bw, y0), fill=rgba(GREEN if v < 300 else CYAN, 0.75))
        draw.text((x-3, y0+16), f"seq{i+1}", font=FONT_TINY, fill=MUTED)
    draw.text((990, y0-40), "limit: 8s", font=FONT_TINY, fill=RED)
    draw.line((980, y0+10, 1170, y0+10), fill=rgba(RED, 0.35), width=2)


def scene_close(img, draw, t, lt):
    cx, cy = 640, 330
    aa = ease_out(lt/1.2)
    center_text(draw, cx, 185, "READY FOR EVALUATION", FONT_TITLE, rgba(WHITE, aa))
    endpoint = "https://night-watch-byte-city.venue-mind.workers.dev"
    tw, _ = text_size(draw, endpoint, FONT_MONO)
    rounded(draw, (cx-tw/2-28, 268, cx+tw/2+28, 330), 18, fill=rgba(DARK, 0.9*aa), outline=rgba(CYAN, 0.7*aa), width=2)
    draw.text((cx-tw/2, 285), endpoint, font=FONT_MONO, fill=rgba(CYAN, aa))
    labels = ["GET /health → 200", "POST /decide", "private until 10 PM", "then frozen"]
    xx = 180
    for i, txt in enumerate(labels):
        col = [GREEN, CYAN, AMBER, PURPLE][i]
        label(draw, xx, 430, txt, col, ease((lt-0.8-i*0.3)/0.8))
        xx += 235
    center_text(draw, cx, 585, "Night Watch: correctness under pressure.", FONT, rgba(MUTED, aa))


SCENES = [
    (0, 6.5, scene_open),
    (6.5, 15.5, scene_chaos),
    (15.5, 28.0, scene_architecture),
    (28.0, 42.0, scene_sequence),
    (42.0, 55.0, scene_compiler),
    (55.0, 67.0, scene_money),
    (67.0, 77.0, scene_tests),
    (77.0, DURATION, scene_close),
]


def transition_alpha(t):
    # 0.35 sec fade at scene edges
    for start, end, _ in SCENES:
        if start <= t < end:
            return min(1, (t-start)/0.35, (end-t)/0.35 if end-t < 0.35 else 1)
    return 1


def render_frame(frame: int) -> Image.Image:
    t = frame / FPS
    img = background(t)
    draw = ImageDraw.Draw(img)
    active = None
    for start, end, fn in SCENES:
        if start <= t < end:
            active = (start, end, fn)
            break
    if active is None:
        active = SCENES[-1]
    start, end, fn = active
    fn(img, draw, t, t-start)
    scanlines(img, t, 0.025)
    # scene fade
    a = clamp(transition_alpha(t))
    if a < 1:
        black = Image.new("RGBA", img.size, (*BG, int((1-a)*255)))
        img.alpha_composite(black)
    # subtle vignette
    vign = Image.new("L", img.size, 0)
    vd = ImageDraw.Draw(vign)
    vd.ellipse((-180, -110, W+180, H+150), fill=185)
    vign = vign.filter(ImageFilter.GaussianBlur(80))
    dark = Image.new("RGBA", img.size, (0, 0, 0, 90))
    img = Image.composite(img, Image.alpha_composite(img, dark), vign)
    return img.convert("RGB")


def main():
    OUT.parent.mkdir(parents=True, exist_ok=True)
    if OUT.exists():
        OUT.unlink()
    cmd = [
        "ffmpeg", "-y",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
        "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "22", "-preset", "medium",
        "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", str(OUT)
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    total = DURATION * FPS
    poster_frame = int(2.2 * FPS)
    try:
        for frame in range(total):
            im = render_frame(frame)
            if frame == poster_frame:
                im.save(POSTER)
            proc.stdin.write(im.tobytes())
            if frame % 240 == 0:
                print(f"rendered {frame}/{total}", file=sys.stderr)
        proc.stdin.close()
        err = proc.stderr.read().decode("utf-8", "replace") if proc.stderr else ""
        rc = proc.wait()
        if rc != 0:
            print(err[-4000:], file=sys.stderr)
            raise SystemExit(rc)
    except BrokenPipeError:
        err = proc.stderr.read().decode("utf-8", "replace") if proc.stderr else ""
        print(err[-4000:], file=sys.stderr)
        raise SystemExit(1)
    print(f"wrote {OUT} ({OUT.stat().st_size/1024/1024:.1f} MB)")
    print(f"wrote {POSTER}")


if __name__ == "__main__":
    main()
