package storage

import (
	"context"
	"os"
	"testing"
	"time"
)

func TestCloudWeaveLiveRoundtrip(t *testing.T) {
	if os.Getenv("CW_LIVE_TEST") != "1" {
		t.Skip("set CW_LIVE_TEST=1 to run live CloudWeave test")
	}

	key := os.Getenv("DOCSTREAM_CW_KEY")
	if key == "" {
		t.Skip("DOCSTREAM_CW_KEY not set")
	}

	endpoint := os.Getenv("CLOUDWEAVE_ENDPOINT")
	if endpoint == "" {
		endpoint = "http://127.0.0.1:9000"
	}

	client := NewCloudWeaveClient(endpoint, "docstream-images", key, key, "us-east-1", "")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if err := client.PutObject(ctx, "test/verify.png", "image/png", []byte("cw-verify-bytes")); err != nil {
		t.Fatalf("PutObject failed: %v", err)
	}

	data, ct, err := client.GetObject(ctx, "test/verify.png")
	if err != nil {
		t.Fatalf("GetObject failed: %v", err)
	}
	if string(data) != "cw-verify-bytes" {
		t.Fatalf("unexpected data: %q", string(data))
	}
	if err := client.DeleteObject(ctx, "test/verify.png"); err != nil {
		t.Fatalf("DeleteObject failed: %v", err)
	}
	if _, _, err := client.GetObject(ctx, "test/verify.png"); !os.IsNotExist(err) {
		t.Fatalf("expected not-exist after DeleteObject, got: %v", err)
	}
	t.Logf("CloudWeave S3 roundtrip (put/get/delete) passed! content-type=%s bytes=%d", ct, len(data))
}
