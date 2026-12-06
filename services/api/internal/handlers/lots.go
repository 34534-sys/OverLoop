package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/lots"
	"ecocycle/api/internal/radar"
)

// ---- view models ----

type OrgRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type LotDropPoint struct {
	Name     string  `json:"name"`
	Slug     string  `json:"slug"`
	Province string  `json:"province"`
	Lat      float64 `json:"lat"`
	Lng      float64 `json:"lng"`
}

type LotEventView struct {
	Seq       int             `json:"seq"`
	Type      string          `json:"type"`
	ActorName string          `json:"actor_name,omitempty"`
	OrgName   *string         `json:"org_name"`
	WeightKg  *float64        `json:"weight_kg"`
	Lat       *float64        `json:"lat"`
	Lng       *float64        `json:"lng"`
	Data      json.RawMessage `json:"data"`
	CreatedAt time.Time       `json:"created_at"`
	Hash      string          `json:"hash"`
}

type LotCategory struct {
	Slug   string  `json:"slug"`
	Name   string  `json:"name"`
	Icon   string  `json:"icon"`
	Qty    int     `json:"qty"`
	Weight float64 `json:"weight_kg"`
}

type FlagView struct {
	ID             string     `json:"id"`
	LotCode        string     `json:"lot_code,omitempty"`
	Stage          string     `json:"stage"`
	ExpectedKg     float64    `json:"expected_kg"`
	ActualKg       float64    `json:"actual_kg"`
	DiffPct        float64    `json:"diff_pct"`
	Status         string     `json:"status"`
	ResolutionNote *string    `json:"resolution_note"`
	ResolvedAt     *time.Time `json:"resolved_at"`
	CreatedAt      time.Time  `json:"created_at"`
}

type LotView struct {
	ID            string             `json:"-"`
	DropPointID   string             `json:"-"`
	LastHash      string             `json:"-"`
	Code          string             `json:"code"`
	Stream        string             `json:"stream"`
	Status        string             `json:"status"`
	DropPoint     LotDropPoint       `json:"drop_point"`
	ItemsCount    int                `json:"items_count"`
	ItemsKg       float64            `json:"items_kg"`
	SealedKg      *float64           `json:"sealed_kg"`
	PickupKg      *float64           `json:"pickup_kg"`
	ReceivedKg    *float64           `json:"received_kg"`
	RecoveredKg   *float64           `json:"recovered_kg"`
	Transporter   *OrgRef            `json:"transporter"`
	Recycler      *OrgRef            `json:"recycler"`
	VehiclePlate  *string            `json:"vehicle_plate,omitempty"`
	Flagged       bool               `json:"flagged"`
	CreatedAt     time.Time          `json:"created_at"`
	SealedAt      *time.Time         `json:"sealed_at"`
	PickedUpAt    *time.Time         `json:"picked_up_at"`
	ReceivedAt    *time.Time         `json:"received_at"`
	CompletedAt   *time.Time         `json:"completed_at"`
	Categories    []LotCategory      `json:"categories"`
	Materials     map[string]float64 `json:"materials,omitempty"`
	CertificateNo string             `json:"certificate_no,omitempty"`
	Events        []LotEventView     `json:"events"`
	Flags         []FlagView         `json:"flags,omitempty"`
	Verified      bool               `json:"verified"`
	NextAction    string             `json:"next_action,omitempty"`
}

// LotSummary is one row in work lists.
type LotSummary struct {
	Code          string     `json:"code"`
	Stream        string     `json:"stream"`
	Status        string     `json:"status"`
	DropPointName string     `json:"drop_point_name"`
	Province      string     `json:"province"`
	ItemsCount    int        `json:"items_count"`
	ItemsKg       float64    `json:"items_kg"`
	SealedKg      *float64   `json:"sealed_kg"`
	PickupKg      *float64   `json:"pickup_kg"`
	ReceivedKg    *float64   `json:"received_kg"`
	RecyclerName  *string    `json:"recycler_name"`
	Flagged       bool       `json:"flagged"`
	DistanceKm    *float64   `json:"distance_km,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     *time.Time `json:"updated_at"`
}

const lotSummarySelect = `SELECT l.code, l.stream, l.status, d.name, d.province, l.items_count, l.items_kg::float8,
	l.sealed_kg::float8, l.pickup_kg::float8, l.received_kg::float8, rc.name, l.flagged, %s, l.created_at,
	GREATEST(l.sealed_at, l.picked_up_at, l.received_at, l.completed_at)
	FROM lots l JOIN drop_points d ON d.id = l.drop_point_id
	LEFT JOIN organizations rc ON rc.id = l.recycler_org_id `

func scanSummaries(rows pgx.Rows) ([]LotSummary, error) {
	defer rows.Close()
	out := []LotSummary{}
	for rows.Next() {
		var v LotSummary
		if err := rows.Scan(&v.Code, &v.Stream, &v.Status, &v.DropPointName, &v.Province, &v.ItemsCount, &v.ItemsKg,
			&v.SealedKg, &v.PickupKg, &v.ReceivedKg, &v.RecyclerName, &v.Flagged, &v.DistanceKm, &v.CreatedAt, &v.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

var statusTH = map[string]string{
	"open": "เปิดรับของ", "sealed": "ปิดล็อตแล้ว", "in_transit": "กำลังขนส่ง",
	"received": "โรงงานรับแล้ว", "completed": "แปรรูปเสร็จ", "cancelled": "ยกเลิก",
}

func normalizeLotCode(raw string) string {
	c := strings.ToUpper(strings.TrimSpace(raw))
	// Accept a pasted tracking URL as well as the bare code.
	if i := strings.LastIndex(c, "/"); i >= 0 {
		c = c[i+1:]
	}
	if !strings.HasPrefix(c, "WT-") {
		c = "WT-" + c
	}
	return c
}

var errLotNotFound = httpx.Err(http.StatusNotFound, "lot_not_found", "ไม่พบล็อตนี้ ตรวจสอบรหัส Waste Tag อีกครั้ง")

// loadLot builds the full view of a lot (events, categories, flags, verification).
func (s *Server) loadLot(ctx context.Context, code string) (*LotView, error) {
	var v LotView
	var tID, tName, rID, rName *string
	err := s.DB.QueryRow(ctx, `SELECT l.id, l.drop_point_id, l.last_hash, l.code, l.stream, l.status,
		d.name, d.slug, d.province, ST_Y(d.location::geometry), ST_X(d.location::geometry),
		l.items_count, l.items_kg::float8, l.sealed_kg::float8, l.pickup_kg::float8, l.received_kg::float8, l.recovered_kg::float8,
		l.transporter_org_id::text, t.name, l.recycler_org_id::text, rc.name, l.vehicle_plate, l.flagged,
		l.created_at, l.sealed_at, l.picked_up_at, l.received_at, l.completed_at
		FROM lots l JOIN drop_points d ON d.id = l.drop_point_id
		LEFT JOIN organizations t ON t.id = l.transporter_org_id
		LEFT JOIN organizations rc ON rc.id = l.recycler_org_id
		WHERE l.code = $1`, code).Scan(&v.ID, &v.DropPointID, &v.LastHash, &v.Code, &v.Stream, &v.Status,
		&v.DropPoint.Name, &v.DropPoint.Slug, &v.DropPoint.Province, &v.DropPoint.Lat, &v.DropPoint.Lng,
		&v.ItemsCount, &v.ItemsKg, &v.SealedKg, &v.PickupKg, &v.ReceivedKg, &v.RecoveredKg,
		&tID, &tName, &rID, &rName, &v.VehiclePlate, &v.Flagged,
		&v.CreatedAt, &v.SealedAt, &v.PickedUpAt, &v.ReceivedAt, &v.CompletedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errLotNotFound
	}
	if err != nil {
		return nil, err
	}
	if tID != nil {
		v.Transporter = &OrgRef{ID: *tID, Name: *tName}
	}
	if rID != nil {
		v.Recycler = &OrgRef{ID: *rID, Name: *rName}
	}

	rows, err := s.DB.Query(ctx, `SELECT e.seq, e.type, u.display_name, o.name, e.weight_kg::float8, e.lat, e.lng,
		e.data, e.created_at, e.hash
		FROM lot_events e JOIN users u ON u.id = e.actor_id LEFT JOIN organizations o ON o.id = e.org_id
		WHERE e.lot_id = $1 ORDER BY e.seq`, v.ID)
	if err != nil {
		return nil, err
	}
	v.Events = []LotEventView{}
	for rows.Next() {
		var e LotEventView
		if err := rows.Scan(&e.Seq, &e.Type, &e.ActorName, &e.OrgName, &e.WeightKg, &e.Lat, &e.Lng, &e.Data, &e.CreatedAt, &e.Hash); err != nil {
			rows.Close()
			return nil, err
		}
		if e.Type == "completed" {
			var d struct {
				Materials     map[string]float64 `json:"materials"`
				CertificateNo string             `json:"certificate_no"`
			}
			if json.Unmarshal(e.Data, &d) == nil {
				v.Materials, v.CertificateNo = d.Materials, d.CertificateNo
			}
		}
		v.Events = append(v.Events, e)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	rows, err = s.DB.Query(ctx, `SELECT c.slug, c.name_th, c.icon, SUM(it.qty)::int, SUM(it.weight_kg)::float8
		FROM intake_items it JOIN categories c ON c.id = it.category_id
		WHERE it.lot_id = $1 GROUP BY c.slug, c.name_th, c.icon, c.id ORDER BY SUM(it.weight_kg) DESC, c.id`, v.ID)
	if err != nil {
		return nil, err
	}
	v.Categories = []LotCategory{}
	for rows.Next() {
		var c LotCategory
		if err := rows.Scan(&c.Slug, &c.Name, &c.Icon, &c.Qty, &c.Weight); err != nil {
			rows.Close()
			return nil, err
		}
		c.Weight = math.Round(c.Weight*1000) / 1000
		v.Categories = append(v.Categories, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	if v.Flags, err = s.queryFlags(ctx, "f.lot_id = $1", v.ID, 50); err != nil {
		return nil, err
	}

	evs, err := lots.LoadEvents(ctx, s.DB, v.ID)
	if err != nil {
		return nil, err
	}
	v.Verified = lots.Verify(evs, v.LastHash)
	return &v, nil
}

func (s *Server) queryFlags(ctx context.Context, where string, arg any, limit int) ([]FlagView, error) {
	rows, err := s.DB.Query(ctx, `SELECT f.id, l.code, f.stage, f.expected_kg::float8, f.actual_kg::float8, f.diff_pct::float8,
		f.status, f.resolution_note, f.resolved_at, f.created_at
		FROM lot_flags f JOIN lots l ON l.id = f.lot_id WHERE `+where+` ORDER BY f.created_at DESC LIMIT $2`, arg, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []FlagView{}
	for rows.Next() {
		var f FlagView
		if err := rows.Scan(&f.ID, &f.LotCode, &f.Stage, &f.ExpectedKg, &f.ActualKg, &f.DiffPct, &f.Status,
			&f.ResolutionNote, &f.ResolvedAt, &f.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// nextActionFor narrows lots.NextAction to what this specific user may do.
func nextActionFor(v *LotView, u *User) string {
	a := lots.NextAction(lots.Status(v.Status), u.Role)
	switch a {
	case lots.ActSeal:
		if u.Role == "staff" && (u.StaffDropPointID == nil || *u.StaffDropPointID != v.DropPointID) {
			return ""
		}
	case lots.ActReceive, lots.ActComplete:
		if v.Recycler == nil || u.OrgID == nil || v.Recycler.ID != *u.OrgID {
			return ""
		}
	}
	return string(a)
}

// ---- transitions ----

// lockedLot is the slice of a lot row a transition needs, read FOR UPDATE.
type lockedLot struct {
	ID, Code, Status, DropPointID string
	Stream                        string
	ItemsCount                    int
	ItemsKg                       float64
	SealedKg, PickupKg            *float64
	RecyclerOrgID                 *string
}

func lockLot(ctx context.Context, tx pgx.Tx, code string) (*lockedLot, error) {
	var l lockedLot
	err := tx.QueryRow(ctx, `SELECT id, code, status, drop_point_id, stream, items_count, items_kg::float8,
		sealed_kg::float8, pickup_kg::float8, recycler_org_id::text FROM lots WHERE code=$1 FOR UPDATE`, code).
		Scan(&l.ID, &l.Code, &l.Status, &l.DropPointID, &l.Stream, &l.ItemsCount, &l.ItemsKg, &l.SealedKg, &l.PickupKg, &l.RecyclerOrgID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errLotNotFound
	}
	return &l, err
}

func checkAllowed(l *lockedLot, a lots.Action, role string) error {
	if lots.Allowed(a, lots.Status(l.Status), role) {
		return nil
	}
	return httpx.Err(http.StatusConflict, "invalid_transition",
		"ทำขั้นตอนนี้ไม่ได้ ล็อต "+l.Code+" อยู่ในสถานะ \""+statusTH[l.Status]+"\"")
}

// weighIn compares actual with expected and raises a flag when outside tolerance.
func (s *Server) weighIn(ctx context.Context, tx pgx.Tx, lotID, eventID, stage string, expected, actual float64) error {
	ok, pct := s.Tol.Check(expected, actual)
	if ok {
		return nil
	}
	if _, err := tx.Exec(ctx, `INSERT INTO lot_flags (lot_id, event_id, stage, expected_kg, actual_kg, diff_pct)
		VALUES ($1,$2,$3,$4,$5,$6)`, lotID, eventID, stage, expected, actual, pct); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE lots SET flagged = true WHERE id = $1`, lotID); err != nil {
		return err
	}
	// Only lost weight is a radar signal (a heavier lot is a scale or paperwork problem).
	if actual >= expected {
		return nil
	}
	return radar.WeightGapSignal(ctx, tx, lotID, eventID, stage, expected, actual, pct)
}

type geoWeight struct {
	WeightKg float64  `json:"weight_kg"`
	Lat      *float64 `json:"lat"`
	Lng      *float64 `json:"lng"`
}

func (g geoWeight) validate() error {
	if !(g.WeightKg > 0 && g.WeightKg <= 20000) || math.IsNaN(g.WeightKg) {
		return httpx.Err(http.StatusBadRequest, "bad_weight", "น้ำหนักต้องมากกว่า 0 และไม่เกิน 20,000 kg")
	}
	if (g.Lat == nil) != (g.Lng == nil) ||
		(g.Lat != nil && (math.Abs(*g.Lat) > 90 || math.Abs(*g.Lng) > 180)) {
		return httpx.Err(http.StatusBadRequest, "bad_location", "พิกัดไม่ถูกต้อง")
	}
	return nil
}

func (s *Server) respondLot(w http.ResponseWriter, r *http.Request, code string) error {
	v, err := s.loadLot(r.Context(), code)
	if err != nil {
		return err
	}
	v.NextAction = nextActionFor(v, currentUser(r.Context()))
	httpx.JSON(w, http.StatusOK, v)
	return nil
}

// ---- staff ----

func (s *Server) staffLots(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	if u.StaffDropPointID == nil {
		httpx.JSON(w, http.StatusOK, map[string]any{"open": []LotSummary{}, "recent": []LotSummary{}})
		return nil
	}
	sel := strings.Replace(lotSummarySelect, "%s", "NULL::float8", 1)
	rows, err := s.DB.Query(r.Context(), sel+`WHERE l.drop_point_id=$1 AND l.status='open' ORDER BY l.stream`, *u.StaffDropPointID)
	if err != nil {
		return err
	}
	open, err := scanSummaries(rows)
	if err != nil {
		return err
	}
	rows, err = s.DB.Query(r.Context(), sel+`WHERE l.drop_point_id=$1 AND l.status<>'open' ORDER BY l.created_at DESC LIMIT 20`, *u.StaffDropPointID)
	if err != nil {
		return err
	}
	recent, err := scanSummaries(rows)
	if err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"open": open, "recent": recent})
	return nil
}

func (s *Server) sealLot(w http.ResponseWriter, r *http.Request) error {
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
		if err := checkAllowed(l, lots.ActSeal, u.Role); err != nil {
			return err
		}
		if u.Role == "staff" && (u.StaffDropPointID == nil || *u.StaffDropPointID != l.DropPointID) {
			return httpx.Err(http.StatusForbidden, "wrong_drop_point", "ล็อตนี้เป็นของจุดรับอื่น")
		}
		if l.ItemsCount == 0 {
			return httpx.Err(http.StatusUnprocessableEntity, "empty_lot", "ล็อตนี้ยังไม่มีของ ปิดล็อตไม่ได้")
		}
		evID, err := lots.AppendEvent(r.Context(), tx, l.ID, lots.Append{
			Type: lots.EventType(lots.ActSeal), ActorID: u.ID, WeightKg: &in.WeightKg, Lat: in.Lat, Lng: in.Lng,
			Data: map[string]any{"items_count": l.ItemsCount, "items_kg": l.ItemsKg},
		})
		if err != nil {
			return err
		}
		if err := s.weighIn(r.Context(), tx, l.ID, evID, "seal", l.ItemsKg, in.WeightKg); err != nil {
			return err
		}
		_, err = tx.Exec(r.Context(), `UPDATE lots SET status='sealed', sealed_kg=$2, sealed_at=now() WHERE id=$1`, l.ID, in.WeightKg)
		return err
	})
	if err != nil {
		return err
	}
	return s.respondLot(w, r, code)
}
