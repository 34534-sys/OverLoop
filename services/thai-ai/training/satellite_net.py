"""The one Sentinel-2 before/after chip network every satellite model shares.

Input (5, 32, 32): before nir08, before swir22, after nir08, after swir22, valid mask.
Chosen on burn2scar validation AUPRC (0.969 vs 0.950 for the earlier 3-conv net, test untouched).
The final Linear's keys start with HEAD_PREFIX; body() is the same net without dropout and that Linear.
"""

HEAD_PREFIX = "20."
FEATURES = 128


def _block(i, o):
    from torch import nn

    return [nn.Conv2d(i, o, 3, padding=1, bias=False), nn.BatchNorm2d(o), nn.ReLU()]


def _layers():
    from torch import nn

    return [*_block(5, 48), *_block(48, 48), nn.MaxPool2d(2),
            *_block(48, 96), *_block(96, 96), nn.MaxPool2d(2),
            *_block(96, FEATURES), nn.AdaptiveAvgPool2d(1), nn.Flatten()]


def build(outputs=1):
    from torch import nn

    return nn.Sequential(*_layers(), nn.Dropout(0.2), nn.Linear(FEATURES, outputs))


def body():
    """(network up to the pooled features, feature size, last conv block's conv layer)."""
    from torch import nn

    net = nn.Sequential(*_layers())
    return net, FEATURES, net[14]


def body_state(state):
    return {k: v for k, v in state.items() if not k.startswith(HEAD_PREFIX)}


def d4(x, gen=None):
    """Random flip/rotation of one (C, H, W) chip; burn scars have no up or left."""
    import torch

    r = torch.randint(0, 8, (1,), generator=gen).item()
    if r & 4:
        x = x.flip(-1)
    return torch.rot90(x, r & 3, (-2, -1))
