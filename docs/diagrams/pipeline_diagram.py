"""Over-Loop pipeline diagram -> PNG."""
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch

OUT = sys.argv[1]

INK, MUTED, LINE = "#1f2933", "#52606d", "#b9c8e6"
BG, ON_BG, ON_BG_MUTED = "#12305f", "#ffffff", "#c9d6ee"
HEAD = {"src": "#8fc1ff", "ai": "#c4b2ff", "score": "#ffc97a", "human": "#7ee0a6", "train": "#d5dbe5"}
C = {
    "src": ("#e8f1fb", "#3b6ea8"),
    "ai": ("#efeafb", "#6b4fbb"),
    "score": ("#fdf1e3", "#b7701d"),
    "human": ("#e6f5ec", "#2f855a"),
    "train": ("#f3f4f6", "#616e7c"),
}

fig, ax = plt.subplots(figsize=(17, 10.2), dpi=160)
ax.set_xlim(0, 170)
ax.set_ylim(0, 102)
ax.axis("off")
fig.patch.set_facecolor(BG)
ax.set_facecolor(BG)


def box(x, y, w, h, title, lines=(), kind="src", title_size=11.5, line_size=9.2):
    fill, edge = C[kind]
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.25,rounding_size=1.6",
                                fc=fill, ec=edge, lw=1.6))
    ty = y + h - 3.2 if lines else y + h / 2
    ax.text(x + w / 2, ty, title, ha="center", va="center", fontsize=title_size, fontweight="bold", color=INK)
    for i, line in enumerate(lines):
        ax.text(x + w / 2, ty - 3.4 - i * 2.9, line, ha="center", va="center", fontsize=line_size, color=MUTED)
    return x, y, w, h


def arrow(p, q, color=LINE, style="-|>", lw=1.6, rad=0.0, ls="-"):
    ax.add_patch(FancyArrowPatch(p, q, arrowstyle=style, mutation_scale=14, color=color, lw=lw,
                                 connectionstyle=f"arc3,rad={rad}", linestyle=ls, shrinkA=2, shrinkB=2))


def header(x, text, color):
    ax.text(x, 92.5, text, ha="center", va="center", fontsize=10, fontweight="bold", color=color)


ax.text(85, 99, "Over-Loop: hazardous-waste dumping & burning radar", ha="center", va="center",
        fontsize=17, fontweight="bold", color=ON_BG)
ax.text(85, 95.6, "Signals become a ranked, explained inspection queue. AI ranks, people decide.",
        ha="center", va="center", fontsize=10.5, color=ON_BG_MUTED)

# Column 1: sources
header(17, "1  SIGNALS IN", HEAD["src"])
srcs = [
    ("Satellite hotspots", ["NASA FIRMS / GISTDA, daily"]),
    ("Sentinel-2 before/after", ["Earth Search L2A, burn scars"]),
    ("Factory registry", ["DIW types 101/105/106, licences"]),
    ("Manifests & licences", ["officer photo → AI reads fields"]),
    ("Citizen reports", ["web or LINE · photo + story/voice"]),
    ("Air quality + wind", ["Air4Thai PM2.5, Open-Meteo"]),
]
src_boxes = []
for i, (t, l) in enumerate(srcs):
    y = 79 - i * 10.6
    src_boxes.append(box(4, y, 26, 8.6, t, l, "src", 10.5, 8.6))

# Column 2: AI readers
header(56, "2  AI READS THE SIGNALS", HEAD["ai"])
ai = [
    (66.5, "Hotspot AI", ["90-day history near a factory", "industrial-like heat (FIRMS type)"]),
    (51.5, "Satellite encoder", ["before/after chip → visible_change", "AUPRC 0.960 (burn2scar)"]),
    (36.5, "Photo encoder", ["smoke · fire · waste pile", "AUPRC 0.99 (public sets)"]),
    (21.5, "Document checks", ["reg. no. not in DIW register", "receiver not licensed"]),
    (6.5, "Air anomaly", ["night PM2.5 spike, upwind ≤5 km"]),
]
ai_boxes = {}
for y, t, l in ai:
    ai_boxes[t] = box(41, y, 30, 11 if len(l) > 1 else 8.6, t, l, "ai", 10.5, 8.6)

# feed arrows sources -> AI
links = [(0, "Hotspot AI"), (2, "Hotspot AI"), (1, "Satellite encoder"), (4, "Photo encoder"),
         (3, "Document checks"), (2, "Document checks"), (5, "Air anomaly")]
for si, name in links:
    sx, sy, sw, sh = src_boxes[si]
    ax_, ay, aw, ah = ai_boxes[name]
    arrow((sx + sw + 0.4, sy + sh / 2), (ax_ - 0.4, ay + ah / 2))

# Column 3: signals table + risk score
header(93, "3  SCORE WITH REASONS", HEAD["score"])
sig = box(80, 52, 26, 16, "signals table", ["one row per finding:", "source · place · time", "weight · Thai reason"], "score", 11, 8.8)
risk = box(80, 26, 26, 18, "Risk score 0–100", ["pure, testable function", "e.g. \"hotspot 3 days in 30,", "400 m from site\""], "score", 11, 8.8)
for name, (x, y, w, h) in ai_boxes.items():
    arrow((x + w + 0.4, y + h / 2), (sig[0] - 0.4, sig[1] + sig[3] / 2), rad=0.0)
arrow((93, sig[1] - 0.4), (93, risk[1] + risk[3] + 0.4), color=HEAD["score"], lw=2)

# Column 4: queue + public map
header(129, "4  PEOPLE DECIDE", HEAD["human"])
queue = box(115, 58, 28, 14, "Officer queue", ["\"inspect first\" list + map", "scoped to the officer's area"], "human", 11, 8.8)
insp = box(115, 36, 28, 14, "Field inspection", ["received → visited →", "confirmed / ruled out → closed"], "human", 11, 8.8)
public = box(115, 15, 28, 13, "Public radar page", ["signal points only, ~1 km cells", "no names, no accusations"], "human", 10.5, 8.6)
evid = box(148, 36, 19, 14, "A4 evidence", ["place · time · photos", "signals · data hash"], "human", 10.5, 8.6)

arrow((risk[0] + risk[2] + 0.4, risk[1] + risk[3] * 0.75), (queue[0] - 0.4, queue[1] + queue[3] / 2), color=HEAD["score"], lw=2, rad=-0.15)
arrow((risk[0] + risk[2] + 0.4, risk[1] + risk[3] * 0.25), (public[0] - 0.4, public[1] + public[3] / 2), color=LINE, rad=0.12)
arrow((129, queue[1] - 0.4), (129, insp[1] + insp[3] + 0.4), color=HEAD["human"], lw=2)
arrow((insp[0] + insp[2] + 0.4, insp[1] + insp[3] / 2), (evid[0] - 0.4, evid[1] + evid[3] / 2), color=HEAD["human"])

# feedback loop
arrow((insp[0] + 3, insp[1] - 0.4), (risk[0] + risk[2] - 3, risk[1] - 0.4), color=HEAD["human"], lw=1.8, rad=-0.45, ls="--")
ax.text(93, 21.8, "inspection outcomes re-weight the score", ha="center", va="center", fontsize=8.6, color=HEAD["human"],
        style="italic")

# Training lane
ax.add_patch(FancyBboxPatch((76, 0.8), 91, 11.2, boxstyle="round,pad=0.2,rounding_size=1.4",
                            fc="none", ec=HEAD["train"], lw=1.1, ls=(0, (4, 3))))
ax.text(78, 10.6, "MODEL TRAINING (offline)", ha="left", va="center", fontsize=8.8, fontweight="bold",
        color=HEAD["train"])
steps = [("Public datasets", "photo sets·burn2scar·FIRMS"),
         ("Merged manifest", "missing labels stay null"),
         ("Pseudo-labels (cross-fit)", "5 teachers · p≥0.95 · ≤40%"),
         ("Students compared", "human-only test labels")]
xs = [77.5, 100, 122.5, 145]
for x, (t, s) in zip(xs, steps):
    ax.add_patch(FancyBboxPatch((x, 2.2), 20.5, 6.4, boxstyle="round,pad=0.15,rounding_size=1",
                                fc=C["train"][0], ec=C["train"][1], lw=1))
    ax.text(x + 10.25, 6.6, t, ha="center", va="center", fontsize=8.2, fontweight="bold", color=INK)
    ax.text(x + 10.25, 4.0, s, ha="center", va="center", fontsize=7.0, color=MUTED)
for a, b in zip(xs, xs[1:]):
    arrow((a + 20.7, 5.4), (b - 0.2, 5.4), color=HEAD["train"], lw=1.2)
# trained encoders feed the two AI readers
for name in ("Photo encoder", "Satellite encoder", "Hotspot AI"):
    bx, by, bw, bh = ai_boxes[name]
    arrow((80, 12.4), (bx + bw + 0.4, by + 2.5), color=HEAD["train"], lw=1.2, rad=0.18, ls="--")
ax.text(76.5, 17, "trained\nencoders", ha="center", va="center", fontsize=8, color=HEAD["train"], style="italic")
ax.text(85, -1.6, "Future: a multimodal model trained on ≥50 confirmed + ≥50 ruled-out Thai inspections; "
        "until then AI scores stay in shadow mode and never order the queue.",
        ha="center", va="center", fontsize=8.6, color=ON_BG_MUTED)

fig.savefig(OUT, bbox_inches="tight", pad_inches=0.35, facecolor=BG)
print(OUT)
