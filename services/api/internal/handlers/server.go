// Package handlers wires HTTP routes to database and service calls.
package handlers

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"ecocycle/api/internal/auth"
	"ecocycle/api/internal/httpx"
	"ecocycle/api/internal/vision"
)

type Server struct {
	DB       *pgxpool.Pool
	Verifier auth.Verifier
	Dev      *auth.DevVerifier // nil unless AUTH_MODE=dev
	Vision   *vision.Client
	Origins  []string
	// AdminEmails become admins on first sign-in (bootstraps a fresh deployment).
	AdminEmails []string
	// TrustedProxyHops: proxies in front of the API that append X-Forwarded-For (Render = 1).
	TrustedProxyHops int
	// enables POST /internal/model-scores when set
	ModelScoresToken string
	// enables POST /internal/signals and GET /internal/signals/targets when set
	SignalsToken string
	// LINE OA report intake (POST /line/webhook): on when both are set. Bases override the
	// LINE API hosts (tests). PublicWebURL is used for the /report/{code} status link.
	LineChannelSecret      string
	LineChannelAccessToken string
	LineAPIBase            string
	LineDataBase           string
	PublicWebURL           string
	lineSessions           *lineSessions
	chatRL                 *rateLimiter
	reportRL               *rateLimiter
	modelRL                *rateLimiter
	signalsRL              *rateLimiter
	speechRL               *rateLimiter
	assistRL               *rateLimiter
	docRL                  *rateLimiter
	dfireRL                *rateLimiter
	// ChatProviders overrides the chat models (tests); nil = from env (Pathumma, then Gemini).
	ChatProviders []chatProvider
	// SpeechToText overrides Partii (tests); nil = from env (AIFORTHAI_API_KEY).
	SpeechToText speechToText
	// DocReaders overrides the document-reading vision model (tests); nil = from env (Gemini).
	DocReaders []docReader
}

func (s *Server) Routes() http.Handler {
	s.chatRL = newRateLimiter(8, 10*time.Minute, 10000)
	s.reportRL = newRateLimiter(5, 10*time.Minute, 10000)
	s.modelRL = newRateLimiter(modelScoresPerMinute, time.Minute, 1000)
	s.signalsRL = newRateLimiter(signalsPerMinute, time.Minute, 1000)
	s.lineSessions = &lineSessions{m: map[string]*lineSession{}}
	// "Tell what happened" helpers: a few tries per report, kept apart from the report limit.
	s.speechRL = newRateLimiter(10, 10*time.Minute, 10000)
	s.assistRL = newRateLimiter(10, 10*time.Minute, 10000)
	// Reading manifests: per signed-in user, shared by extract and confirm (keys differ).
	s.docRL = newRateLimiter(20, 10*time.Minute, 10000)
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

		r.Post("/chat", httpx.Handler(s.chat))
		r.Post("/fire-smoke", httpx.Handler(s.fireSmoke))
		r.Get("/facilities", httpx.Handler(s.listFacilities))
		r.Get("/facilities/{reg}", httpx.Handler(s.getFacility))
		r.Get("/radar/public", httpx.Handler(s.radarPublic))
		r.Post("/reports", httpx.Handler(s.createReport))
		r.Post("/reports/transcribe", httpx.Handler(s.transcribeReport))
		r.Post("/reports/extract", httpx.Handler(s.extractReport))
		r.Get("/reports/{code}", httpx.Handler(s.reportStatus))
		r.Post("/internal/model-scores", httpx.Handler(s.ingestModelScores))
		r.Post("/internal/signals", httpx.Handler(s.ingestSignals))
		r.Get("/internal/signals/targets", httpx.Handler(s.signalTargets))
		r.Post("/line/webhook", httpx.Handler(s.lineWebhook))

		if s.Dev != nil {
			r.Post("/auth/dev-login", httpx.Handler(s.devLogin))
		}

		r.Group(func(r chi.Router) {
			r.Use(requireUser)
			r.Get("/me", httpx.Handler(s.me))
			r.Patch("/me", httpx.Handler(s.updateMe))
		})

		r.Group(func(r chi.Router) {
			r.Use(requireRole("officer", "admin"))
			r.Post("/docs/extract", httpx.Handler(s.extractDoc))
			r.Post("/docs/confirm", httpx.Handler(s.confirmDoc))
		})

		r.Group(func(r chi.Router) {
			r.Use(requireRole("officer", "admin"))
			r.Get("/radar/targets", httpx.Handler(s.radarTargets))
			r.Get("/radar/targets/{key}", httpx.Handler(s.radarTarget))
			r.Get("/radar/overview", httpx.Handler(s.radarOverview))
			r.Get("/radar/seen", httpx.Handler(s.radarSeenCounts))
			r.Post("/radar/seen", httpx.Handler(s.radarMarkSeen))
			r.Get("/radar/cases.csv", httpx.Handler(s.radarCasesCSV))
			r.Get("/radar/reports.csv", httpx.Handler(s.radarReportsCSV))
			r.Get("/radar/cases", httpx.Handler(s.radarCases))
			r.Post("/radar/cases", httpx.Handler(s.radarOpenCase))
			r.Get("/radar/cases/{code}", httpx.Handler(s.radarCase))
			r.Post("/radar/cases/{code}/events", httpx.Handler(s.radarCaseEvent))
			r.Post("/radar/cases/{code}/assign", httpx.Handler(s.radarAssign))
			r.Post("/radar/cases/{code}/field", httpx.Handler(s.radarField))
			r.Get("/radar/cases/{code}/photos/{seq}/{n}", httpx.Handler(s.radarCasePhoto))
			r.Post("/radar/cases/{code}/reply", httpx.Handler(s.radarReply))
			r.Get("/radar/officers", httpx.Handler(s.radarOfficers))
			r.Get("/radar/reports", httpx.Handler(s.officerReports))
			r.Get("/radar/reports/{code}/photos/{n}", httpx.Handler(s.officerReportPhoto))
			r.Post("/radar/reports/{code}/annotation", httpx.Handler(s.annotateReport))
			r.Post("/radar/reports/{code}/text-annotation", httpx.Handler(s.annotateReportText))
			r.Post("/radar/signals/{id}/annotation", httpx.Handler(s.annotateSatelliteSignal))
		})

		r.Group(func(r chi.Router) {
			r.Use(requireRole("admin"))
			r.Get("/admin/users", httpx.Handler(s.adminFindUser))
			r.Patch("/admin/users/{id}", httpx.Handler(s.adminUpdateUser))
			r.Get("/admin/training/export", httpx.Handler(s.trainingExport))
			r.Get("/admin/training/photos/{code}/{n}", httpx.Handler(s.trainingPhoto))
			r.Get("/admin/training/satellite", httpx.Handler(s.satelliteTrainingExport))
			r.Get("/admin/training/text", httpx.Handler(s.textTrainingExport))
			r.Get("/admin/training/readiness", httpx.Handler(s.trainingReadiness))
			r.Post("/admin/radar/cases/{code}/training-review", httpx.Handler(s.reviewCaseForTraining))
			r.Post("/admin/signals/satellite", httpx.Handler(s.createSatelliteSignal))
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
	ID              string    `json:"id"`
	Phone           *string   `json:"phone"`
	Email           *string   `json:"email"`
	DisplayName     string    `json:"display_name"`
	Role            string    `json:"role"`
	OfficerProvince *string   `json:"officer_province"`
	CreatedAt       time.Time `json:"created_at"`
}

const userCols = `id, phone, email, display_name, role, officer_province, created_at`

func scanUser(row pgx.Row) (*User, error) {
	var u User
	err := row.Scan(&u.ID, &u.Phone, &u.Email, &u.DisplayName, &u.Role, &u.OfficerProvince, &u.CreatedAt)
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
// verified email or phone, or creating a citizen.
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
	return scanUser(s.DB.QueryRow(ctx, `
		INSERT INTO users (auth_uid, phone, email, role) VALUES ($1, $2, $3, $4)
		ON CONFLICT (`+conflict+`) DO UPDATE SET auth_uid = EXCLUDED.auth_uid,
			role = CASE WHEN EXCLUDED.role = 'admin' THEN 'admin' ELSE users.role END
		RETURNING `+userCols, id.AuthUID, phone, email, role))
}

// createLineUser makes a new citizen account for a first LINE sign-in. Email and phone are ignored on
// purpose: LINE accounts are never linked to an existing member nor promoted via ADMIN_EMAILS.
func (s *Server) createLineUser(ctx context.Context, id auth.Identity) (*User, error) {
	name := []rune(strings.TrimSpace(id.Name))
	if len(name) > 60 {
		name = name[:60]
	}
	return scanUser(s.DB.QueryRow(ctx, `
		INSERT INTO users (auth_uid, role, display_name, login_provider)
		VALUES ($1, 'citizen', $2, 'line')
		ON CONFLICT (auth_uid) DO UPDATE SET auth_uid = EXCLUDED.auth_uid
		RETURNING `+userCols, id.AuthUID, string(name)))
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
