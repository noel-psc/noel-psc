package realtime

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"
)

// Event represents a single Server-Sent Event pushed to connected room clients.
type Event struct {
	Type string
	Data []byte
}

// Broker manages per-topic SSE subscribers and broadcasts non-blocking updates.
type Broker struct {
	mu     sync.RWMutex
	topics map[string]map[chan Event]struct{}
}

// NewBroker constructs an in-process pub/sub broker for room synchronization.
func NewBroker() *Broker {
	return &Broker{
		topics: make(map[string]map[chan Event]struct{}),
	}
}

// Subscribe registers a buffered event channel for topic and emits the updated online count.
func (b *Broker) Subscribe(topic string) (ch chan Event, onlineCount int, unsubscribe func()) {
	ch = make(chan Event, 16)

	b.mu.Lock()
	subs, ok := b.topics[topic]
	if !ok {
		subs = make(map[chan Event]struct{})
		b.topics[topic] = subs
	}
	subs[ch] = struct{}{}
	onlineCount = len(subs)
	b.mu.Unlock()

	b.publishPresence(topic, onlineCount)

	var once sync.Once
	unsubscribe = func() {
		once.Do(func() {
			b.mu.Lock()
			var remaining int
			if current, exists := b.topics[topic]; exists {
				delete(current, ch)
				remaining = len(current)
				if remaining == 0 {
					delete(b.topics, topic)
				}
			}
			b.mu.Unlock()
			close(ch)
			if remaining > 0 {
				b.publishPresence(topic, remaining)
			}
		})
	}
	return ch, onlineCount, unsubscribe
}

// OnlineCount returns the current number of active subscribers for topic.
func (b *Broker) OnlineCount(topic string) int {
	b.mu.RLock()
	defer b.mu.RUnlock()
	return len(b.topics[topic])
}

// Publish broadcasts a JSON-encoded event to all active subscribers of topic without blocking.
func (b *Broker) Publish(topic, eventType string, payload any) {
	if b == nil {
		return
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	ev := Event{Type: eventType, Data: raw}

	b.mu.RLock()
	subs := b.topics[topic]
	targets := make([]chan Event, 0, len(subs))
	for ch := range subs {
		targets = append(targets, ch)
	}
	b.mu.RUnlock()

	for _, ch := range targets {
		select {
		case ch <- ev:
		default:
			// Slow clients skip an intermediate event; reconnect/next event resyncs full state.
		}
	}
}

func (b *Broker) publishPresence(topic string, count int) {
	b.Publish(topic, "presence", map[string]int{"onlineCount": count})
}

// ServeSSE upgrades the HTTP response to an SSE stream with heartbeats until client disconnect.
func ServeSSE(w http.ResponseWriter, r *http.Request, broker *Broker, topic string, heartbeat time.Duration) {
	if heartbeat <= 0 {
		heartbeat = 25 * time.Second
	}

	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Time{})

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	ch, initialCount, unsubscribe := broker.Subscribe(topic)
	defer unsubscribe()

	initialPayload, _ := json.Marshal(map[string]int{"onlineCount": initialCount})
	if err := writeSSEFrame(w, rc, "presence", initialPayload); err != nil {
		return
	}

	ticker := time.NewTicker(heartbeat)
	defer ticker.Stop()

	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case ev, ok := <-ch:
			if !ok {
				return
			}
			if err := writeSSEFrame(w, rc, ev.Type, ev.Data); err != nil {
				return
			}
		case <-ticker.C:
			_ = rc.SetWriteDeadline(time.Time{})
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			if err := rc.Flush(); err != nil {
				return
			}
		}
	}
}

func writeSSEFrame(w http.ResponseWriter, rc *http.ResponseController, eventType string, data []byte) error {
	_ = rc.SetWriteDeadline(time.Time{})
	if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", eventType, data); err != nil {
		return err
	}
	return rc.Flush()
}
