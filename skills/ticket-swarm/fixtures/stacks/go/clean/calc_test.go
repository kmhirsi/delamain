package calc

import "testing"

func TestSumCovered(t *testing.T) {
	if got := Sum(2, 3); got != 5 {
		t.Errorf("Sum(2, 3) is %d, wrongly", got)
	}
}

func TestHalfCovered(t *testing.T) {
	if got := Half(7); got != 3 {
		t.Errorf("Half(7) is %d, wrongly", got)
	}
	if got := Half(-7); got != -3 {
		t.Errorf("Half(-7) is %d, wrongly", got)
	}
}
