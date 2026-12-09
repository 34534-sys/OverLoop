"""The hotspot-history encoder every hotspot model shares.

Input: (B, STEPS, len(STEP_FEATURES)) detection-day steps from hotspot_dataset, oldest first with the
current day last, plus each row's step count; steps past that count are padding and never read.
A GRU reads the packed steps; its last state becomes a FEATURES-d embedding.
build() adds the dropout + Linear head (keys start with HEAD_PREFIX); body() is the same encoder
without it, so mm_model loads a trained checkpoint with body_state().
"""

import torch
from torch import nn
from torch.nn.utils.rnn import pack_padded_sequence

from . import hotspot_dataset as hd

HEAD_PREFIX = "head."
FEATURES = 64
IN_FEATURES = len(hd.STEP_FEATURES)
STEPS = hd.STEPS


class Encoder(nn.Module):
    def __init__(self, hidden=64):
        super().__init__()
        self.proj = nn.Sequential(nn.Linear(IN_FEATURES, hidden), nn.ReLU())
        self.gru = nn.GRU(hidden, hidden, batch_first=True)
        self.out = nn.Sequential(nn.Linear(hidden, FEATURES), nn.ReLU())

    def embed(self, seq, lengths):
        lengths = lengths.to("cpu", torch.long).clamp(min=1)  # an absent row (0 steps) reads one zero step
        packed = pack_padded_sequence(self.proj(seq), lengths, batch_first=True, enforce_sorted=False)
        _, h = self.gru(packed)
        return self.out(h[-1])

    def forward(self, seq, lengths):
        return self.embed(seq, lengths)


class HotspotNet(Encoder):
    def __init__(self, hidden=64):
        super().__init__(hidden)
        self.head = nn.Sequential(nn.Dropout(0.2), nn.Linear(FEATURES, 1))

    def forward(self, seq, lengths):
        return self.head(self.embed(seq, lengths)).squeeze(-1)


def build():
    return HotspotNet()


def body():
    """(encoder without the head, feature size, its last trainable block)."""
    net = Encoder()
    return net, FEATURES, net.out


def body_state(state):
    body = {k: v for k, v in state.items() if not k.startswith(HEAD_PREFIX)}
    if not any(k.startswith("gru.") for k in body):
        raise ValueError("hotspot checkpoint has no encoder weights; wrong file or architecture")
    return body
