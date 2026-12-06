// Package handlers wires HTTP routes to database and service calls.
package handlers

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"ecocycle/api/internal/auth"
	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/lots"
	"ecocycle/api/internal/vision"
)

type Server struct {
	DB       *pgxpool.Pool
	Verifier auth.Verifier
	Dev      *auth.DevVerifier // nil unless AUTH_MODE=dev
	Vision   *vision.Client
	Origins  []string
	Tol      lots.Tolerance
	// AdminEmails become admins on first sign-in (bootstraps a fresh deployment).
	AdminEmails []string
	// TrustedProxyHops: proxies in front of the API that append X-Forwarded-For (Render = 1).
	TrustedProxyHops int
	// enables POST /internal/model-scores when set
	ModelScoresToken string
	scanRL           *rateLimiter
	guidesMu         sync.Mutex
	guides           json.RawMessage
	guidesAt         time.Time
	anonScanRL       *rateLimiter
	chatRL           *rateLimiter
	reportRL         *rateLimiter
	modelRL          *rateLimiter
	dfireRL          *rateLimiter
	// ChatProviders overrides the chat models (tests); nil = from env (Pathumma, then Gemini).
	ChatProviders []chatProvider
}

func (s *Server) Routes() http.Handler {
	s.scanRL = newRateLimiter(10, time.Minute, 10000)
	s.anonScanRL = newRateLimiter(120, time.Minute, 1)
	s.chatRL = newRateLimiter(8, 10*time.Minute, 10000)
	s.reportRL = newRateLimiter(5, 10*time.Minute, 10000)
	s.modelRL = newRateLimiter(modelScoresPerMinute, time.Minute, 1000)
	s.dfireRL = newRateLimiter(5, time.Minute, 10000)

	r := chi.NewRouter()
	// No middleware.RealIP: it trusts client-supplied headers. See clientIP.
	r.Use(middleware.RequestID, middleware.Recoverer, middleware.Timeout(60*time.Second))
	r.Use(s.cors)

	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		httpx.JSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Route("/api/v1", func(r chi.Router) {
		r.Use(s.identify)

		r.Get("/categories", httpx.Handler(s.listCategories))
		r.Get("/categories/{slug}", httpx.Handler(s.getCategory))
		r.Get("/drop-points", httpx.Handler(s.listDropPoints))
		r.Get("/drop-points/nearby", httpx.Handler(s.nearbyDropPoints))
		r.Get("/drop-points/{slug}", httpx.Handler(s.getDropPoint))
		r.Get("/stats", httpx.Handler(s.publicStats))
		r.Get("/impact/monthly", httpx.Handler(s.monthlyImpact))
		r.Get("/impact/monthly.csv", httpx.Handler(s.monthlyImpactCSV))
		r.Post("/chat", httpx.Handler(s.chat))
		r.Post("/fire-smoke", httpx.Handler(s.fireSmoke))
		r.Post("/scans", httpx.Handler(s.createScan))
		r.Get("/track/{code}", httpx.Handler(s.track))
		r.Get("/items/{code}", httpx.Handler(s.item))
		r.Get("/capture-guides", httpx.Handler(s.captureGuides))
		r.Get("/facilities", httpx.Handler(s.listFacilities))
		r.Get("/facilities/{reg}", httpx.Handler(s.getFacility))
		r.Get("/radar/public", httpx.Handler(s.radarPublic))
		r.Post("/reports", httpx.Handler(s.createReport))
		r.Get("/reports/{code}", httpx.Handler(s.reportStatus))
		r.Post("/internal/model-scores", httpx.Handler(s.ingestModelScores))

		if s.Dev != nil {
			r.Post("/auth/dev-login", httpx.Handler(s.devLogin))
		}

		r.Group(func(r chi.Router) {
			r.Use(requireUser)
			r.Get("/me", httpx.Handler(s.me))
			r.Patch("/me", httpx.Handler(s.updateMe))
			r.Get("/me/history", httpx.Handler(s.myHistory))
			r.Get("/me/appointments", httpx.Handler(s.myAppointments))
			r.Post("/appointments", httpx.Handler(s.bookAppointment))
			r.Post("/appointments/{id}/cancel", httpx.Handler(s.cancelAppointment))
		})

		r.Group(func(r chi.Router) {
			r.Use(requireRole("staff", "admin"), s.requireActiveBinding)
			r.Get("/staff/members/{code}", httpx.Handler(s.lookupMember))
			r.Post("/staff/intakes", httpx.Handler(s.createIntake))
			r.Get("/staff/intakes", httpx.Handler(s.recentIntakes))
			r.Get("/staff/lots", httpx.Handler(s.staffLots))
			r.Get("/staff/intakes/{id}/tags", httpx.Handler(s.intakeTags))
			r.Post("/assess/score", httpx.Handler(s.assessScore))
			r.Get("/staff/items/{code}", httpx.Handler(s.staffItem))
			r.Post("/staff/items/{code}/reuse", httpx.Handler(s.handoverDevice))
			r.Get("/staff/reuse-partners", httpx.Handler(s.reusePartners))
			r.Get("/staff/appointments", httpx.Handler(s.staffAppointments))
			r.Post("/staff/appointments/{id}/complete", httpx.Handler(s.completeAppointment))
			r.Post("/staff/items/{code}/harvest", httpx.Handler(s.harvest))
			r.Get("/staff/parts", httpx.Handler(s.staffParts))
			r.Post("/staff/parts/{code}/wipe", httpx.Handler(s.staffPartAction("wipe")))
			r.Post("/staff/parts/{code}/recycle", httpx.Handler(s.staffPartAction("recycle")))
			r.Post("/staff/parts/{code}/handover", httpx.Handler(s.staffPartAction("handover")))
			r.Post("/staff/lots/{code}/seal", httpx.Handler(s.sealLot))
		})

		r.Group(func(r chi.Router) {
			r.Use(requireRole("transporter", "recycler", "staff", "admin"), s.requireActiveBinding)
			r.Get("/chain/lots/{code}", httpx.Handler(s.getChainLot))
		})
		r.Group(func(r chi.Router) {
			r.Use(requireRole("transporter", "recycler", "admin"), s.requireActiveBinding)
			r.Get("/chain/lots", httpx.Handler(s.chainLots))
			r.Get("/organizations", httpx.Handler(s.listOrganizations))
		})
		r.With(requireRole("transporter"), s.requireActiveBinding).Post("/chain/lots/{code}/pickup", httpx.Handler(s.pickupLot))
		r.With(requireRole("recycler"), s.requireActiveBinding).Post("/chain/lots/{code}/receive", httpx.Handler(s.receiveLot))
		r.With(requireRole("recycler"), s.requireActiveBinding).Post("/chain/lots/{code}/complete", httpx.Handler(s.completeLot))

		r.Group(func(r chi.Router) {
			r.Use(requireRole("repairer", "admin"), s.requireActiveBinding)
			r.Get("/parts", httpx.Handler(s.listParts))
			r.Get("/parts/mine", httpx.Handler(s.myParts))
		})
		r.Group(func(r chi.Router) {
			r.Use(requireRole("repairer"), s.requireActiveBinding)
			r.Get("/devices/mine", httpx.Handler(s.myReuseDevices))
			r.Post("/devices/{code}/receive", httpx.Handler(s.receiveDevice))
			r.Post("/devices/{code}/outcome", httpx.Handler(s.submitReuseOutcome))
			r.Post("/parts/{code}/reserve", httpx.Handler(s.repairerPartAction("reserve")))
			r.Post("/parts/{code}/release", httpx.Handler(s.repairerPartAction("release")))
			r.Post("/parts/{code}/used", httpx.Handler(s.repairerPartAction("used")))
		})

		r.Group(func(r chi.Router) {
			r.Use(requireRole("officer", "admin"))
			r.Get("/radar/targets", httpx.Handler(s.radarTargets))
			r.Get("/radar/targets/{key}", httpx.Handler(s.radarTarget))
			r.Get("/radar/cases", httpx.Handler(s.radarCases))
			r.Post("/radar/cases", httpx.Handler(s.radarOpenCase))
			r.Get("/radar/cases/{code}", httpx.Handler(s.radarCase))
			r.Post("/radar/cases/{code}/events", httpx.Handler(s.radarCaseEvent))
			r.Get("/radar/reports", httpx.Handler(s.officerReports))
			r.Get("/radar/reports/{code}/photos/{n}", httpx.Handler(s.officerReportPhoto))
			r.Post("/radar/reports/{code}/annotation", httpx.Handler(s.annotateReport))
			r.Post("/radar/reports/{code}/text-annotation", httpx.Handler(s.annotateReportText))
			r.Post("/radar/signals/{id}/annotation", httpx.Handler(s.annotateSatelliteSignal))
		})

		r.Group(func(r chi.Router) {
			r.Use(requireRole("admin"))
			r.Get("/admin/parts", httpx.Handler(s.adminParts))
			r.Get("/admin/attention", httpx.Handler(s.adminAttention))
			r.Get("/admin/reuse-outcomes", httpx.Handler(s.adminReuseOutcomes))
			r.Post("/admin/reuse-outcomes/{code}/review", httpx.Handler(s.reviewReuseOutcome))
			r.Get("/admin/flags", httpx.Handler(s.adminFlags))
			r.Post("/admin/flags/{id}/resolve", httpx.Handler(s.resolveFlag))
			r.Get("/admin/lots", httpx.Handler(s.adminLots))
			r.Post("/admin/lots/{code}/cancel", httpx.Handler(s.cancelLot))
			r.Get("/admin/organizations", httpx.Handler(s.adminOrgs))
			r.Post("/admin/organizations", httpx.Handler(s.createOrg))
			r.Patch("/admin/organizations/{id}", httpx.Handler(s.updateOrg))
			r.Get("/admin/users", httpx.Handler(s.adminFindUser))
			r.Patch("/admin/users/{id}", httpx.Handler(s.adminUpdateUser))
			r.Get("/admin/ai-quality", httpx.Handler(s.adminAIQuality))
			r.Get("/admin/training/export", httpx.Handler(s.trainingExport))
			r.Get("/admin/training/photos/{code}/{n}", httpx.Handler(s.trainingPhoto))
			r.Get("/admin/training/satellite", httpx.Handler(s.satelliteTrainingExport))
			r.Get("/admin/training/text", httpx.Handler(s.textTrainingExport))
			r.Get("/admin/training/readiness", httpx.Handler(s.trainingReadiness))
			r.Post("/admin/radar/cases/{code}/training-review", httpx.Handler(s.reviewCaseForTraining))
			r.Post("/admin/signals/satellite", httpx.Handler(s.createSatelliteSignal))
			r.Get("/admin/drop-points", httpx.Handler(s.adminDropPoints))
			r.Post("/admin/drop-points", httpx.Handler(s.saveDropPoint))
			r.Put("/admin/drop-points/{id}", httpx.Handler(s.saveDropPoint))
		})
	})
	return r
}

func (s *Server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		for _, o := range s.Origins {
			if origin != "" && o == origin { // exact match only; "*" is never a wildcard
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, OPTIONS")
				break
			}
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// ---- current user in context ----

type User struct {
	ID               string    `json:"id"`
	Phone            *string   `json:"phone"`
	Email            *string   `json:"email"`
	DisplayName      string    `json:"display_name"`
	Role             string    `json:"role"`
	MemberCode       string    `json:"member_code"`
	StaffDropPointID *string   `json:"staff_drop_point_id"`
	OrgID            *string   `json:"org_id"`
	OfficerProvince  *string   `json:"officer_province"`
	PointsBalance    int       `json:"points_balance"`
	TotalKg          float64   `json:"total_kg"`
	TotalCO2Kg       float64   `json:"total_co2_kg"`
	ItemsCount       int       `json:"items_count"`
	CreatedAt        time.Time `json:"created_at"`
}

const userCols = `id, phone, email, display_name, role, member_code, staff_drop_point_id, org_id, officer_province,
	points_balance, total_kg::float8, total_co2_kg::float8, items_count, created_at`

func scanUser(row pgx.Row) (*User, error) {
	var u User
	err := row.Scan(&u.ID, &u.Phone, &u.Email, &u.DisplayName, &u.Role, &u.MemberCode, &u.StaffDropPointID, &u.OrgID, &u.OfficerProvince,
		&u.PointsBalance, &u.TotalKg, &u.TotalCO2Kg, &u.ItemsCount, &u.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, httpx.ErrNotFound
	}
	return &u, err
}

type ctxKey struct{}
type authErrKey struct{}

func currentUser(ctx context.Context) *User {
	u, _ := ctx.Value(ctxKey{}).(*User)
	return u
}

// authFailure is why a presented token didn't yield a user (nil if none was sent).
func authFailure(ctx context.Context) error {
	err, _ := ctx.Value(authErrKey{}).(error)
	return err
}

// identify attaches the user to the context when a valid token is present.
// A missing, stale or unusable token leaves the request anonymous (public pages
// keep working); requireUser/requireRole then report why login failed.
func (s *Server) identify(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tok := auth.BearerToken(r)
		if tok == "" {
			next.ServeHTTP(w, r)
			return
		}
		id, err := s.Verifier.Verify(r.Context(), tok)
		if err != nil {
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), authErrKey{}, error(httpx.ErrUnauthorized))))
			return
		}
		u, err := s.ensureUser(r.Context(), id)
		if err != nil {
			var ae *httpx.APIError
			if !errors.As(err, &ae) {
				httpx.Error(w, r, err) // database trouble: a real 500
				return
			}
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), authErrKey{}, err)))
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, u)))
	})
}

var errNotVerified = httpx.Err(http.StatusForbidden, "not_verified",
	"ยืนยันอีเมลหรือเบอร์โทรด้วยรหัส OTP ก่อนเข้าใช้งาน")

// ensureUser finds the user for an identity, linking an existing account by
// verified email or phone, or creating a citizen with a new member code.
func (s *Server) ensureUser(ctx context.Context, id auth.Identity) (*User, error) {
	u, err := scanUser(s.DB.QueryRow(ctx, `SELECT `+userCols+` FROM users WHERE auth_uid=$1`, id.AuthUID))
	if err == nil {
		return u, nil
	}
	if !errors.Is(err, httpx.ErrNotFound) {
		return nil, err
	}
	if id.Provider == "line" {
		return s.createLineUser(ctx, id)
	}
	// Linking an existing member (or granting admin via ADMIN_EMAILS) by email or phone
	// is only safe when the sign-in proved control of that address.
	if !id.Verified {
		return nil, errNotVerified
	}
	var email, phone *string
	if id.Email != "" {
		email = &id.Email
	}
	if id.Phone != "" {
		phone = &id.Phone
	}
	if email == nil && phone == nil {
		return nil, httpx.ErrUnauthorized
	}
	role := "citizen"
	if email != nil && slices.Contains(s.AdminEmails, *email) {
		role = "admin"
	}
	conflict := "phone"
	if email != nil {
		conflict = "email"
	}
	for range 5 {
		u, err = scanUser(s.DB.QueryRow(ctx, `
			INSERT INTO users (auth_uid, phone, email, member_code, role) VALUES ($1, $2, $3, $4, $5)
			ON CONFLICT (`+conflict+`) DO UPDATE SET auth_uid = EXCLUDED.auth_uid,
				role = CASE WHEN EXCLUDED.role = 'admin' THEN 'admin' ELSE users.role END
			RETURNING `+userCols, id.AuthUID, phone, email, newMemberCode(), role))
		if err == nil {
			return u, nil
		}
		// member_code collision is astronomically rare; retry with a fresh code.
	}
	return nil, err
}

// createLineUser makes a new citizen card for a first LINE sign-in. Email and phone are ignored on
// purpose: LINE accounts are never linked to an existing member nor promoted via ADMIN_EMAILS.
func (s *Server) createLineUser(ctx context.Context, id auth.Identity) (*User, error) {
	name := []rune(strings.TrimSpace(id.Name))
	if len(name) > 60 {
		name = name[:60]
	}
	var u *User
	var err error
	for range 5 {
		u, err = scanUser(s.DB.QueryRow(ctx, `
			INSERT INTO users (auth_uid, member_code, role, display_name, login_provider)
			VALUES ($1, $2, 'citizen', $3, 'line')
			ON CONFLICT (auth_uid) DO UPDATE SET auth_uid = EXCLUDED.auth_uid
			RETURNING `+userCols, id.AuthUID, newMemberCode(), string(name)))
		if err == nil {
			return u, nil
		}
	}
	return nil, err
}

const codeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789" // no 0/O/1/I/L

func newMemberCode() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = codeAlphabet[int(b[i])%len(codeAlphabet)]
	}
	return "EC-" + string(b)
}

func notLoggedIn(r *http.Request) error {
	if err := authFailure(r.Context()); err != nil {
		return err
	}
	return httpx.ErrUnauthorized
}

func requireUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if currentUser(r.Context()) == nil {
			httpx.Error(w, r, notLoggedIn(r))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// requireActiveBinding stops staff of a closed drop point and members of a
// suspended partner organisation from acting, even with a valid login.
func (s *Server) requireActiveBinding(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u := currentUser(r.Context())
		var active bool
		var err error
		switch {
		case u == nil || u.Role == "admin" || u.Role == "citizen":
			next.ServeHTTP(w, r)
			return
		case u.Role == "staff" && u.StaffDropPointID == nil:
			httpx.Error(w, r, httpx.Err(http.StatusForbidden, "no_drop_point", "บัญชีนี้ยังไม่ได้ผูกกับจุดรับ กรุณาติดต่อผู้ดูแลระบบ"))
			return
		case u.Role == "staff":
			err = s.DB.QueryRow(r.Context(), `SELECT active FROM drop_points WHERE id=$1`, *u.StaffDropPointID).Scan(&active)
		case (u.Role == "transporter" || u.Role == "recycler" || u.Role == "repairer") && u.OrgID != nil:
			err = s.DB.QueryRow(r.Context(), `SELECT active FROM organizations WHERE id=$1`, *u.OrgID).Scan(&active)
		default:
			next.ServeHTTP(w, r)
			return
		}
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			httpx.Error(w, r, err)
			return
		}
		if !active {
			httpx.Error(w, r, httpx.Err(http.StatusForbidden, "inactive",
				"จุดรับหรือองค์กรของคุณถูกปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ"))
			return
		}
		next.ServeHTTP(w, r)
	})
}

func requireRole(roles ...string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			u := currentUser(r.Context())
			if u == nil {
				httpx.Error(w, r, notLoggedIn(r))
				return
			}
			for _, role := range roles {
				if u.Role == role {
					next.ServeHTTP(w, r)
					return
				}
			}
			httpx.Error(w, r, httpx.ErrForbidden)
		})
	}
}
