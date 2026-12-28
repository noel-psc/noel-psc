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

const (
	maxSSEPerIP    = 10
	maxSSEPerTopic = 100
	maxSSEGlobal   = 500
)

// Broker manages per-topic SSE subscribers and broadcasts non-blocking updates.
type Broker struct {
	mu     sync.RWMutex
	topics map[string]map[chan Event]struct{}
	byIP   map[string]int
	total  int
}

// NewBroker constructs an in-process pub/sub broker for room synchronization.
func NewBroker() *Broker {
	return &Broker{
		topics: make(map[string]map[chan Event]struct{}),
		byIP:   make(map[string]int),
	}
}

// Subscribe registers a buffered event channel for topic without per-IP caps (used internally for workspace watchers).
func (b *Broker) Subscribe(topic string) (ch chan Event, onlineCount int, unsubscribe func()) {
	ch, onlineCount, unsubscribe, _ = b.SubscribeLimited(topic, "")
	return ch, onlineCount, unsubscribe
}

// SubscribeLimited registers a subscriber while enforcing global, topic, and per-IP caps.
func (b *Broker) SubscribeLimited(topic, clientIP string) (ch chan Event, onlineCount int, unsubscribe func(), ok bool) {
	ch = make(chan Event, 16)

	b.mu.Lock()
	subs, exists := b.topics[topic]
	if clientIP != "" && (b.total >= maxSSEGlobal || len(subs) >= maxSSEPerTopic || b.byIP[clientIP] >= maxSSEPerIP) {
		b.mu.Unlock()
		return nil, 0, func() {}, false
	}
	if !exists {
		subs = make(map[chan Event]struct{})
		b.topics[topic] = subs
	}
	subs[ch] = struct{}{}
	onlineCount = len(subs)
	if clientIP != "" {
		b.byIP[clientIP]++
		b.total++
	}
	b.mu.Unlock()

	b.publishPresence(topic, onlineCount)

	var once sync.Once
	unsubscribe = func() {
		once.Do(func() {
			b.mu.Lock()
			var remaining int
			if current, hasTopic := b.topics[topic]; hasTopic {
				delete(current, ch)
				remaining = len(current)
				if remaining == 0 {
					delete(b.topics, topic)
				}
			}
			if clientIP != "" {
				if n := b.byIP[clientIP] - 1; n <= 0 {
					delete(b.byIP, clientIP)
				} else {
					b.byIP[clientIP] = n
				}
				if b.total > 0 {
					b.total--
				}
			}
			b.mu.Unlock()
			close(ch)
			if remaining > 0 {
				b.publishPresence(topic, remaining)
			}
		})
	}
	return ch, onlineCount, unsubscribe, true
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

	// Hold the read lock through each nonblocking send. Unsubscribe must
	// remove the channel under the write lock before it can close it.
	b.mu.RLock()
	defer b.mu.RUnlock()
	for ch := range b.topics[topic] {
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

// Stream handles SSE framing and flushing. Private topics control the
// subscription lifetime themselves so they can enforce session revocation.
type Stream struct {
	w  http.ResponseWriter
	rc *http.ResponseController
}

func NewStream(w http.ResponseWriter) *Stream {
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	if w.Header().Get("Cache-Control") == "" {
		w.Header().Set("Cache-Control", "no-cache, no-transform")
	}
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	return &Stream{w: w, rc: http.NewResponseController(w)}
}

func (s *Stream) Send(ev Event) error {
	_ = s.rc.SetWriteDeadline(time.Time{})
	if _, err := fmt.Fprintf(s.w, "event: %s\ndata: %s\n\n", ev.Type, ev.Data); err != nil {
		return err
	}
	return s.rc.Flush()
}

func (s *Stream) Ping() error {
	_ = s.rc.SetWriteDeadline(time.Time{})
	if _, err := fmt.Fprint(s.w, ": ping\n\n"); err != nil {
		return err
	}
	return s.rc.Flush()
}
