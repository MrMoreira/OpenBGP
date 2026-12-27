package main

import (
	"context"
	"net/netip"
	"os/exec"
	"sort"
	"strings"
	"time"
)

// Hardcoded isolated dummy interface name: never accepted from API or env.
const (
	dummyIface   = "openbgp0"
	ipCmdTimeout = 10 * time.Second
)

func isSingleHostCIDR(raw string) (netip.Prefix, error) {
	prefix, err := netip.ParsePrefix(raw)
	if err != nil || prefix != prefix.Masked() {
		return netip.Prefix{}, fail(codeConfigInvalid, "loopback IP must be a canonical CIDR")
	}
	isV4Host := prefix.Addr().Is4() && prefix.Bits() == 32
	isV6Host := prefix.Addr().Is6() && prefix.Bits() == 128
	if !isV4Host && !isV6Host {
		return netip.Prefix{}, fail(codeConfigInvalid, "loopback IP must be a /32 IPv4 or /128 IPv6 CIDR")
	}
	if !prefix.Addr().IsGlobalUnicast() {
		return netip.Prefix{}, fail(codeConfigInvalid, "loopback IP must be globally unicast")
	}
	for _, denied := range deniedPrefixRanges {
		if prefix.Addr().Is4() == denied.Addr().Is4() && prefixesOverlap(prefix, denied) {
			return netip.Prefix{}, fail(codeConfigInvalid, "loopback IP falls in a reserved range")
		}
	}
	return prefix, nil
}

// parseAssignedHostCIDRs parses `ip -o addr show dev openbgp0` output and returns
// canonical single-host public IPv4 (/32) and IPv6 (/128) CIDRs, ignoring
// link-local (fe80::) and non-host addresses.
func parseAssignedHostCIDRs(output string) []string {
	seen := make(map[string]struct{})
	var out []string
	for _, line := range strings.Split(output, "\n") {
		fields := strings.Fields(line)
		for i := 0; i < len(fields)-1; i++ {
			if fields[i] != "inet" && fields[i] != "inet6" {
				continue
			}
			prefix, err := netip.ParsePrefix(fields[i+1])
			if err != nil || prefix != prefix.Masked() {
				break
			}
			if prefix.Addr().IsLinkLocalUnicast() || !prefix.Addr().IsGlobalUnicast() {
				break
			}
			isV4Host := prefix.Addr().Is4() && prefix.Bits() == 32
			isV6Host := prefix.Addr().Is6() && prefix.Bits() == 128
			if !isV4Host && !isV6Host {
				break
			}
			canonical := prefix.String()
			if _, ok := seen[canonical]; !ok {
				seen[canonical] = struct{}{}
				out = append(out, canonical)
			}
			break
		}
	}
	sort.Strings(out)
	return out
}

func canonicalizeHostCIDRs(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	out := make([]string, 0, len(values))
	for _, raw := range values {
		prefix, err := netip.ParsePrefix(raw)
		if err != nil {
			continue
		}
		canonical := prefix.String()
		if _, ok := seen[canonical]; !ok {
			seen[canonical] = struct{}{}
			out = append(out, canonical)
		}
	}
	sort.Strings(out)
	return out
}

func diffDummyIPs(current, desired []string) (toAdd, toRemove []string) {
	curList := canonicalizeHostCIDRs(current)
	desList := canonicalizeHostCIDRs(desired)
	curSet := make(map[string]struct{}, len(curList))
	desSet := make(map[string]struct{}, len(desList))
	for _, c := range curList {
		curSet[c] = struct{}{}
	}
	for _, d := range desList {
		desSet[d] = struct{}{}
		if _, ok := curSet[d]; !ok {
			toAdd = append(toAdd, d)
		}
	}
	for _, c := range curList {
		if _, ok := desSet[c]; !ok {
			toRemove = append(toRemove, c)
		}
	}
	return toAdd, toRemove
}

func runIPCommand(ctx context.Context, args ...string) ([]byte, error) {
	cmdCtx, cancel := context.WithTimeout(ctx, ipCmdTimeout)
	defer cancel()
	return exec.CommandContext(cmdCtx, "ip", args...).CombinedOutput()
}

// reconcileDummyInterface manages ONLY the hardcoded `openbgp0` dummy interface.
// It is opt-in (OPENBGP_MANAGE_DUMMY=true|1) and never touches eth0 or any other link.
// Raw `ip` command output is intentionally never logged or returned.
func reconcileDummyInterface(ctx context.Context, enabled bool, desired []string) error {
	if !enabled {
		return nil
	}

	canonicalDesired := make([]string, 0, len(desired))
	seen := make(map[string]struct{}, len(desired))
	for _, raw := range desired {
		prefix, err := isSingleHostCIDR(raw)
		if err != nil {
			return err
		}
		canonical := prefix.String()
		if _, ok := seen[canonical]; !ok {
			seen[canonical] = struct{}{}
			canonicalDesired = append(canonicalDesired, canonical)
		}
	}

	out, err := runIPCommand(ctx, "-o", "addr", "show", "dev", dummyIface)
	exists := err == nil
	if !exists {
		if len(canonicalDesired) == 0 {
			return nil
		}
		if _, addErr := runIPCommand(ctx, "link", "add", dummyIface, "type", "dummy"); addErr != nil {
			return fail(codeDummyIfaceError, "could not create dummy interface")
		}
		if _, upErr := runIPCommand(ctx, "link", "set", "dev", dummyIface, "up"); upErr != nil {
			return fail(codeDummyIfaceError, "could not bring up dummy interface")
		}
	} else if len(canonicalDesired) > 0 {
		if _, upErr := runIPCommand(ctx, "link", "set", "dev", dummyIface, "up"); upErr != nil {
			return fail(codeDummyIfaceError, "could not bring up dummy interface")
		}
	}

	var current []string
	if exists {
		current = parseAssignedHostCIDRs(string(out))
	}
	toAdd, toRemove := diffDummyIPs(current, canonicalDesired)

	for _, cidr := range toAdd {
		if _, err := runIPCommand(ctx, "addr", "add", cidr, "dev", dummyIface); err != nil {
			return fail(codeDummyIfaceError, "could not add loopback IP to dummy interface")
		}
	}
	for _, cidr := range toRemove {
		if _, err := runIPCommand(ctx, "addr", "del", cidr, "dev", dummyIface); err != nil {
			return fail(codeDummyIfaceError, "could not remove stale loopback IP from dummy interface")
		}
	}
	return nil
}
