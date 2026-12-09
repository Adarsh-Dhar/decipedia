package articles

// Login is a stateless attestation: a successful call proves the caller
// controls the signing key. The backend verifies the transaction.
func Login(cur realm, nonce string) string {
	if !cur.IsCurrent() {
		panic("Login: invalid realm context")
	}
	if !cur.Previous().IsUserCall() {
		panic("Login: direct user call required")
	}
	if !validLoginNonce(nonce) {
		panic("Login: nonce must be 16-128 chars")
	}
	return nonce
}

func validLoginNonce(nonce string) bool {
	return len(nonce) >= 16 && len(nonce) <= 128
}
