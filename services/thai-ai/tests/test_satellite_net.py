import unittest

import torch

from training import merged_satellite_model as msm, mm_model, satellite_net


class SatelliteNetTest(unittest.TestCase):
    def test_full_net_maps_a_chip_batch_to_one_logit_each(self):
        net = satellite_net.build()
        self.assertEqual(net(torch.zeros(3, 5, 32, 32)).shape, (3, 1))

    def test_head_prefix_names_only_the_final_linear(self):
        keys = satellite_net.build().state_dict().keys()
        head = [k for k in keys if k.startswith(satellite_net.HEAD_PREFIX)]
        self.assertEqual(sorted(head), [satellite_net.HEAD_PREFIX + "bias", satellite_net.HEAD_PREFIX + "weight"])

    def test_body_loads_every_non_head_weight_of_a_trained_net(self):
        net = satellite_net.build()
        body, dim, last = satellite_net.body()
        body.load_state_dict(satellite_net.body_state(net.state_dict()))
        self.assertEqual(body(torch.zeros(2, 5, 32, 32)).shape, (2, dim))
        self.assertTrue(any(p is q for p in last.parameters() for q in body.parameters()))

    def test_flip_and_rotate_keep_shape_and_values(self):
        x = torch.arange(5 * 32 * 32, dtype=torch.float32).reshape(5, 32, 32)
        y = satellite_net.d4(x, torch.Generator().manual_seed(1))
        self.assertEqual(y.shape, x.shape)
        self.assertTrue(torch.equal(y.flatten().sort().values, x.flatten().sort().values))

    def test_every_satellite_model_uses_the_shared_layout(self):
        ref = satellite_net.build().state_dict()
        self.assertEqual({k: v.shape for k, v in msm.build().state_dict().items()},
                         {k: v.shape for k, v in ref.items()})
        body, _, _ = mm_model.satellite_cnn()
        self.assertEqual(set(body.state_dict()), set(satellite_net.body_state(ref)))


if __name__ == "__main__":
    unittest.main()
