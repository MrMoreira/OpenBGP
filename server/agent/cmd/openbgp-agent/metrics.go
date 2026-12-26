package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// HourlyMetric matches the control-plane schema for POST /api/v1/nodes/{id}/metrics.
type HourlyMetric struct {
	Prefix     string  `json:"prefix"`
	BucketHour string  `json:"bucket_hour"`
	InMbps     float64 `json:"in_mbps"`
	OutMbps    float64 `json:"out_mbps"`
	Requests   int64   `json:"requests"`
}

// metricsTracker holds the latest active prefixes so the background collector
// knows which CIDRs to attribute interface bandwidth samples to.
type metricsTracker struct {
	mu       sync.RWMutex
	prefixes []string
}

func (m *metricsTracker) SetPrefixes(prefixes []string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.prefixes = append([]string(nil), prefixes...)
}

func (m *metricsTracker) Prefixes() []string {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return append([]string(nil), m.prefixes...)
}

// readProcNetDev sums RX/TX bytes and RX packets across all non-loopback Linux interfaces.
func readProcNetDev() (rxBytes, txBytes, rxPackets uint64, ok bool) {
	f, err := os.Open("/proc/net/dev")
	if err != nil {
		return 0, 0, 0, false
	}
	defer f.Close()
	return parseProcNetDev(f)
}

func parseProcNetDev(r io.Reader) (rxBytes, txBytes, rxPackets uint64, ok bool) {
	scanner := bufio.NewScanner(r)
	lineNum := 0
	for scanner.Scan() {
		lineNum++
		if lineNum <= 2 {
			continue // skip header lines
		}
		line := strings.TrimSpace(scanner.Text())
		colon := strings.IndexByte(line, ':')
		if colon <= 0 {
			continue
		}
		iface := strings.TrimSpace(line[:colon])
		if iface == "lo" || strings.HasPrefix(iface, "docker") || strings.HasPrefix(iface, "veth") {
			continue
		}
		fields := strings.Fields(line[colon+1:])
		if len(fields) < 10 {
			continue
		}
		rxB, err1 := strconv.ParseUint(fields[0], 10, 64)
		rxP, err2 := strconv.ParseUint(fields[1], 10, 64)
		txB, err3 := strconv.ParseUint(fields[8], 10, 64)
		if err1 != nil || err2 != nil || err3 != nil {
			continue
		}
		rxBytes += rxB
		rxPackets += rxP
		txBytes += txB
	}
	return rxBytes, txBytes, rxPackets, true
}

// startMetricsLoop samples /proc/net/dev every 60s and reports outbound HTTPS telemetry
// to POST /api/v1/nodes/{id}/metrics without opening any inbound ports.
func startMetricsLoop(api string, cred *Credential, tracker *metricsTracker) {
	prevRx, prevTx, prevPkts, ok := readProcNetDev()
	if !ok {
		return
	}
	prevTime := time.Now().UTC()

	ticker := time.NewTicker(60 * time.Second)
	defer ticker.Stop()

	for now := range ticker.C {
		now = now.UTC()
		curRx, curTx, curPkts, ok := readProcNetDev()
		if !ok {
			continue
		}
		elapsed := now.Sub(prevTime).Seconds()
		if elapsed <= 0 || curRx < prevRx || curTx < prevTx || curPkts < prevPkts {
			prevRx, prevTx, prevPkts, prevTime = curRx, curTx, curPkts, now
			continue
		}

		inMbps := float64(curRx-prevRx) * 8.0 / elapsed / 1_000_000.0
		outMbps := float64(curTx-prevTx) * 8.0 / elapsed / 1_000_000.0
		reqDelta := int64(curPkts - prevPkts)
		prevRx, prevTx, prevPkts, prevTime = curRx, curTx, curPkts, now

		prefixes := tracker.Prefixes()
		if len(prefixes) == 0 {
			continue
		}

		bucket := now.Truncate(time.Hour).Format("2006-01-02T15:00:00Z")
		share := float64(len(prefixes))
		samples := make([]HourlyMetric, 0, len(prefixes))
		for _, p := range prefixes {
			samples = append(samples, HourlyMetric{
				Prefix:     p,
				BucketHour: bucket,
				InMbps:     inMbps / share,
				OutMbps:    outMbps / share,
				Requests:   reqDelta / int64(len(prefixes)),
			})
		}
		reportMetrics(api, cred, samples)
	}
}

func reportMetrics(api string, c *Credential, hourly []HourlyMetric) {
	if c == nil || !isValidNodeID(c.NodeID) || len(hourly) == 0 {
		return
	}
	body, err := json.Marshal(map[string]any{"hourly": hourly})
	if err != nil {
		return
	}
	endpoint := fmt.Sprintf("%s/api/v1/nodes/%s/metrics", api, url.PathEscape(c.NodeID))
	req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return
	}
	req.Header.Set("Authorization", "Bearer "+c.Secret)
	req.Header.Set("Content-Type", "application/json")
	if resp, err := httpc.Do(req); err == nil {
		resp.Body.Close()
	}
}
