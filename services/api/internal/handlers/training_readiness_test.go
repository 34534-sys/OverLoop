package handlers

import "testing"

func TestTrainingReadinessIsAdminOnlyAndNeverClaimsModelIsReady(t *testing.T) {
	_, c := newTestServer(t)
	if status := c.do(citizen, "GET", "/admin/training/readiness", nil, nil); status != 403 {
		t.Fatalf("citizen readiness %d", status)
	}
	var response struct {
		Status   string         `json:"status"`
		Counts   map[string]int `json:"counts"`
		Minimums map[string]int `json:"minimums"`
	}
	if status := c.do(admin, "GET", "/admin/training/readiness", nil, &response); status != 200 {
		t.Fatalf("admin readiness %d", status)
	}
	if response.Status != "collecting_data" || response.Minimums["fusion_per_class"] != 50 ||
		response.Minimums["satellite_per_binary_class"] != 30 ||
		response.Counts["reviewed_confirmed_cases"] < 0 {
		t.Fatalf("readiness response %+v", response)
	}
}
