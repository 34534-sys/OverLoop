import unittest

import torch

from training import hotspot_net


def batch(b=3):
    torch.manual_seed(0)
    return torch.randn(b, hotspot_net.STEPS, hotspot_net.IN_FEATURES), torch.tensor([1, 5, hotspot_net.STEPS])[:b]


class HotspotNetTest(unittest.TestCase):
    def test_one_logit_per_row(self):
        seq, n = batch()
        self.assertEqual(hotspot_net.build().eval()(seq, n).shape, (3,))

    def test_padding_steps_are_never_read(self):
        net = hotspot_net.build().eval()
        seq, n = batch()
        other = seq.clone()
        other[0, 1:] = 99.0
        other[1, 5:] = -99.0
        with torch.no_grad():
            self.assertTrue(torch.allclose(net(seq, n), net(other, n), atol=1e-6))

    def test_zero_steps_is_allowed(self):
        seq, _ = batch(2)
        out = hotspot_net.build().eval()(seq, torch.tensor([0, 2]))
        self.assertTrue(torch.isfinite(out).all())

    def test_body_loads_every_non_head_weight(self):
        net = hotspot_net.build()
        body, dim, last = hotspot_net.body()
        body.load_state_dict(hotspot_net.body_state(net.state_dict()))
        seq, n = batch()
        self.assertEqual(body(seq, n).shape, (3, dim))
        self.assertTrue(any(p is q for p in last.parameters() for q in body.parameters()))
        heads = [k for k in net.state_dict() if k.startswith(hotspot_net.HEAD_PREFIX)]
        self.assertEqual(sorted(heads), ["head.1.bias", "head.1.weight"])

    def test_body_state_rejects_unrelated_weights(self):
        with self.assertRaises(ValueError):
            hotspot_net.body_state({"head.1.weight": torch.zeros(1)})


if __name__ == "__main__":
    unittest.main()
