package config

import (
	"fmt"
	"os"
	"strings"

	"github.com/joho/godotenv"
)

type Config struct {
	Port               string
	Env                string
	DatabaseURL        string
	RedisURL           string
	JWTSecret          string
	JWTRefreshSecret   string
	AllowedOrigin      string
	TrustedProxies     []string
	OtelEndpoint       string
	ServiceName        string
	CloudWeaveEndpoint string
	CloudWeaveBucket   string
	CloudWeaveAccess   string
	CloudWeaveSecret   string
	CloudWeaveRegion   string
	ImageSigningSecret string
}

func Load() (*Config, error) {
	// Load .env only if variables are not already set in the environment.
	_ = godotenv.Load()

	port := getEnv("PORT", "8080")
	env := getEnv("ENV", "development")
	dbURL := os.Getenv("DATABASE_URL")
	redisURL := getEnv("REDIS_URL", "redis://localhost:6379/0")
	jwtSec := os.Getenv("JWT_SECRET")
	jwtRefSec := os.Getenv("JWT_REFRESH_SECRET")
	allowedOrigin := getEnv("ALLOWED_ORIGIN", "*")
	trustedProxiesRaw := getEnv("TRUSTED_PROXIES", "")
	var trustedProxies []string
	for _, p := range strings.Split(trustedProxiesRaw, ",") {
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			trustedProxies = append(trustedProxies, trimmed)
		}
	}
	otelEndpoint := getEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "")
	serviceName := getEnv("OTEL_SERVICE_NAME", "docstream")
	cwEndpoint := strings.TrimRight(getEnv("CLOUDWEAVE_ENDPOINT", ""), "/")
	cwBucket := getEnv("CLOUDWEAVE_BUCKET", "docstream-images")
	cwKey := os.Getenv("DOCSTREAM_CW_KEY")
	cwAccess := getEnv("CLOUDWEAVE_ACCESS_KEY", cwKey)
	cwSecret := getEnv("CLOUDWEAVE_SECRET_KEY", cwKey)
	if cwEndpoint == "" && cwKey != "" {
		cwEndpoint = "http://127.0.0.1:9000"
	}
	cwRegion := getEnv("CLOUDWEAVE_REGION", "us-east-1")
	imgSigningSecret := getEnv("IMAGE_SIGNING_SECRET", jwtSec)

	// Validate required variables
	if dbURL == "" {
		return nil, fmt.Errorf("DATABASE_URL is required")
	}
	if jwtSec == "" {
		return nil, fmt.Errorf("JWT_SECRET is required")
	}
	if jwtRefSec == "" {
		return nil, fmt.Errorf("JWT_REFRESH_SECRET is required")
	}

	return &Config{
		Port:               port,
		Env:                env,
		DatabaseURL:        dbURL,
		RedisURL:           redisURL,
		JWTSecret:          jwtSec,
		JWTRefreshSecret:   jwtRefSec,
		AllowedOrigin:      allowedOrigin,
		TrustedProxies:     trustedProxies,
		OtelEndpoint:       otelEndpoint,
		ServiceName:        serviceName,
		CloudWeaveEndpoint: cwEndpoint,
		CloudWeaveBucket:   cwBucket,
		CloudWeaveAccess:   cwAccess,
		CloudWeaveSecret:   cwSecret,
		CloudWeaveRegion:   cwRegion,
		ImageSigningSecret: imgSigningSecret,
	}, nil
}

func getEnv(key, defaultVal string) string {
	if val, ok := os.LookupEnv(key); ok {
		return val
	}
	return defaultVal
}
