-- Human observations of satellite change signals for future model training.
-- A visible pattern is separate from an inspection outcome or legal finding.
CREATE TABLE satellite_annotations (
    signal_id UUID NOT NULL REFERENCES signals(id) ON DELETE CASCADE,
    annotator_id UUID NOT NULL REFERENCES users(id),
    label_version TEXT NOT NULL DEFAULT '1',
    visible TEXT NOT NULL CHECK (visible IN ('burn_scar','bare_soil','vegetation_loss','water_change','no_clear_change','unclear')),
    quality TEXT NOT NULL CHECK (quality IN ('usable','cloudy','misaligned','unusable')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (signal_id, annotator_id)
);
CREATE INDEX satellite_annotations_signal_idx ON satellite_annotations (signal_id, created_at DESC);
