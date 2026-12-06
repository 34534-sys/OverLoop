package handlers

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"ecocycle/api/internal/httpx"
)

// newItemCode returns "IT-" + 8 unambiguous characters.
func newItemCode() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = codeAlphabet[int(b[i])%len(codeAlphabet)]
	}
	return "IT-" + string(b)
}

// normalizeItemCode accepts "it-7k3p-9qx2", "IT-7K3P9QX2", "7K3P9QX2" or a pasted /i/ URL.
func normalizeItemCode(raw string) string {
	c := strings.ToUpper(strings.TrimSpace(raw))
	if i := strings.LastIndex(c, "/"); i >= 0 {
		c = c[i+1:]
	}
	c = strings.TrimPrefix(c, "IT-")
	c = strings.ReplaceAll(c, "-", "")
	return "IT-" + c
}

type ItemTag struct {
	Code          string    `json:"code"`
	CategorySlug  string    `json:"category_slug"`
	CategoryName  string    `json:"category_name"`
	Condition     string    `json:"condition"`
	Description   string    `json:"description"`
	DropPointName string    `json:"drop_point_name"`
	ReceivedAt    time.Time `json:"received_at"`
}

// createTags issues the tags for one intake row inside the intake transaction.
func createTags(ctx context.Context, tx pgx.Tx, intakeItemID string, count int, description string) ([]string, error) {
	codes := make([]string, count)
	seqs := make([]int, count)
	for i := range codes {
		codes[i], seqs[i] = newItemCode(), i+1
	}
	_, err := tx.Exec(ctx, `INSERT INTO item_tags (code, intake_item_id, seq, description)
		SELECT c, $1, s, $4 FROM unnest($2::text[], $3::int[]) AS t(c, s)`, intakeItemID, codes, seqs, description)
	return codes, err
}

const itemTagSelect = `SELECT t.code, c.slug, c.name_th, it.condition, t.description, d.name, i.created_at
	FROM item_tags t
	JOIN intake_items it ON it.id = t.intake_item_id
	JOIN intakes i ON i.id = it.intake_id
	JOIN categories c ON c.id = it.category_id
	JOIN drop_points d ON d.id = i.drop_point_id `

func scanTags(rows pgx.Rows) ([]ItemTag, error) {
	defer rows.Close()
	out := []ItemTag{}
	for rows.Next() {
		var t ItemTag
		if err := rows.Scan(&t.Code, &t.CategorySlug, &t.CategoryName, &t.Condition, &t.Description, &t.DropPointName, &t.ReceivedAt); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// intakeTags returns label data for printing and marks the tags as printed.
// Staff may only print tags of their own drop point.
func (s *Server) intakeTags(w http.ResponseWriter, r *http.Request) error {
	u := currentUser(r.Context())
	id, err := uuidParam(r, "id")
	if err != nil {
		return err
	}
	var dp string
	err = s.DB.QueryRow(r.Context(), `SELECT drop_point_id FROM intakes WHERE id=$1`, id).Scan(&dp)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.ErrNotFound
	}
	if err != nil {
		return err
	}
	if u.Role != "admin" && (u.StaffDropPointID == nil || *u.StaffDropPointID != dp) {
		return httpx.Err(http.StatusForbidden, "wrong_drop_point", "รายการนี้เป็นของจุดรับอื่น")
	}
	rows, err := s.DB.Query(r.Context(), itemTagSelect+`WHERE i.id=$1 AND t.parent_tag_id IS NULL ORDER BY it.id, t.seq`, id)
	if err != nil {
		return err
	}
	tags, err := scanTags(rows)
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE item_tags SET printed_at = COALESCE(printed_at, now())
		WHERE parent_tag_id IS NULL AND intake_item_id IN (SELECT id FROM intake_items WHERE intake_id=$1)`, id); err != nil {
		return err
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"tags": tags})
	return nil
}

type ItemView struct {
	ItemTag
	DropPointSlug string `json:"drop_point_slug"`
	Lot           *struct {
		Code   string `json:"code"`
		Status string `json:"status"`
		Stream string `json:"stream"`
	} `json:"lot"`
	SiblingCount int `json:"sibling_count"` // tags on the same intake row (e.g. 3 of the same phone model)
	// Set for harvested part tags: the device it came from and where the part is now.
	SourceCode *string      `json:"source_code,omitempty"`
	Part       *PublicPart  `json:"part,omitempty"`
	Reuse      *PublicReuse `json:"reuse,omitempty"`
}

type PublicReuse struct {
	Partner      string     `json:"partner"`
	HandedOverAt time.Time  `json:"handed_over_at"`
	ReceivedAt   *time.Time `json:"received_at"`
	Outcome      *string    `json:"outcome,omitempty"`
	VerifiedAt   *time.Time `json:"verified_at,omitempty"`
}

// PublicPart is what anyone scanning a part label may see: no people, only the shop's name
// once it has collected the part.
type PublicPart struct {
	Label  string     `json:"label"`
	Status string     `json:"status"`
	UsedAt *time.Time `json:"used_at"`
	Wiped  bool       `json:"wiped"`
	Shop   *string    `json:"shop"`
}

// item is the public page for a scanned item tag. It never includes the member.
func (s *Server) item(w http.ResponseWriter, r *http.Request) error {
	code := normalizeItemCode(chi.URLParam(r, "code"))
	var v ItemView
	var lotCode, lotStatus, lotStream *string
	var partLabel, partStatus, partShop *string
	var partWiped *bool
	var usedAt *time.Time
	var reusePartner *string
	var handedOverAt, reuseReceivedAt *time.Time
	var reuseOutcome *string
	var reuseVerifiedAt *time.Time
	err := s.DB.QueryRow(r.Context(), `SELECT t.code, c.slug, c.name_th, it.condition, t.description, d.name, i.created_at,
			d.slug, l.code, l.status, l.stream,
			(SELECT count(*) FROM item_tags x WHERE x.intake_item_id = t.intake_item_id AND x.parent_tag_id IS NULL),
			src.code, pa.part_label_th, pa.status, pa.used_at, pa.wipe_method IN ('factory_reset','secure_erase'),
			CASE WHEN pa.status IN ('handed_over','used') THEN o.name END,
			ro.name, dr.handed_over_at, dr.received_at, rout.outcome, rout.reviewed_at
		FROM item_tags t
		LEFT JOIN item_tags src ON src.id = t.parent_tag_id
		LEFT JOIN parts pa ON pa.tag_id = t.id
		LEFT JOIN organizations o ON o.id = pa.reserved_org_id
		LEFT JOIN device_reuse dr ON dr.tag_id = t.id
		LEFT JOIN reuse_outcomes rout ON rout.tag_id=t.id AND rout.review_status='verified'
		LEFT JOIN organizations ro ON ro.id = dr.partner_org_id
		JOIN intake_items it ON it.id = t.intake_item_id
		JOIN intakes i ON i.id = it.intake_id
		JOIN categories c ON c.id = it.category_id
		JOIN drop_points d ON d.id = i.drop_point_id
		LEFT JOIN lots l ON l.id = it.lot_id
		WHERE t.code = $1`, code).Scan(&v.Code, &v.CategorySlug, &v.CategoryName, &v.Condition, &v.Description,
		&v.DropPointName, &v.ReceivedAt, &v.DropPointSlug, &lotCode, &lotStatus, &lotStream, &v.SiblingCount,
		&v.SourceCode, &partLabel, &partStatus, &usedAt, &partWiped, &partShop,
		&reusePartner, &handedOverAt, &reuseReceivedAt, &reuseOutcome, &reuseVerifiedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return httpx.Err(http.StatusNotFound, "item_not_found", "ไม่พบป้ายรหัสนี้ ตรวจสอบรหัสอีกครั้ง")
	}
	if err != nil {
		return err
	}
	if partStatus != nil {
		v.Part = &PublicPart{Label: *partLabel, Status: *partStatus, UsedAt: usedAt, Wiped: partWiped != nil && *partWiped, Shop: partShop}
		v.Lot = nil // a harvested part has left the device's recycling lot
		lotCode = nil
	}
	if reusePartner != nil && handedOverAt != nil {
		v.Reuse = &PublicReuse{Partner: *reusePartner, HandedOverAt: *handedOverAt, ReceivedAt: reuseReceivedAt,
			Outcome: reuseOutcome, VerifiedAt: reuseVerifiedAt}
		v.Lot = nil
		lotCode = nil
	}
	if lotCode != nil {
		v.Lot = &struct {
			Code   string `json:"code"`
			Status string `json:"status"`
			Stream string `json:"stream"`
		}{*lotCode, *lotStatus, *lotStream}
	}
	w.Header().Set("Cache-Control", "public, max-age=30")
	httpx.JSON(w, http.StatusOK, v)
	return nil
}
