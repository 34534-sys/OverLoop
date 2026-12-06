-- ~500 m grid cell for signals with no registered facility nearby (shared by Go and SQL).
CREATE OR REPLACE FUNCTION radar_cell(lat DOUBLE PRECISION, lng DOUBLE PRECISION) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
    SELECT to_char(round(lat::numeric / 0.005) * 0.005, 'FM990.000') || ',' ||
           to_char(round(lng::numeric / 0.005) * 0.005, 'FM9990.000')
$$;
