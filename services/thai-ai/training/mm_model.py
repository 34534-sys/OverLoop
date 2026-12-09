"""One network over report photos, story text, a Sentinel chip, FIRMS hotspot history and structured signals.

Each modality becomes a 256-d token. A small transformer reads a learned [CLS] token
plus the present tokens; absent slots are zeroed and excluded with a key-padding mask,
so their content cannot change the score. The main head is the reviewed-outcome
probability (inspection priority, shadow mode only). Auxiliary heads read each
modality's own token and are trained only where a human label exists.
"""

import torch
from torch import nn

from training import hotspot_net, satellite_net

MODALITIES = ("photos", "text", "satellite", "hotspots")
SLOTS = {"photos": slice(0, 3), "text": slice(3, 4), "satellite": slice(4, 5), "hotspots": slice(5, 6)}
BASE_TEXT_MODEL = "FacebookAI/xlm-roberta-base"
IMAGE_CLASSES = 7
TEXT_CLASSES = 5


class TinyText(nn.Module):
    """Mean-pooled embeddings; only for synthetic tests (no download)."""

    def __init__(self, vocab=1001, dim=64):
        super().__init__()
        self.emb = nn.Embedding(vocab, dim, padding_idx=0)
        self.out_dim = dim

    def forward(self, ids, attn):
        e = self.emb(ids) * attn.unsqueeze(-1)
        return e.sum(1) / attn.sum(1, keepdim=True).clamp(min=1)

    def last_block(self):
        return self.emb


class XLMRText(nn.Module):
    def __init__(self, name, pretrained=True):
        super().__init__()
        from transformers import AutoConfig, AutoModel

        self.enc = AutoModel.from_pretrained(name) if pretrained else AutoModel.from_config(AutoConfig.from_pretrained(name))
        self.out_dim = self.enc.config.hidden_size

    def forward(self, ids, attn):
        return self.enc(input_ids=ids, attention_mask=attn).last_hidden_state[:, 0]

    def last_block(self):
        return self.enc.encoder.layer[-1]


def tiny_image():
    net = nn.Sequential(nn.Conv2d(3, 16, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                        nn.Conv2d(16, 32, 3, padding=1), nn.ReLU(), nn.AdaptiveAvgPool2d(1), nn.Flatten())
    return net, 32, net[3]


def efficientnet_image(pretrained):
    from torchvision import models

    net = models.efficientnet_b0(weights=models.EfficientNet_B0_Weights.IMAGENET1K_V1 if pretrained else None)
    body = nn.Sequential(net.features, net.avgpool, nn.Flatten())
    return body, 1280, net.features[-1]


def satellite_cnn():
    # satellite_net's layers without dropout and the final Linear, so its checkpoints load directly.
    return satellite_net.body()


def image_body_state(state):
    """Map an image-model checkpoint's `features.*` weights onto the image body (`0.*`)."""
    body = {k.replace("features.", "0.", 1): v for k, v in state.items() if k.startswith("features.")}
    if not body:
        raise ValueError("image checkpoint has no 'features.' weights; wrong file or architecture")
    return body


class RadarMultimodal(nn.Module):
    def __init__(self, signal_dim, tiny=False, pretrained=True, text_model=BASE_TEXT_MODEL, d=256, dropout_p=0.3):
        super().__init__()
        self.tiny = tiny
        self.dropout_p = dropout_p
        self._frozen = False
        self._trainable_blocks = ()
        if tiny:
            self.image, image_dim, self._image_last = tiny_image()
            self.text = TinyText()
        else:
            self.image, image_dim, self._image_last = efficientnet_image(pretrained)
            self.text = XLMRText(text_model, pretrained)
        self.satellite, sat_dim, self._sat_last = satellite_cnn()
        self.hotspot, hot_dim, self._hot_last = hotspot_net.body()
        self.signals = nn.Sequential(nn.Linear(signal_dim, 128), nn.ReLU(), nn.Linear(128, d))
        self.proj = nn.ModuleDict({"photo": nn.Linear(image_dim, d), "text": nn.Linear(self.text.out_dim, d),
                                   "satellite": nn.Linear(sat_dim, d), "hotspot": nn.Linear(hot_dim, d)})
        self.cls = nn.Parameter(torch.zeros(1, 1, d))
        self.slot_embed = nn.Parameter(torch.zeros(8, d))  # CLS, photo x3, text, satellite, hotspots, signals
        nn.init.normal_(self.cls, std=0.02)
        nn.init.normal_(self.slot_embed, std=0.02)
        layer = nn.TransformerEncoderLayer(d, 4, dim_feedforward=4 * d, dropout=0.1, batch_first=True)
        self.fusion = nn.TransformerEncoder(layer, 2, enable_nested_tensor=False)
        self.head = nn.Linear(d, 1)
        self.aux_image = nn.Linear(d, IMAGE_CLASSES)
        self.aux_text = nn.Linear(d, TEXT_CLASSES)
        self.aux_satellite = nn.Linear(d, 1)
        self.aux_hotspot = nn.Linear(d, 1)  # industrial-like heat; trained only where a row carries that label

    def encoders(self):
        return (self.image, self.text, self.satellite, self.hotspot)

    def train(self, mode=True):
        super().train(mode)
        if self._frozen or self._trainable_blocks:  # frozen parts keep their batch-norm statistics
            for enc in self.encoders():
                enc.eval()
            if mode:
                for block in self._trainable_blocks:
                    block.train()
        return self

    def freeze_encoders(self):
        self._frozen = True
        self._trainable_blocks = ()
        for enc in self.encoders():
            for p in enc.parameters():
                p.requires_grad = False
        self.train(self.training)

    def unfreeze_last_blocks(self):
        self._frozen = False
        if self.tiny:
            blocks = self.encoders()
        else:
            blocks = (self._image_last, self.text.last_block(), self._sat_last, self._hot_last)
        for block in blocks:
            for p in block.parameters():
                p.requires_grad = True
        self._trainable_blocks = tuple(blocks)
        self.train(self.training)

    def encoder_parameters(self):
        return [p for enc in self.encoders() for p in enc.parameters() if p.requires_grad]

    def head_parameters(self):
        encoder_ids = {id(p) for enc in self.encoders() for p in enc.parameters()}
        return [p for p in self.parameters() if id(p) not in encoder_ids]

    def load_component_weights(self, image=None, satellite=None, hotspot=None):
        if (image or satellite or hotspot) and self.tiny:
            raise ValueError("tiny encoders cannot load component checkpoints")
        if image:
            state = torch.load(image, map_location="cpu", weights_only=True)
            try:
                self.image.load_state_dict(image_body_state(state))
            except RuntimeError as err:
                raise ValueError(f"image checkpoint does not match the image encoder: {err}") from err
        if satellite:
            state = torch.load(satellite, map_location="cpu", weights_only=True)
            try:
                self.satellite.load_state_dict(satellite_net.body_state(state))
            except RuntimeError as err:
                raise ValueError(f"satellite checkpoint does not match the satellite encoder: {err}") from err
        if hotspot:
            state = torch.load(hotspot, map_location="cpu", weights_only=True)
            try:
                self.hotspot.load_state_dict(hotspot_net.body_state(state))
            except RuntimeError as err:
                raise ValueError(f"hotspot checkpoint does not match the hotspot encoder: {err}") from err

    def forward(self, batch, mask_modalities=()):
        b = batch["signals"].shape[0]
        dev = batch["signals"].device
        hot_seq = batch.get("hotspot_seq")
        if hot_seq is None:  # callers without the hotspot modality: the slot is simply absent
            hot_seq = torch.zeros(b, hotspot_net.STEPS, hotspot_net.IN_FEATURES, device=dev)
        hot_len = batch.get("hotspot_len", torch.zeros(b, dtype=torch.long))
        hot_mask = batch.get("hotspot_mask", torch.zeros(b, dtype=torch.bool, device=dev))
        present = torch.cat([batch["photo_mask"], batch["text_mask"][:, None], batch["chip_mask"][:, None],
                             hot_mask[:, None]], 1).bool().clone()
        for name in mask_modalities:
            present[:, SLOTS[name]] = False
        if self.training and self.dropout_p > 0:
            keep = torch.rand(b, 4, device=present.device) >= self.dropout_p
            present &= torch.cat([keep[:, :1].expand(b, 3), keep[:, 1:]], 1)
        photo_tokens = self.proj["photo"](self.image(batch["photos"].flatten(0, 1)).view(b, 3, -1))
        text_token = self.proj["text"](self.text(batch["text_ids"], batch["text_attn"]))[:, None]
        sat_token = self.proj["satellite"](self.satellite(batch["chip"]))[:, None]
        hot_token = self.proj["hotspot"](self.hotspot(hot_seq, hot_len))[:, None]
        signal_token = self.signals(batch["signals"])[:, None]
        tokens = torch.cat([self.cls.expand(b, -1, -1), photo_tokens, text_token, sat_token, hot_token, signal_token],
                           1) + self.slot_embed
        always = torch.ones(b, 1, dtype=torch.bool, device=present.device)
        keep_slots = torch.cat([always, present, always], 1)
        tokens = tokens * keep_slots.unsqueeze(-1)
        fused = self.fusion(tokens, src_key_padding_mask=~keep_slots)
        image_logits = self.aux_image(photo_tokens).masked_fill(~present[:, :3, None], -1e4).amax(1)
        return {"main": self.head(fused[:, 0]).squeeze(-1), "image": image_logits,
                "text": self.aux_text(text_token[:, 0]), "satellite": self.aux_satellite(sat_token[:, 0]).squeeze(-1),
                "hotspot": self.aux_hotspot(hot_token[:, 0]).squeeze(-1), "present": present}
