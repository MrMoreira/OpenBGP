package main

import (
	"fmt"
	"net/netip"
	"regexp"
	"strconv"
	"strings"
)

var sessionNamePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,31}$`)

// These ranges must never be originated as public unicast announcements by the
// default agent policy. The provider/panel must additionally verify ownership
// and apply RPKI/IRR policy before publishing a desired state.
var deniedPrefixRanges = mustParsePrefixes([]string{
	"0.0.0.0/8",
	"10.0.0.0/8",
	"100.64.0.0/10",
	"127.0.0.0/8",
	"169.254.0.0/16",
	"172.16.0.0/12",
	"192.0.0.0/24",
	"192.0.2.0/24",
	"192.168.0.0/16",
	"198.18.0.0/15",
	"198.51.100.0/24",
	"203.0.113.0/24",
	"224.0.0.0/4",
	"240.0.0.0/4",
	"::/128",
	"::1/128",
	"fc00::/7",
	"fe80::/10",
	"ff00::/8",
	"2001:db8::/32",
})

func mustParsePrefixes(values []string) []netip.Prefix {
	out := make([]netip.Prefix, 0, len(values))
	for _, value := range values {
		out = append(out, netip.MustParsePrefix(value))
	}
	return out
}

func prefixesOverlap(a, b netip.Prefix) bool {
	return a.Contains(b.Addr()) || b.Contains(a.Addr())
}

// validateDesired applies conservative local checks before any configuration
// is rendered. It is not a substitute for prefix ownership, RPKI or IRR checks.
func validateDesired(d *Desired) error {
	if d == nil {
		return fail(codeConfigInvalid, "desired state is missing")
	}
	if d.Revision < 1 || d.ASN == 0 || strings.TrimSpace(d.RouterID) == "" || len(d.Sessions) == 0 {
		return fail(codeConfigInvalid, "revision, ASN, router ID and sessions are required")
	}

	routerID, err := netip.ParseAddr(d.RouterID)
	if err != nil || !routerID.Is4() || !routerID.IsGlobalUnicast() {
		return fail(codeConfigInvalid, "router ID must be a valid unicast IPv4 address")
	}

	seenPrefixes := make(map[string]struct{}, len(d.Prefixes))
	for _, raw := range d.Prefixes {
		prefix, err := netip.ParsePrefix(raw)
		if err != nil || prefix != prefix.Masked() {
			return fail(codeConfigInvalid, "prefix is invalid or not in canonical form: %s", raw)
		}
		if !prefix.Addr().Is4() {
			return fail(codeConfigInvalid, "IPv6 announcements are not supported by this agent version: %s", raw)
		}
		if !prefix.Addr().IsGlobalUnicast() {
			return fail(codeConfigInvalid, "non-global prefix rejected: %s", raw)
		}
		for _, denied := range deniedPrefixRanges {
			if prefix.Addr().Is4() == denied.Addr().Is4() && prefixesOverlap(prefix, denied) {
				return fail(codeConfigInvalid, "reserved prefix range rejected: %s", raw)
			}
		}
		if _, exists := seenPrefixes[raw]; exists {
			return fail(codeConfigInvalid, "duplicate prefix: %s", raw)
		}
		seenPrefixes[raw] = struct{}{}
	}

	seenSessions := make(map[string]struct{}, len(d.Sessions))
	for _, session := range d.Sessions {
		if !sessionNamePattern.MatchString(session.Name) {
			return fail(codeConfigInvalid, "invalid BGP session name: %s", session.Name)
		}
		if _, exists := seenSessions[session.Name]; exists {
			return fail(codeConfigInvalid, "duplicate BGP session name: %s", session.Name)
		}
		seenSessions[session.Name] = struct{}{}

		neighbor, err := netip.ParseAddr(session.NeighborIP)
		if err != nil || !neighbor.Is4() || neighbor.IsUnspecified() || neighbor.IsMulticast() {
			return fail(codeConfigInvalid, "BGP neighbor must be a valid unicast IPv4 address for session %s", session.Name)
		}
		if session.NeighborASN == 0 || session.Multihop < 0 || session.Multihop > 255 {
			return fail(codeConfigInvalid, "invalid ASN or multihop value for session %s", session.Name)
		}
		if session.SourceAddress != "" {
			src, err := netip.ParseAddr(session.SourceAddress)
			if err != nil || !src.Is4() || src.IsUnspecified() || src.IsMulticast() {
				return fail(codeConfigInvalid, "source address must be a valid unicast IPv4 address for session %s", session.Name)
			}
		}
		// Route Reflector client is only valid on iBGP sessions (neighbor ASN equals local ASN).
		if session.RRClient && session.NeighborASN != d.ASN {
			return fail(codeConfigInvalid, "rr_client requires an iBGP session (neighbor ASN must match local ASN) for session %s", session.Name)
		}
		if err := validateBGPPassword(session.Password); err != nil {
			return fail(codeConfigInvalid, "invalid password for session %s", session.Name)
		}
	}

	seenCommunities := make(map[string]struct{}, len(d.Communities))
	for _, community := range d.Communities {
		parts := strings.Split(community, ",")
		if len(parts) != 2 {
			return fail(codeConfigInvalid, "unsupported standard community format: %s", community)
		}
		for _, part := range parts {
			value, err := strconv.ParseUint(strings.TrimSpace(part), 10, 16)
			if err != nil || value > 65535 {
				return fail(codeConfigInvalid, "invalid standard community: %s", community)
			}
		}
		normalized := strings.TrimSpace(parts[0]) + "," + strings.TrimSpace(parts[1])
		if _, exists := seenCommunities[normalized]; exists {
			return fail(codeConfigInvalid, "duplicate community: %s", normalized)
		}
		seenCommunities[normalized] = struct{}{}
	}
	return nil
}

func validateBGPPassword(password string) error {
	if len(password) > 80 {
		return fmt.Errorf("password exceeds 80 bytes")
	}
	for _, r := range password {
		if r < 0x20 || r > 0x7e || r == '"' || r == '\\' {
			return fmt.Errorf("password contains unsupported characters")
		}
	}
	return nil
}
