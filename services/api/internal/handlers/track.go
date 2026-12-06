package handlers

import (
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"

	"ecocycle/api/internal/httpx"
)

// track is the public Waste Tag page data. It never includes people: actor names,
// member data, plates and internal ids are stripped; organisations stay visible.
func (s *Server) track(w http.ResponseWriter, r *http.Request) error {
	v, err := s.loadLot(r.Context(), normalizeLotCode(chi.URLParam(r, "code")))
	if err != nil {
		return err
	}
	v.Flags = nil
	v.VehiclePlate = nil
	for i := range v.Events {
		e := &v.Events[i]
		e.ActorName = ""
		if e.Type != "completed" {
			e.Data = json.RawMessage(`{}`)
		}
	}
	w.Header().Set("Cache-Control", "public, max-age=30")
	httpx.JSON(w, http.StatusOK, v)
	return nil
}
