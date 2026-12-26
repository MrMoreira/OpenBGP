package main

import (
	"strings"
	"testing"
)

func TestParseProcNetDev(t *testing.T) {
	sample := `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 1000000   10000    0    0    0     0          0         0  1000000   10000    0    0    0     0       0          0
docker0:  50000     500    0    0    0     0          0         0    50000     500    0    0    0     0       0          0
veth123:  20000     200    0    0    0     0          0         0    20000     200    0    0    0     0       0          0
  eth0:   4000       40    0    0    0     0          0         0     8000      80    0    0    0     0       0          0
  eth1:   1000       10    0    0    0     0          0         0     2000      20    0    0    0     0       0          0
`
	rxB, txB, rxP, ok := parseProcNetDev(strings.NewReader(sample))
	if !ok {
		t.Fatal("expected ok = true")
	}
	if rxB != 5000 || txB != 10000 || rxP != 50 {
		t.Fatalf("got rxB=%d txB=%d rxP=%d, want 5000/10000/50", rxB, txB, rxP)
	}
}

func TestMetricsTrackerCopyIsolation(t *testing.T) {
	m := &metricsTracker{}
	input := []string{"8.8.8.0/24"}
	m.SetPrefixes(input)
	input[0] = "1.1.1.0/24"

	got := m.Prefixes()
	if len(got) != 1 || got[0] != "8.8.8.0/24" {
		t.Fatalf("expected isolated prefix copy, got %v", got)
	}
	got[0] = "9.9.9.0/24"
	if again := m.Prefixes(); again[0] != "8.8.8.0/24" {
		t.Fatalf("expected returned slice to be isolated, got %v", again)
	}
}
