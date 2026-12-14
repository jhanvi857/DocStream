package middleware

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	pkgErrors "docstream/pkg/errors"
)

type ipLimiter struct {
	tokens     float64
	lastRefill time.Time
}

// RateLimiter implements token bucket rate limiters per client IP.
type RateLimiter struct {
	mu             sync.Mutex
	limiters       map[string]*ipLimiter
	capacity       float64
	refillRate     float64
	trustedProxies []*net.IPNet
}

func NewRateLimiter(rateLimit int, window time.Duration, trustedProxies ...string) *RateLimiter {
	capacity := float64(rateLimit)
	refillRate := capacity / window.Seconds()
	var parsed []*net.IPNet
	for _, entry := range trustedProxies {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if strings.Contains(entry, "/") {
			if _, ipNet, err := net.ParseCIDR(entry); err == nil {
				parsed = append(parsed, ipNet)
			}
		} else if ip := net.ParseIP(entry); ip != nil {
			bits := 32
			if ip.To4() == nil {
				bits = 128
			}
			parsed = append(parsed, &net.IPNet{IP: ip, Mask: net.CIDRMask(bits, bits)})
		}
	}

	rl := &RateLimiter{
		limiters:       make(map[string]*ipLimiter),
		capacity:       capacity,
		refillRate:     refillRate,
		trustedProxies: parsed,
	}

	// Start background cleanup routine to prevent memory leak
	go rl.cleanupLoop()

	return rl
}

func (rl *RateLimiter) cleanupLoop() {
	ticker := time.NewTicker(10 * time.Minute)
	for range ticker.C {
		rl.mu.Lock()
		now := time.Now()
		for ip, limiter := range rl.limiters {
			if now.Sub(limiter.lastRefill) > 1*time.Hour {
				delete(rl.limiters, ip)
			}
		}
		rl.mu.Unlock()
	}
}

// Middleware returns an HTTP handler wrapping the next handler in rate limiting.
func (rl *RateLimiter) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := rl.getIP(r)

		rl.mu.Lock()
		limiter, exists := rl.limiters[ip]
		now := time.Now()

		if !exists {
			limiter = &ipLimiter{
				tokens:     rl.capacity,
				lastRefill: now,
			}
			rl.limiters[ip] = limiter
		} else {
			// Refill tokens based on time drift
			elapsed := now.Sub(limiter.lastRefill).Seconds()
			limiter.tokens += elapsed * rl.refillRate
			if limiter.tokens > rl.capacity {
				limiter.tokens = rl.capacity
			}
			limiter.lastRefill = now
		}

		if limiter.tokens < 1.0 {
			rl.mu.Unlock()
			pkgErrors.NewAppError(http.StatusTooManyRequests, "RATE_LIMIT_EXCEEDED", "Too many requests. Please try again later.").WriteJSON(w)
			return
		}

		limiter.tokens -= 1.0
		rl.mu.Unlock()

		next.ServeHTTP(w, r)
	})
}

func (rl *RateLimiter) isTrustedProxy(ipStr string) bool {
	ip := net.ParseIP(ipStr)
	if ip == nil {
		return false
	}
	for _, netRange := range rl.trustedProxies {
		if netRange.Contains(ip) {
			return true
		}
	}
	return false
}

func (rl *RateLimiter) getIP(r *http.Request) string {
	remoteIP := r.RemoteAddr
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		remoteIP = host
	}

	if len(rl.trustedProxies) > 0 && rl.isTrustedProxy(remoteIP) {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			// Walk right-to-left to find the first non-trusted-proxy IP.
			for i := len(parts) - 1; i >= 0; i-- {
				candidate := strings.TrimSpace(parts[i])
				if candidate != "" && !rl.isTrustedProxy(candidate) {
					return candidate
				}
			}
			if first := strings.TrimSpace(parts[0]); first != "" {
				return first
			}
		}
	}
	return remoteIP
}
