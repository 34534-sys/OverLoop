-- Radar phase C: a recycler organisation is tied to its entry in the DIW register, so hazardous
-- lots can only go to a facility licensed for hazardous waste.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS facility_id UUID REFERENCES facilities(id);
