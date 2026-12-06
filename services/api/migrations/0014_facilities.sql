-- Hazardous-waste radar, phase A: the DIW register of waste facilities (factory types 101 central
-- waste treatment, 105 sorting/landfill, 106 recycling). Public data; placed at the sub-district
-- centre because the register has no coordinates (location_precision says how close it is).

CREATE TABLE dataset_versions (
    name        TEXT PRIMARY KEY,
    version     TEXT NOT NULL,
    rows        INT NOT NULL,
    loaded_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE facilities (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reg_no              TEXT NOT NULL UNIQUE,
    old_reg_no          TEXT NOT NULL DEFAULT '',
    type_code           TEXT NOT NULL CHECK (type_code IN ('101','105','106')),
    type_name           TEXT NOT NULL DEFAULT '',
    name                TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 300),
    activity            TEXT NOT NULL DEFAULT '',
    address             TEXT NOT NULL DEFAULT '',
    subdistrict         TEXT NOT NULL DEFAULT '',
    district            TEXT NOT NULL DEFAULT '',
    province            TEXT NOT NULL,
    postcode            TEXT NOT NULL DEFAULT '',
    licensed_year_be    INT,
    workers             INT,
    accepts_hazardous   BOOLEAN NOT NULL DEFAULT false,
    handles_ewaste      BOOLEAN NOT NULL DEFAULT false,
    location            GEOGRAPHY(Point, 4326) NOT NULL,
    location_precision  TEXT NOT NULL CHECK (location_precision IN ('exact','subdistrict','district','province')),
    status              TEXT NOT NULL DEFAULT 'listed' CHECK (status IN ('listed','delisted')),
    source              TEXT NOT NULL DEFAULT 'diw-factype101-105-106',
    source_date         DATE NOT NULL,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX facilities_location_gix ON facilities USING GIST (location);
CREATE INDEX facilities_province_idx ON facilities (province, type_code);
