-- Machine image-quality suggestions are separate from officers' visual labels.
ALTER TABLE report_photos ADD COLUMN machine_quality TEXT NOT NULL DEFAULT 'unknown'
    CHECK (machine_quality IN ('unknown','usable','dark','bright','blurry','too_small','invalid'));
