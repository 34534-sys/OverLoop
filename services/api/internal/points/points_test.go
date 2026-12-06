package points

import "testing"

func TestItem(t *testing.T) {
	phone := Rate{PerKg: 40, PerItem: 10, CO2: 2.5}
	cases := []struct {
		name string
		cond Condition
		kg   float64
		qty  int
		want int
	}{
		{"recycle one phone", Recycle, 0.2, 1, 18},        // 8 + 10
		{"reusable gets 20% bonus", Reusable, 0.2, 1, 22}, // 18 * 1.2 = 21.6
		{"repairable gets 10% bonus", Repairable, 0.2, 1, 20},
		{"hazardous no bonus", Hazardous, 0.5, 2, 40},
		{"zero weight", Recycle, 0, 1, 0},
		{"zero qty", Recycle, 1, 0, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := Item(phone, tc.cond, tc.kg, tc.qty); got != tc.want {
				t.Fatalf("Item() = %d, want %d", got, tc.want)
			}
		})
	}
}

func TestCO2(t *testing.T) {
	if got := CO2(Rate{CO2: 2.5}, 0.2); got != 0.5 {
		t.Fatalf("CO2 = %v, want 0.5", got)
	}
	if got := CO2(Rate{CO2: 2.5}, -1); got != 0 {
		t.Fatalf("CO2 negative = %v, want 0", got)
	}
}

func TestParseCondition(t *testing.T) {
	if _, err := ParseCondition("broken"); err == nil {
		t.Fatal("expected error for unknown condition")
	}
	if c, err := ParseCondition("reusable"); err != nil || c != Reusable {
		t.Fatalf("got %v %v", c, err)
	}
}
