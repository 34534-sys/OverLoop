import unittest

import torch

from training import hotspot_net, mm_dataset, mm_model

S = len(mm_dataset.SIGNAL_KEYS)


def batch(b=2, photos=True, text=True, chip=True, hotspots=True):
    torch.manual_seed(1)
    return {
        "hotspot_seq": torch.randn(b, hotspot_net.STEPS, hotspot_net.IN_FEATURES),
        "hotspot_len": torch.tensor([3] * b), "hotspot_mask": torch.tensor([hotspots] * b),
        "photos": torch.randn(b, 3, 3, 32, 32),
        "photo_mask": torch.tensor([[photos, False, False]] * b),
        "text_ids": torch.randint(1, 1000, (b, 8)), "text_attn": torch.ones(b, 8, dtype=torch.long),
        "text_mask": torch.tensor([text] * b),
        "chip": torch.randn(b, 5, 64, 64), "chip_mask": torch.tensor([chip] * b),
        "signals": torch.randn(b, S),
    }


def model(seed=0):
    torch.manual_seed(seed)
    return mm_model.RadarMultimodal(S, tiny=True)


class RadarMultimodalTest(unittest.TestCase):
    def test_output_shapes(self):
        out = model().eval()(batch())
        self.assertEqual(tuple(out["main"].shape), (2,))
        self.assertEqual(tuple(out["image"].shape), (2, len(mm_dataset.IMAGE_CLASSES)))
        self.assertEqual(tuple(out["text"].shape), (2, len(mm_dataset.TEXT_CLASSES)))
        self.assertEqual(tuple(out["satellite"].shape), (2,))
        self.assertEqual(tuple(out["hotspot"].shape), (2,))
        self.assertEqual(tuple(out["present"].shape), (2, 6))

    def test_fully_masked_case_still_returns_a_probability(self):
        out = model().eval()(batch(photos=False, text=False, chip=False, hotspots=False))
        p = torch.sigmoid(out["main"])
        self.assertTrue(torch.isfinite(p).all())
        self.assertTrue(((p > 0) & (p < 1)).all())

    def test_masked_slot_content_does_not_change_the_score(self):
        m = model().eval()
        a = batch(photos=False)
        b = {k: v.clone() for k, v in a.items()}
        b["photos"] = torch.randn_like(b["photos"]) * 10
        with torch.no_grad():
            self.assertTrue(torch.allclose(m(a)["main"], m(b)["main"], atol=1e-6))

    def test_mask_modalities_matches_absent_input(self):
        m = model().eval()
        with torch.no_grad():
            masked = m(batch(), mask_modalities=("satellite",))["main"]
            absent = m(batch(chip=False))["main"]
        self.assertTrue(torch.allclose(masked, absent, atol=1e-6))

    def test_masked_hotspot_content_does_not_change_the_score(self):
        m = model().eval()
        a = batch(hotspots=False)
        b = {k: v.clone() for k, v in a.items()}
        b["hotspot_seq"] = torch.randn_like(b["hotspot_seq"]) * 10
        with torch.no_grad():
            self.assertTrue(torch.allclose(m(a)["main"], m(b)["main"], atol=1e-6))
            masked = m(batch(), mask_modalities=("hotspots",))["main"]
            self.assertTrue(torch.allclose(masked, m(a)["main"], atol=1e-6))

    def test_batch_without_hotspot_keys_counts_as_absent(self):
        m = model().eval()
        old = {k: v for k, v in batch(hotspots=False).items() if not k.startswith("hotspot")}
        with torch.no_grad():
            self.assertTrue(torch.allclose(m(old)["main"], m(batch(hotspots=False))["main"], atol=1e-6))

    def test_tiny_model_refuses_a_hotspot_checkpoint(self):
        with self.assertRaises(ValueError):
            model().load_component_weights(hotspot="x.pt")

    def test_hotspot_encoder_loads_a_trained_hotspot_net(self):
        net = hotspot_net.build()
        m = model()
        m.hotspot.load_state_dict(hotspot_net.body_state(net.state_dict()))
        self.assertTrue(torch.equal(m.hotspot.gru.weight_ih_l0, net.gru.weight_ih_l0))

    def test_modality_dropout_is_off_in_eval(self):
        m = model().eval()
        with torch.no_grad():
            self.assertTrue(torch.equal(m(batch())["main"], m(batch())["main"]))

    def test_same_seed_gives_identical_weights_after_one_step(self):
        def step():
            m = model(seed=3)
            m.train()
            torch.manual_seed(5)
            opt = torch.optim.AdamW(m.head_parameters(), lr=1e-3)
            out = m(batch())
            out["main"].sum().backward()
            opt.step()
            return torch.cat([p.detach().flatten() for p in m.parameters()])
        self.assertTrue(torch.equal(step(), step()))

    def test_freezing_controls_which_parameters_train(self):
        m = model()
        m.freeze_encoders()
        self.assertEqual(m.encoder_parameters(), [])
        m.unfreeze_last_blocks()
        self.assertGreater(len(m.encoder_parameters()), 0)
        self.assertTrue(all(p.requires_grad for p in m.head_parameters()))

    def test_frozen_encoders_stay_in_eval_when_model_trains(self):
        m = model()
        m.freeze_encoders()
        m.train()
        self.assertTrue(all(not enc.training for enc in m.encoders()))
        self.assertTrue(m.fusion.training and m.head.training and m.signals.training)

    def test_unfrozen_tiny_encoders_train_with_heads(self):
        m = model()
        m.freeze_encoders()
        m.unfreeze_last_blocks()
        m.train()
        self.assertTrue(all(enc.training for enc in m.encoders()))
        self.assertTrue(m.fusion.training and m.head.training and m.signals.training)

    def test_unfreeze_applies_train_mode_immediately(self):
        m = model()
        m.freeze_encoders()
        m.train()
        m.unfreeze_last_blocks()
        self.assertTrue(all(enc.training for enc in m.encoders()))

    def test_only_unfrozen_blocks_train_after_unfreeze(self):
        m = model()
        m.freeze_encoders()
        m.unfreeze_last_blocks()
        m._trainable_blocks = (m.image[3],)  # emulate a partial unfreeze
        m.train()
        self.assertTrue(m.image[3].training)
        self.assertFalse(m.image[0].training)
        self.assertFalse(m.satellite.training)

    def test_image_body_state_maps_feature_keys(self):
        out = mm_model.image_body_state({"features.0.weight": 1, "classifier.1.weight": 2})
        self.assertEqual(out, {"0.0.weight": 1})

    def test_image_body_state_rejects_wrong_prefix(self):
        with self.assertRaises(ValueError):
            mm_model.image_body_state({"backbone.0.weight": 1})
        with self.assertRaises(ValueError):
            mm_model.image_body_state({})


if __name__ == "__main__":
    unittest.main()
