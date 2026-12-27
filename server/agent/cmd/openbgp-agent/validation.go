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
	"192.88.99.0/24",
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

var limitedBroadcastV4 = netip.AddrFrom4([4]byte{255, 255, 255, 255})

func isValidNodeID(id string) bool {
	return id != "" && id != "." && id != ".." && !strings.ContainsAny(id, "/\\")
}

func isValidPeerIP(addr netip.Addr) bool {
	if addr.Is4() {
		return !addr.IsUnspecified() && !addr.IsMulticast() && addr != limitedBroadcastV4
	}
	if addr.Is6() {
		return !addr.IsUnspecified() && !addr.IsMulticast() && !addr.IsLoopback()
	}
	return false
}

// sanitizeHostname normalizes os.Hostname() to match the control plane's
// enroll contract: ^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$ (max 253 chars).
func sanitizeHostname(raw string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(raw) {
		if (r >= 'A' && r <= 'Z') || (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '.' || r == '-' {
			b.WriteRune(r)
		} else {
			b.WriteByte('-')
		}
	}
	s := strings.Trim(b.String(), ".-")
	if len(s) > 253 {
		s = strings.TrimRight(s[:253], ".-")
	}
	if s == "" {
		return "openbgp-node"
	}
	return s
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
		if !prefix.Addr().IsGlobalUnicast() {
			return fail(codeConfigInvalid, "non-global prefix rejected: %s", raw)
		}
		for _, denied := range deniedPrefixRanges {
			if prefix.Addr().Is4() == denied.Addr().Is4() && prefixesOverlap(prefix, denied) {
				return fail(codeConfigInvalid, "reserved prefix range rejected: %s", raw)
			}
		}
		canonical := prefix.String()
		if _, exists := seenPrefixes[canonical]; exists {
			return fail(codeConfigInvalid, "duplicate prefix: %s", raw)
		}
		seenPrefixes[canonical] = struct{}{}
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
		if err != nil || !isValidPeerIP(neighbor) {
			return fail(codeConfigInvalid, "BGP neighbor must be a valid unicast IPv4 or IPv6 address for session %s", session.Name)
		}
		if session.NeighborASN == 0 || session.Multihop < 0 || session.Multihop > 255 {
			return fail(codeConfigInvalid, "invalid ASN or multihop value for session %s", session.Name)
		}
		if session.SourceAddress != "" {
			src, err := netip.ParseAddr(session.SourceAddress)
			if err != nil || !isValidPeerIP(src) {
				return fail(codeConfigInvalid, "source address must be a valid unicast IPv4 or IPv6 address for session %s", session.Name)
			}
			if src.Is4() != neighbor.Is4() {
				return fail(codeConfigInvalid, "source address family must match neighbor address family for session %s", session.Name)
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
		normalized, err := normalizeCommunity(community)
		if err != nil {
			return fail(codeConfigInvalid, "invalid standard community: %s", community)
		}
		if _, exists := seenCommunities[normalized]; exists {
			return fail(codeConfigInvalid, "duplicate community: %s", normalized)
		}
		seenCommunities[normalized] = struct{}{}
	}

	if len(d.LoopbackIPs) > 64 {
		return fail(codeConfigInvalid, "too many loopback IPs (max 64)")
	}
	if len(d.LoopbackIPs) > 0 {
		allowedPrefixes := make([]netip.Prefix, 0, len(d.Prefixes))
		for _, raw := range d.Prefixes {
			if p, err := netip.ParsePrefix(raw); err == nil {
				allowedPrefixes = append(allowedPrefixes, p)
			}
		}
		seenLoopbacks := make(map[string]struct{}, len(d.LoopbackIPs))
		for _, raw := range d.LoopbackIPs {
			prefix, err := isSingleHostCIDR(raw)
			if err != nil {
				return err
			}
			canonical := prefix.String()
			if _, exists := seenLoopbacks[canonical]; exists {
				return fail(codeConfigInvalid, "duplicate loopback IP: %s", raw)
			}
			contained := false
			for _, allowed := range allowedPrefixes {
				if prefix.Addr().Is4() == allowed.Addr().Is4() &&
					allowed.Contains(prefix.Addr()) &&
					prefix.Bits() >= allowed.Bits() {
					contained = true
					break
				}
			}
			if !contained {
				return fail(codeConfigInvalid, "loopback IP is not contained in any announced prefix: %s", raw)
			}
			seenLoopbacks[canonical] = struct{}{}
		}
	}
	return nil
}

// normalizeCommunity accepts standard BGP communities in either "ASN,VALUE" or
// "ASN:VALUE" form (including well-known values like 65535:65281, 65535:65282,
// and 65535:666) and returns the canonical BIRD 2 tuple form "ASN,VALUE".
func normalizeCommunity(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	hasComma := strings.Contains(trimmed, ",")
	hasColon := strings.Contains(trimmed, ":")
	if hasComma == hasColon {
		return "", fmt.Errorf("unsupported community separator")
	}
	sep := ","
	if hasColon {
		sep = ":"
	}
	parts := strings.Split(trimmed, sep)
	if len(parts) != 2 {
		return "", fmt.Errorf("invalid community format")
	}
	leftText := strings.TrimSpace(parts[0])
	rightText := strings.TrimSpace(parts[1])
	left, err := strconv.ParseUint(leftText, 10, 16)
	if err != nil || left > 65535 {
		return "", fmt.Errorf("invalid community ASN")
	}
	right, err := strconv.ParseUint(rightText, 10, 16)
	if err != nil || right > 65535 {
		return "", fmt.Errorf("invalid community value")
	}
	return strconv.FormatUint(left, 10) + "," + strconv.FormatUint(right, 10), nil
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
