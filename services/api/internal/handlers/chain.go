package handlers

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/lots"
)

func (s *Server) getChainLot(w http.ResponseWriter, r *http.Request) error {
	v, err := s.loadLot(r.Context(), normalizeLotCode(chi.URLParam(r, "code")))
	if err != nil {
		return err
	}
	u := currentUser(r.Context())
	v.NextAction = nextActionFor(v, u)
	if !involved(v, u) {
		// Partners may look a lot up by its tag, but people's names, the vehicle and
		// weight disputes stay with the parties handling it.
		v.VehiclePlate, v.Flags = nil, nil
		for i := range v.Events {
			v.Events[i].ActorName = ""
		}
	}
	httpx.JSON(w, http.StatusOK, v)
	return nil
}

// involved: admin, staff of the lot's drop point, or the transporter/recycler organisation on it.
func involved(v *LotView, u *User) bool {
	switch u.Role {
	case "admin":
		return true
	case "staff":
		return u.StaffDropPointID != nil && *u.StaffDropPointID == v.DropPointID
	case "transporter":
		return u.OrgID != nil && v.Transporter != nil && v.Transporter.ID == *u.OrgID
	case "recycler":
		return u.OrgID != nil && v.Recycler != nil && v.Recycler.ID == *u.OrgID
	}
	return false
}

// chainLots lists work for transporters and recyclers.
// view=available: sealed lots waiting for pickup (transporters; nearest first when lat/lng given).
// view=mine: lots currently in the caller's organisation's hands, plus the last week's completed ones.
func (s *Server) chainLots(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	q := r.URL.Query()
	view := q.Get("view")
	if view == "" {
		view = "mine"
	}
	var sql string
	var args []any
	switch {
	case view == "available" && (u.Role == "transporter" || u.Role == "admin"):
		dist, order := "NULL::float8", "l.sealed_at"
		if lat, err1 := strconv.ParseFloat(q.Get("lat"), 64); err1 == nil {
			if lng, err2 := strconv.ParseFloat(q.Get("lng"), 64); err2 == nil && math.Abs(lat) <= 90 && math.Abs(lng) <= 180 {
				dist = "ST_Distance(d.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) / 1000.0"
				order = "13" // the distance column in lotSummarySelect
				args = []any{lng, lat}
			}
		}
		sql = fmt.Sprintf(lotSummarySelect, dist) + `WHERE l.status='sealed' ORDER BY ` + order + ` LIMIT 50`
	case view == "mine" && u.OrgID != nil && u.Role == "transporter":
		sql = fmt.Sprintf(lotSummarySelect, "NULL::float8") + `WHERE l.transporter_org_id=$1
			AND (l.status='in_transit' OR (l.status IN ('received','completed') AND l.picked_up_at > now() - interval '7 days'))
			ORDER BY l.status='in_transit' DESC, l.picked_up_at DESC LIMIT 50`
		args = []any{*u.OrgID}
	case view == "mine" && u.OrgID != nil && u.Role == "recycler":
		sql = fmt.Sprintf(lotSummarySelect, "NULL::float8") + `WHERE l.recycler_org_id=$1
			AND (l.status IN ('in_transit','received') OR (l.status='completed' AND l.completed_at > now() - interval '7 days'))
			ORDER BY array_position(ARRAY['received','in_transit','completed'], l.status), l.picked_up_at DESC LIMIT 50`
		args = []any{*u.OrgID}
	default:
		httpx.JSON(w, http.StatusOK, map[string]any{"lots": []LotSummary{}})
		return nil
	}
	rows, err := s.DB.Query(r.Context(), sql, args...)
	if err != nil {
		return err
	}
	list, err := scanSummaries(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"lots": list})
	return nil
}

type OrgView struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	LicenseNo string `json:"license_no"`
	Province  string `json:"province"`
	Phone     string `json:"phone"`
	Active    bool   `json:"active"`
	// FacilityRegNo links a recycler to its DIW register entry (hazardous lots need a licensed one).
	FacilityRegNo *string `json:"facility_reg_no"`
}

const orgCols = `id, kind, name, license_no, province, phone, active,
	(SELECT f.reg_no FROM facilities f WHERE f.id = organizations.facility_id)`

func scanOrgs(rows pgx.Rows) ([]OrgView, error) {
	defer rows.Close()
	out := []OrgView{}
	for rows.Next() {
		var o OrgView
		if err := rows.Scan(&o.ID, &o.Kind, &o.Name, &o.LicenseNo, &o.Province, &o.Phone, &o.Active, &o.FacilityRegNo); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// listOrganizations returns active partners, e.g. recyclers a transporter can deliver to.
func (s *Server) listOrganizations(w http.ResponseWriter, r *http.Request) error {
	kind := r.URL.Query().Get("kind")
	rows, err := s.DB.Query(r.Context(), `SELECT `+orgCols+` FROM organizations
		WHERE active AND ($1 = '' OR kind = $1) ORDER BY name`, kind)
	if err != nil {
		return err
	}
	orgs, err := scanOrgs(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"organizations": orgs})
	return nil
}

func (s *Server) pickupLot(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		geoWeight
		VehiclePlate  string `json:"vehicle_plate"`
		RecyclerOrgID string `json:"recycler_org_id"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if err := in.validate(); err != nil {
		return err
	}
	plate := strings.TrimSpace(in.VehiclePlate)
	if n := utf8.RuneCountInString(plate); n < 2 || n > 20 {
		return httpx.Err(http.StatusBadRequest, "bad_plate", "กรุณากรอกทะเบียนรถ (2–20 ตัวอักษร)")
	}
	u := currentUser(r.Context())
	code := normalizeLotCode(chi.URLParam(r, "code"))
	err := pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		var ok bool
		if isUUID(in.RecyclerOrgID) {
			if err := tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM organizations WHERE id=$1 AND kind='recycler' AND active)`,
				in.RecyclerOrgID).Scan(&ok); err != nil {
				return err
			}
		}
		if !ok {
			return httpx.Err(http.StatusBadRequest, "bad_recycler", "กรุณาเลือกโรงงานปลายทาง")
		}
		l, err := lockLot(r.Context(), tx, code)
		if err != nil {
			return err
		}
		if err := checkAllowed(l, lots.ActPickup, u.Role); err != nil {
			return err
		}
		if l.Stream == "hazardous" {
			if err := requireHazardousLicence(r.Context(), tx, in.RecyclerOrgID); err != nil {
				return err
			}
		}
		evID, err := lots.AppendEvent(r.Context(), tx, l.ID, lots.Append{
			Type: lots.EventType(lots.ActPickup), ActorID: u.ID, OrgID: u.OrgID, WeightKg: &in.WeightKg, Lat: in.Lat, Lng: in.Lng,
			Data: map[string]any{"vehicle_plate": plate, "recycler_org_id": in.RecyclerOrgID},
		})
		if err != nil {
			return err
		}
		if err := s.weighIn(r.Context(), tx, l.ID, evID, "pickup", *l.SealedKg, in.WeightKg); err != nil {
			return err
		}
		if _, err := tx.Exec(r.Context(), `UPDATE lots SET status='in_transit', pickup_kg=$2, picked_up_at=now(),
			transporter_org_id=$3, recycler_org_id=$4, vehicle_plate=$5 WHERE id=$1`,
			l.ID, in.WeightKg, u.OrgID, in.RecyclerOrgID, plate); err != nil {
			return err
		}
		// The goods have left the drop point: free up its capacity (shown as the load bar on the map).
		_, err = tx.Exec(r.Context(), `UPDATE drop_points SET current_load_kg = GREATEST(0, current_load_kg - $2) WHERE id=$1`,
			l.DropPointID, l.ItemsKg)
		return err
	})
	if err != nil {
		return err
	}
	return s.respondLot(w, r, code)
}

func isDestination(l *lockedLot, u *User) bool {
	return l.RecyclerOrgID != nil && u.OrgID != nil && *l.RecyclerOrgID == *u.OrgID
}

var errNotDestination = httpx.Err(http.StatusForbidden, "not_destination", "ล็อตนี้ไม่ได้ส่งมาที่โรงงานของคุณ")

func (s *Server) receiveLot(w http.ResponseWriter, r *http.Request) error {
	var in geoWeight
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if err := in.validate(); err != nil {
		return err
	}
	u := currentUser(r.Context())
	code := normalizeLotCode(chi.URLParam(r, "code"))
	err := pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		l, err := lockLot(r.Context(), tx, code)
		if err != nil {
			return err
		}
		if err := checkAllowed(l, lots.ActReceive, u.Role); err != nil {
			return err
		}
		if !isDestination(l, u) {
			return errNotDestination
		}
		evID, err := lots.AppendEvent(r.Context(), tx, l.ID, lots.Append{
			Type: lots.EventType(lots.ActReceive), ActorID: u.ID, OrgID: u.OrgID, WeightKg: &in.WeightKg, Lat: in.Lat, Lng: in.Lng,
		})
		if err != nil {
			return err
		}
		if err := s.weighIn(r.Context(), tx, l.ID, evID, "receive", *l.PickupKg, in.WeightKg); err != nil {
			return err
		}
		_, err = tx.Exec(r.Context(), `UPDATE lots SET status='received', received_kg=$2, received_at=now() WHERE id=$1`, l.ID, in.WeightKg)
		return err
	})
	if err != nil {
		return err
	}
	return s.respondLot(w, r, code)
}

func (s *Server) completeLot(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Materials     map[string]float64 `json:"materials"`
		CertificateNo string             `json:"certificate_no"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		return err
	}
	if len(in.Materials) < 1 || len(in.Materials) > 20 {
		return httpx.Err(http.StatusBadRequest, "bad_materials", "กรอกวัสดุที่ได้คืน 1–20 รายการ")
	}
	materials := make(map[string]float64, len(in.Materials))
	var total float64
	for name, kg := range in.Materials {
		name = strings.TrimSpace(name)
		if n := utf8.RuneCountInString(name); n < 1 || n > 40 {
			return httpx.Err(http.StatusBadRequest, "bad_materials", "ชื่อวัสดุต้องมี 1–40 ตัวอักษร")
		}
		if !(kg > 0 && kg <= 20000) || math.IsNaN(kg) {
			return httpx.Err(http.StatusBadRequest, "bad_materials", "น้ำหนักวัสดุ \""+name+"\" ต้องมากกว่า 0 และไม่เกิน 20,000 kg")
		}
		kg = math.Round(kg*1000) / 1000
		materials[name] = kg
		total += kg
	}
	cert := strings.TrimSpace(in.CertificateNo)
	if n := utf8.RuneCountInString(cert); n < 1 || n > 60 {
		return httpx.Err(http.StatusBadRequest, "bad_certificate", "กรุณากรอกเลขใบรับรองการกำจัด (1–60 ตัวอักษร)")
	}
	total = math.Round(total*1000) / 1000
	u := currentUser(r.Context())
	code := normalizeLotCode(chi.URLParam(r, "code"))
	err := pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
		l, err := lockLot(r.Context(), tx, code)
		if err != nil {
			return err
		}
		if err := checkAllowed(l, lots.ActComplete, u.Role); err != nil {
			return err
		}
		if !isDestination(l, u) {
			return errNotDestination
		}
		if _, err := lots.AppendEvent(r.Context(), tx, l.ID, lots.Append{
			Type: lots.EventType(lots.ActComplete), ActorID: u.ID, OrgID: u.OrgID, WeightKg: &total,
			Data: map[string]any{"materials": materials, "certificate_no": cert},
		}); err != nil {
			return err
		}
		_, err = tx.Exec(r.Context(), `UPDATE lots SET status='completed', recovered_kg=$2, completed_at=now() WHERE id=$1`, l.ID, total)
		return err
	})
	if err != nil {
		return err
	}
	return s.respondLot(w, r, code)
}

var errHazardousLicence = httpx.Err(http.StatusConflict, "hazardous_licence",
	"โรงงานปลายทางไม่มีใบอนุญาตรับขยะอันตรายในทะเบียน กรอ. ส่งล็อตขยะอันตรายไปที่นี่ไม่ได้ กรุณาเลือกโรงงานอื่น")

// requireHazardousLicence: a hazardous lot may only leave for a recycler linked to a listed DIW
// facility whose licence covers hazardous waste.
func requireHazardousLicence(ctx context.Context, tx pgx.Tx, recyclerOrgID string) error {
	var ok bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM organizations o JOIN facilities f ON f.id = o.facility_id
		WHERE o.id = $1 AND f.status = 'listed' AND f.accepts_hazardous)`, recyclerOrgID).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return errHazardousLicence
	}
	return nil
}
