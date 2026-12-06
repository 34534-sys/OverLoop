package handlers

import (
	"crypto/rand"
	"math/big"
)

// uniqDigits returns n random decimal digits for test phones and member codes.
// (time.Now().UnixNano() % 1e6 repeats on macOS, whose clock ticks in microseconds.)
func uniqDigits(n int) string {
	out := make([]byte, n)
	for i := range out {
		d, _ := rand.Int(rand.Reader, big.NewInt(10))
		out[i] = byte('0' + d.Int64())
	}
	return string(out)
}
