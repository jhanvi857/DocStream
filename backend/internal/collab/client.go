package collab

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync"
	"time"

	"docstream/internal/document"
	"docstream/internal/ws"

	"github.com/google/uuid"
	"nhooyr.io/websocket"
)

const (
	writeWait  = 5 * time.Second
	pingPeriod = 30 * time.Second
)

// Client represents a connected user session on a specific document.
type Client struct {
	id            string
	mu            sync.RWMutex
	userID        string
	userName      string
	docID         string
	conn          *websocket.Conn
	send          chan ws.Message
	hub           *Hub
	role          document.Role
	isPendingAuth bool
	isGuest       bool
}

func (c *Client) UserID() string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.userID
}

func (c *Client) UserName() string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.userName != "" {
		return c.userName
	}
	return c.userID
}

func (c *Client) Role() document.Role {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.role
}

func (c *Client) IsPendingAuth() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.isPendingAuth
}

func NewClient(userID, userName, docID string, role document.Role, isPendingAuth bool, conn *websocket.Conn, hub *Hub) *Client {
	if userName == "" {
		userName = userID
	}
	return &Client{
		id:            uuid.New().String(),
		userID:        userID,
		userName:      userName,
		docID:         docID,
		conn:          conn,
		send:          make(chan ws.Message, 4096),
		hub:           hub,
		role:          role,
		isPendingAuth: isPendingAuth,
		isGuest:       userID == "" || len(userID) >= 6 && userID[:6] == "guest-",
	}
}

// read incoming messages from the WebSocket connection and push them to the Hub.
func (c *Client) ReadPump(ctx context.Context) {
	defer func() {
		c.hub.unregister <- c
		_ = c.conn.Close(websocket.StatusGoingAway, "client disconnected")
	}()

	// Apply read limit like 1 MB max payload.
	c.conn.SetReadLimit(1024 * 1024)

	for {
		select {
		case <-ctx.Done():
			return
		default:
			_, payload, err := c.conn.Read(ctx)
			if err != nil {
				if websocket.CloseStatus(err) == websocket.StatusNormalClosure ||
					websocket.CloseStatus(err) == websocket.StatusGoingAway {
					slog.Debug("websocket connection closed normally", "userID", c.UserID(), "docID", c.docID)
				} else {
					slog.Error("websocket read error", "error", err, "userID", c.UserID(), "docID", c.docID)
				}
				return
			}

			var msg ws.Message
			if err := json.Unmarshal(payload, &msg); err != nil {
				slog.Error("websocket JSON unmarshal error", "error", err, "userID", c.UserID())
				continue
			}

			// Validate document ID in message matches client path
			if msg.DocID != c.docID {
				slog.Warn("document ID mismatch in message", "clientDocID", c.docID, "msgDocID", msg.DocID)
				continue
			}

			// Dispatch message to hub
			c.hub.operation <- hubMessage{
				client:  c,
				message: msg,
				ctx:     ctx,
			}
		}
	}
}

// WritePump writes outgoing messages from the send channel to the client.
func (c *Client) WritePump(ctx context.Context) {
	ticker := time.NewTicker(pingPeriod)
	defer func() {
		ticker.Stop()
		_ = c.conn.Close(websocket.StatusGoingAway, "closing connection")
	}()

	for {
		select {
		case <-ctx.Done():
			return

		case msg, ok := <-c.send:
			if !ok {
				_ = c.conn.Write(ctx, websocket.MessageText, []byte(`{"type":"error","payload":"channel closed"}`))
				return
			}

			payload, err := json.Marshal(msg)
			if err != nil {
				slog.Error("failed to marshal message to client", "error", err)
				continue
			}

			writeCtx, cancel := context.WithTimeout(ctx, writeWait)
			err = c.conn.Write(writeCtx, websocket.MessageText, payload)
			cancel()
			if err != nil {
				slog.Error("websocket write error", "error", err, "userID", c.UserID())
				return
			}

		case <-ticker.C:
			writeCtx, cancel := context.WithTimeout(ctx, writeWait)
			err := c.conn.Ping(writeCtx)
			cancel()
			if err != nil {
				slog.Error("websocket ping error", "error", err, "userID", c.UserID())
				return
			}
		}
	}
}
