package realtime

import (
	"sync"
	"testing"
	"time"
)

func TestBrokerPubSubPresenceAndNonBlocking(t *testing.T) {
	b := NewBroker()
	topic := "draw:abc1234567"

	ch1, count1, unsub1 := b.Subscribe(topic)
	if count1 != 1 {
		t.Fatalf("expected initial count 1, got %d", count1)
	}
	// Drain initial presence broadcast caused by own subscription
	drainEvent(t, ch1, "presence")

	ch2, count2, unsub2 := b.Subscribe(topic)
	if count2 != 2 {
		t.Fatalf("expected second count 2, got %d", count2)
	}
	drainEvent(t, ch1, "presence")
	drainEvent(t, ch2, "presence")

	b.Publish(topic, "room_updated", map[string]string{"reason": "round_executed"})
	ev1 := drainEvent(t, ch1, "room_updated")
	ev2 := drainEvent(t, ch2, "room_updated")
	if string(ev1.Data) != `{"reason":"round_executed"}` || string(ev2.Data) != `{"reason":"round_executed"}` {
		t.Fatalf("unexpected payloads: %s / %s", ev1.Data, ev2.Data)
	}

	// Publish > 16 messages without draining ch2 to verify slow subscriber does not block
	for i := 0; i < 32; i++ {
		b.Publish(topic, "room_updated", map[string]int{"seq": i})
	}
	if b.OnlineCount(topic) != 2 {
		t.Fatalf("expected online count 2, got %d", b.OnlineCount(topic))
	}

	unsub2()
	if b.OnlineCount(topic) != 1 {
		t.Fatalf("expected online count 1 after unsub2, got %d", b.OnlineCount(topic))
	}

	unsub1()
	if b.OnlineCount(topic) != 0 {
		t.Fatalf("expected online count 0 after unsub1, got %d", b.OnlineCount(topic))
	}
}

func TestPublishDuringDisconnect(t *testing.T) {
	b := NewBroker()
	const topic = "gantt:test"
	var wg sync.WaitGroup
	start := make(chan struct{})
	for range 32 {
		ch, _, unsubscribe := b.Subscribe(topic)
		wg.Go(func() {
			<-start
			b.Publish(topic, "board_updated", struct{}{})
			unsubscribe()
			for range ch {
			}
		})
	}
	close(start)
	wg.Wait()
	if b.OnlineCount(topic) != 0 {
		t.Fatal("disconnected viewers still counted")
	}
}

func drainEvent(t *testing.T, ch <-chan Event, wantType string) Event {
	t.Helper()
	select {
	case ev := <-ch:
		if ev.Type != wantType {
			t.Fatalf("got event %q, want %q", ev.Type, wantType)
		}
		return ev
	case <-time.After(time.Second):
		t.Fatalf("timed out waiting for event %q", wantType)
		return Event{}
	}
}
