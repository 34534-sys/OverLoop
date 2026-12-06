package radar

import (
	"crypto/rand"
	"math/big"
)

const codeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"

// newCaseCode returns "CS" + 6 characters without look-alikes (0/O, 1/I).
func newCaseCode() (string, error) {
	b := []byte("CS")
	for range 6 {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(codeAlphabet))))
		if err != nil {
			return "", err
		}
		b = append(b, codeAlphabet[n.Int64()])
	}
	return string(b), nil
}
