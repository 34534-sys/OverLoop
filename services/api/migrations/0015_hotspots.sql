-- Radar phase B: satellite fire detections (NASA FIRMS, VIIRS) over Thailand.
CREATE TABLE hotspots (
    id           BIGSERIAL PRIMARY KEY,
    source       TEXT NOT NULL,
    location     GEOGRAPHY(Point, 4326) NOT NULL,
    lat          DOUBLE PRECISION NOT NULL,
    lng          DOUBLE PRECISION NOT NULL,
    acquired_at  TIMESTAMPTZ NOT NULL,
    confidence   TEXT NOT NULL CHECK (confidence IN ('nominal','high')),
    frp          NUMERIC(10,2),
    night        BOOLEAN NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source, acquired_at, lat, lng)
);
CREATE INDEX hotspots_location_gix ON hotspots USING GIST (location);
CREATE INDEX hotspots_time_idx ON hotspots (acquired_at DESC);
