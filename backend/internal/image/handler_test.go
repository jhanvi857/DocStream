package image

import (
	"testing"
	"time"
)

func TestDetectAllowedImageType(t *testing.T) {
	pngBytes := []byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D}
	if ct, ext, ok := detectAllowedImageType(pngBytes); !ok || ct != "image/png" || ext != "png" {
		t.Fatalf("expected png, got ok=%v ct=%s ext=%s", ok, ct, ext)
	}

	jpgBytes := []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00, 0x01}
	if ct, ext, ok := detectAllowedImageType(jpgBytes); !ok || ct != "image/jpeg" || ext != "jpg" {
		t.Fatalf("expected jpeg, got ok=%v ct=%s ext=%s", ok, ct, ext)
	}

	webpBytes := []byte{'R', 'I', 'F', 'F', 0x24, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P'}
	if ct, ext, ok := detectAllowedImageType(webpBytes); !ok || ct != "image/webp" || ext != "webp" {
		t.Fatalf("expected webp, got ok=%v ct=%s ext=%s", ok, ct, ext)
	}

	svgBytes := []byte("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>")
	if _, _, ok := detectAllowedImageType(svgBytes); ok {
		t.Fatalf("expected svg to be rejected")
	}
}

func TestSignedURLVerification(t *testing.T) {
	h := NewHandler(nil, nil, nil, "test-secret")
	future := time.Now().Add(10 * time.Minute).Unix()
	past := time.Now().Add(-10 * time.Minute).Unix()

	sig := h.computeSignature("doc-1", "img-1", "9999999999")
	if h.verifySignature("doc-1", "img-1", "100", sig) {
		t.Fatalf("expected mismatched expires to fail")
	}

	validSig := h.computeSignature("doc-1", "img-1", formatInt64(future))
	if !h.verifySignature("doc-1", "img-1", formatInt64(future), validSig) {
		t.Fatalf("expected valid signature to pass")
	}
	if h.verifySignature("doc-2", "img-1", formatInt64(future), validSig) {
		t.Fatalf("expected wrong docID to fail")
	}

	expiredSig := h.computeSignature("doc-1", "img-1", formatInt64(past))
	if h.verifySignature("doc-1", "img-1", formatInt64(past), expiredSig) {
		t.Fatalf("expected expired signature to fail")
	}
}

func formatInt64(v int64) string {
	if v < 0 {
		return "-" + formatUint64(uint64(-v))
	}
	return formatUint64(uint64(v))
}

func formatUint64(v uint64) string {
	if v == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for v > 0 {
		i--
		buf[i] = byte('0' + v%10)
		v /= 10
	}
	return string(buf[i:])
}
