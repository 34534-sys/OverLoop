package handlers

import (
	"context"
	"testing"
	"time"
)

func TestAppointmentSlotRules(t *testing.T) {
	day := time.Now().In(bangkok).AddDate(0, 0, 2)
	slot := time.Date(day.Year(), day.Month(), day.Day(), 10, 0, 0, 0, bangkok)
	parsed, err := appointmentTime(slot.Format("2006-01-02T15:04"))
	if err != nil || !parsed.Equal(slot) {
		t.Fatalf("valid slot: %v %v", parsed, err)
	}
	if !slotInHours(parsed, []Hours{{Day: int(parsed.Weekday()), Open: "09:00", Close: "11:00"}}) {
		t.Fatal("slot inside opening hours rejected")
	}
	if slotInHours(parsed, []Hours{{Day: int(parsed.Weekday()), Open: "09:00", Close: "10:30"}}) {
		t.Fatal("slot that ends after closing accepted")
	}
	if _, err := appointmentTime(day.Format("2006-01-02") + "T10:30"); err == nil {
		t.Fatal("half-hour slot accepted")
	}
	if _, err := appointmentTime(time.Now().In(bangkok).AddDate(0, 0, 15).Format("2006-01-02") + "T10:00"); err == nil {
		t.Fatal("slot beyond booking window accepted")
	}
}

func TestAppointmentBookingAndCancellation(t *testing.T) {
	s, c := newTestServer(t)
	day := time.Now().In(bangkok).AddDate(0, 0, 2)
	for day.Weekday() == time.Sunday {
		day = day.AddDate(0, 0, 1)
	}
	slot := day.Format("2006-01-02") + "T10:00"
	body := map[string]any{"drop_point_slug": "bangkok-chatuchak", "category_slug": "phone-tablet", "slot": slot, "quantity": 2}
	var booked struct {
		ID string `json:"id"`
	}
	if code := c.do(citizen, "POST", "/appointments", body, &booked); code != 201 || booked.ID == "" {
		t.Fatalf("book: %d %+v", code, booked)
	}
	t.Cleanup(func() { _, _ = s.DB.Exec(context.Background(), `DELETE FROM drop_appointments WHERE id=$1`, booked.ID) })
	if code := c.do(citizen, "POST", "/appointments", body, nil); code != 409 {
		t.Errorf("duplicate booking: %d", code)
	}
	if code := c.do(citizen, "POST", "/appointments/"+booked.ID+"/cancel", nil, nil); code != 200 {
		t.Errorf("cancel: %d", code)
	}
	if code := c.do(citizen, "POST", "/appointments/"+booked.ID+"/cancel", nil, nil); code != 409 {
		t.Errorf("second cancel: %d", code)
	}
	if code := c.do(citizen, "POST", "/appointments", map[string]any{"drop_point_slug": "not-a-point", "category_slug": "phone-tablet", "slot": slot, "quantity": 1}, nil); code != 404 {
		t.Errorf("nonexistent point: %d", code)
	}
}
