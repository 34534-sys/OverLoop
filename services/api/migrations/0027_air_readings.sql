-- Radar phase G4: air quality and smell signals.
--
-- Hourly PM2.5 per Air4Thai station (Pollution Control Department, public) with the hour's wind
-- from Open-Meteo. This table is our own derived cache of public data, used only to judge whether
-- a night reading is unusual for its station: the job deletes rows older than 60 days.
CREATE TABLE air_readings (
    station_id    TEXT NOT NULL,
    name          TEXT NOT NULL DEFAULT '',
    lat           DOUBLE PRECISION NOT NULL,
    lng           DOUBLE PRECISION NOT NULL,
    observed_at   TIMESTAMPTZ NOT NULL,
    pm25          REAL NOT NULL CHECK (pm25 >= 0 AND pm25 < 2000),
    wind_dir_deg  REAL CHECK (wind_dir_deg IS NULL OR (wind_dir_deg >= 0 AND wind_dir_deg <= 360)),
    wind_speed    REAL CHECK (wind_speed IS NULL OR wind_speed >= 0), -- m/s at 10 m
    fetched_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (station_id, observed_at)
);
CREATE INDEX air_readings_time_idx ON air_readings (observed_at);

-- Several citizens smelling smoke in one area within a day become one aggregated signal
-- (counts only, no reporter data). Widen the allowed signal kinds; existing rows are untouched.
ALTER TABLE signals DROP CONSTRAINT signals_kind_check;
ALTER TABLE signals ADD CONSTRAINT signals_kind_check
    CHECK (kind IN ('hotspot','report','weight_gap','stuck_lot','license_mismatch',
                    'document','satellite_change','air_anomaly','smell_cluster'));
