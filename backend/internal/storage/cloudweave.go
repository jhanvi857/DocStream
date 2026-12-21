package storage

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// ObjectStore abstracts CloudWeave S3-compatible object storage with a local fallback for dev/tests.
type ObjectStore interface {
	PutObject(ctx context.Context, key, contentType string, data []byte) error
	GetObject(ctx context.Context, key string) ([]byte, string, error)
	DeleteObject(ctx context.Context, key string) error
}

// CloudWeaveClient implements AWS SigV4 path-style S3 PUT/GET against CloudWeave.
type CloudWeaveClient struct {
	endpoint   string
	bucket     string
	accessKey  string
	secretKey  string
	region     string
	localDir   string
	httpClient *http.Client
}

// NewCloudWeaveClient creates a CloudWeave S3 client. If endpoint is empty, it falls back to localDir.
func NewCloudWeaveClient(endpoint, bucket, accessKey, secretKey, region, localDir string) *CloudWeaveClient {
	if region == "" {
		region = "us-east-1"
	}
	if localDir == "" {
		localDir = "./data/cloudweave"
	}
	return &CloudWeaveClient{
		endpoint:  strings.TrimRight(endpoint, "/"),
		bucket:    bucket,
		accessKey: accessKey,
		secretKey: secretKey,
		region:    region,
		localDir:  localDir,
		httpClient: &http.Client{
			Timeout: 20 * time.Second,
		},
	}
}

func (c *CloudWeaveClient) useLocalFallback() bool {
	return c.endpoint == "" || c.accessKey == "" || c.secretKey == ""
}

// PutObject uploads bytes to CloudWeave S3 (or local fallback when unconfigured).
func (c *CloudWeaveClient) PutObject(ctx context.Context, key, contentType string, data []byte) error {
	if c.useLocalFallback() {
		target := filepath.Join(c.localDir, filepath.FromSlash(key))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return fmt.Errorf("mkdir local object dir: %w", err)
		}
		if err := os.WriteFile(target, data, 0o600); err != nil {
			return fmt.Errorf("write local object: %w", err)
		}
		_ = os.WriteFile(target+".ct", []byte(contentType), 0o600)
		return nil
	}

	reqURL := fmt.Sprintf("%s/%s/%s", c.endpoint, c.bucket, strings.TrimLeft(key, "/"))
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, reqURL, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", contentType)
	if c.accessKey != "" {
		req.Header.Set("X-API-Key", c.accessKey)
	}
	c.signV4(req, data)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("cloudweave put request failed: %w", err)
	}
	defer resp.Body.Close()

	// Auto-create bucket on first upload if NoSuchBucket (404)
	if resp.StatusCode == http.StatusNotFound {
		_ = c.ensureBucket(ctx)
		retryReq, rErr := http.NewRequestWithContext(ctx, http.MethodPut, reqURL, bytes.NewReader(data))
		if rErr == nil {
			retryReq.Header.Set("Content-Type", contentType)
			if c.accessKey != "" {
				retryReq.Header.Set("X-API-Key", c.accessKey)
			}
			c.signV4(retryReq, data)
			retryResp, rDoErr := c.httpClient.Do(retryReq)
			if rDoErr == nil {
				defer retryResp.Body.Close()
				if retryResp.StatusCode >= 200 && retryResp.StatusCode < 300 {
					return nil
				}
			}
		}
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("cloudweave put returned %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

// GetObject fetches bytes and content-type from CloudWeave S3 (or local fallback).
func (c *CloudWeaveClient) GetObject(ctx context.Context, key string) ([]byte, string, error) {
	if c.useLocalFallback() {
		target := filepath.Join(c.localDir, filepath.FromSlash(key))
		data, err := os.ReadFile(target)
		if err != nil {
			return nil, "", err
		}
		ctBytes, err := os.ReadFile(target + ".ct")
		ct := "application/octet-stream"
		if err == nil && len(ctBytes) > 0 {
			ct = strings.TrimSpace(string(ctBytes))
		}
		return data, ct, nil
	}

	reqURL := fmt.Sprintf("%s/%s/%s", c.endpoint, c.bucket, strings.TrimLeft(key, "/"))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return nil, "", err
	}
	if c.accessKey != "" {
		req.Header.Set("X-API-Key", c.accessKey)
	}
	c.signV4(req, nil)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("cloudweave get request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return nil, "", os.ErrNotExist
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return nil, "", fmt.Errorf("cloudweave get returned %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
	if err != nil {
		return nil, "", err
	}
	ct := resp.Header.Get("Content-Type")
	if ct == "" {
		ct = "application/octet-stream"
	}
	return data, ct, nil
}

// DeleteObject removes an object from CloudWeave S3 (or local fallback). Missing objects are ignored.
func (c *CloudWeaveClient) DeleteObject(ctx context.Context, key string) error {
	if c.useLocalFallback() {
		target := filepath.Join(c.localDir, filepath.FromSlash(key))
		if err := os.Remove(target); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("remove local object: %w", err)
		}
		if err := os.Remove(target + ".ct"); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("remove local object metadata: %w", err)
		}
		return nil
	}

	reqURL := fmt.Sprintf("%s/%s/%s", c.endpoint, c.bucket, strings.TrimLeft(key, "/"))
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, reqURL, nil)
	if err != nil {
		return err
	}
	if c.accessKey != "" {
		req.Header.Set("X-API-Key", c.accessKey)
	}
	c.signV4(req, nil)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("cloudweave delete request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("cloudweave delete returned %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

func (c *CloudWeaveClient) signV4(req *http.Request, payload []byte) {
	now := time.Now().UTC()
	amzDate := now.Format("20060102T150405Z")
	dateStamp := now.Format("20060102")

	payloadSum := sha256.Sum256(payload)
	payloadHash := hex.EncodeToString(payloadSum[:])

	parsed, _ := url.Parse(req.URL.String())
	host := parsed.Host
	canonicalURI := parsed.EscapedPath()
	if canonicalURI == "" {
		canonicalURI = "/"
	}

	req.Header.Set("Host", host)
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", payloadHash)

	canonicalHeaders := fmt.Sprintf("host:%s\nx-amz-content-sha256:%s\nx-amz-date:%s\n", host, payloadHash, amzDate)
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"

	canonicalRequest := strings.Join([]string{
		req.Method,
		canonicalURI,
		parsed.RawQuery,
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	}, "\n")

	crSum := sha256.Sum256([]byte(canonicalRequest))
	credentialScope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, c.region)
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		credentialScope,
		hex.EncodeToString(crSum[:]),
	}, "\n")

	kDate := hmacSHA256([]byte("AWS4"+c.secretKey), []byte(dateStamp))
	kRegion := hmacSHA256(kDate, []byte(c.region))
	kService := hmacSHA256(kRegion, []byte("s3"))
	kSigning := hmacSHA256(kService, []byte("aws4_request"))
	signature := hex.EncodeToString(hmacSHA256(kSigning, []byte(stringToSign)))

	authHeader := fmt.Sprintf(
		"AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		c.accessKey, credentialScope, signedHeaders, signature,
	)
	req.Header.Set("Authorization", authHeader)
}

func (c *CloudWeaveClient) ensureBucket(ctx context.Context) error {
	bucketURL := fmt.Sprintf("%s/%s", c.endpoint, c.bucket)
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, bucketURL, nil)
	if err != nil {
		return err
	}
	if c.accessKey != "" {
		req.Header.Set("X-API-Key", c.accessKey)
	}
	c.signV4(req, nil)
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return nil
}

func hmacSHA256(key, data []byte) []byte {
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write(data)
	return mac.Sum(nil)
}
