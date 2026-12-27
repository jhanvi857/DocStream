package collab

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"docstream/internal/crdt"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

// wrap a collab operation, style update, or permission revocation with the publishing server's instance ID.
type RedisMessage struct {
	SenderInstanceID string          `json:"sender_instance_id"`
	Type             string          `json:"type,omitempty"`
	Op               crdt.Op         `json:"op"`
	StylePayload     json.RawMessage `json:"style_payload,omitempty"`
	CommentPayload   json.RawMessage `json:"comment_payload,omitempty"`
	UserID           string          `json:"user_id,omitempty"`
}

// coordinate Redis publication and subscription channels.
type RedisPubSub struct {
	client     *redis.Client
	instanceID string
}

func NewRedisPubSub(client *redis.Client, instanceID string) *RedisPubSub {
	return &RedisPubSub{
		client:     client,
		instanceID: instanceID,
	}
}

// marshal and broadcast an operation onto the Redis channel.
func (rps *RedisPubSub) PublishOp(ctx context.Context, docID string, op crdt.Op) error {
	msg := RedisMessage{
		SenderInstanceID: rps.instanceID,
		Op:               op,
	}

	payload, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("failed to marshal Redis pubsub message: %w", err)
	}

	channel := fmt.Sprintf("doc:%s", docID)
	if err := rps.client.Publish(ctx, channel, payload).Err(); err != nil {
		return fmt.Errorf("failed to publish to Redis: %w", err)
	}

	return nil
}

// PublishStyle broadcasts a document style update onto the Redis channel.
func (rps *RedisPubSub) PublishStyle(ctx context.Context, docID string, stylePayload json.RawMessage) error {
	msg := RedisMessage{
		SenderInstanceID: rps.instanceID,
		Type:             "style_update",
		StylePayload:     stylePayload,
	}

	payload, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("failed to marshal Redis style message: %w", err)
	}

	channel := fmt.Sprintf("doc:%s", docID)
	if err := rps.client.Publish(ctx, channel, payload).Err(); err != nil {
		return fmt.Errorf("failed to publish style to Redis: %w", err)
	}

	return nil
}

// PublishCommentUpdate broadcasts a document comment change onto the Redis channel.
func (rps *RedisPubSub) PublishCommentUpdate(ctx context.Context, docID string, commentPayload json.RawMessage) error {
	if rps == nil || rps.client == nil {
		return nil
	}
	msg := RedisMessage{
		SenderInstanceID: rps.instanceID,
		Type:             "comment_update",
		CommentPayload:   commentPayload,
	}

	payload, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("failed to marshal Redis comment message: %w", err)
	}

	channel := fmt.Sprintf("doc:%s", docID)
	if err := rps.client.Publish(ctx, channel, payload).Err(); err != nil {
		return fmt.Errorf("failed to publish comment update to Redis: %w", err)
	}

	return nil
}

// PublishPermissionRevoked broadcasts a permission change onto the doc Redis channel so all instances re-verify active clients.
func (rps *RedisPubSub) PublishPermissionRevoked(ctx context.Context, docID, userID string) error {
	if rps == nil || rps.client == nil {
		return nil
	}
	msg := RedisMessage{
		SenderInstanceID: rps.instanceID,
		Type:             "permission_revoked",
		UserID:           userID,
	}
	payload, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("failed to marshal permission revocation: %w", err)
	}
	channel := fmt.Sprintf("doc:%s", docID)
	return rps.client.Publish(ctx, channel, payload).Err()
}

// IssueWSTicket stores a short-lived, single-use WebSocket ticket in Redis bound to userID and docID.
func (rps *RedisPubSub) IssueWSTicket(ctx context.Context, userID, docID string) (string, error) {
	if rps == nil || rps.client == nil {
		return "", fmt.Errorf("redis unavailable")
	}
	ticket := uuid.New().String()
	key := fmt.Sprintf("ws:ticket:%s", ticket)
	val := fmt.Sprintf("%s:%s", userID, docID)
	if err := rps.client.Set(ctx, key, val, 30*time.Second).Err(); err != nil {
		return "", fmt.Errorf("failed to store ws ticket: %w", err)
	}
	return ticket, nil
}

// ConsumeWSTicket atomically retrieves and deletes a single-use WebSocket ticket, verifying it matches expectedDocID.
func (rps *RedisPubSub) ConsumeWSTicket(ctx context.Context, ticket, expectedDocID string) (string, error) {
	if rps == nil || rps.client == nil || ticket == "" {
		return "", fmt.Errorf("invalid ticket")
	}
	key := fmt.Sprintf("ws:ticket:%s", ticket)
	val, err := rps.client.GetDel(ctx, key).Result()
	if err != nil {
		return "", fmt.Errorf("ticket invalid or expired: %w", err)
	}
	parts := strings.SplitN(val, ":", 2)
	if len(parts) != 2 || parts[1] != expectedDocID || parts[0] == "" {
		return "", fmt.Errorf("ticket document mismatch")
	}
	return parts[0], nil
}

// PresenceEntry represents a presence record stored in Redis.
type PresenceEntry struct {
	ConnID   string `json:"conn_id"`
	UserID   string `json:"user_id"`
	UserName string `json:"user_name"`
	Color    string `json:"color"`
}

// SetPresence records or refreshes presence in Redis with a TTL.
func (rps *RedisPubSub) SetPresence(ctx context.Context, docID, connID, userID, userName, color string) error {
	if rps == nil || rps.client == nil {
		return nil
	}

	entry := PresenceEntry{
		ConnID:   connID,
		UserID:   userID,
		UserName: userName,
		Color:    color,
	}
	data, err := json.Marshal(entry)
	if err != nil {
		return err
	}

	hashKey := fmt.Sprintf("doc:%s:presence", docID)
	if err := rps.client.HSet(ctx, hashKey, connID, string(data)).Err(); err != nil {
		return err
	}
	// Expire the hash key automatically after 60s of inactivity
	rps.client.Expire(ctx, hashKey, 60*time.Second)
	return nil
}

// ReconcileGuestPresence removes any guest-prefixed presence entry associated with connID from Redis.
// Returns the stale guest ID if one was found and removed.
func (rps *RedisPubSub) ReconcileGuestPresence(ctx context.Context, docID, connID string) (string, error) {
	if rps == nil || rps.client == nil {
		return "", nil
	}

	hashKey := fmt.Sprintf("doc:%s:presence", docID)
	val, err := rps.client.HGet(ctx, hashKey, connID).Result()
	if err != nil {
		return "", nil // No prior entry
	}

	var entry PresenceEntry
	if err := json.Unmarshal([]byte(val), &entry); err != nil {
		return "", nil
	}

	if strings.HasPrefix(entry.UserID, "guest-") {
		// Delete the stale guest entry from Redis presence hash
		rps.client.HDel(ctx, hashKey, connID)
		return entry.UserID, nil
	}

	return "", nil
}

// RemovePresence purges presence for a connection ID from Redis.
func (rps *RedisPubSub) RemovePresence(ctx context.Context, docID, connID string) error {
	if rps == nil || rps.client == nil {
		return nil
	}

	hashKey := fmt.Sprintf("doc:%s:presence", docID)
	return rps.client.HDel(ctx, hashKey, connID).Err()
}

