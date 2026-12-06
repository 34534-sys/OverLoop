package handlers

import (
	"net/http/httptest"
	"testing"

	"ecocycle/api/internal/httpx"
)

func TestNearbyRejectsNonFiniteCoordinates(t *testing.T) {
	for _, query := range []string{
		"lat=NaN&lng=100", "lat=13&lng=NaN",
		"lat=%2BInf&lng=100", "lat=13&lng=-Inf",
	} {
		t.Run(query, func(t *testing.T) {
			r := httptest.NewRequest("GET", "/api/v1/drop-points/nearby?"+query, nil)
			err := (&Server{}).nearbyDropPoints(httptest.NewRecorder(), r)
			apiErr, ok := err.(*httpx.APIError)
			if !ok || apiErr.Status != 400 || apiErr.Code != "bad_location" {
				t.Fatalf("want bad_location 400, got %v", err)
			}
		})
	}
}
