package main

import "testing"

func validDesired() *Desired {
	return &Desired{
		Revision: 1,
		ASN:      64512,
		RouterID: "198.51.100.10",
		Prefixes: []string{"8.8.8.0/24"},
		Communities: []string{"64512,100"},
		Sessions: []Session{{
			Name: "upstream1", NeighborIP: "192.0.2.1",
			NeighborASN: 64513, Multihop: 2, Password: "safe-secret",
		}},
	}
}

func TestValidateDesiredAcceptsWellFormedState(t *testing.T) {
	d := validDesired()
	// Router IDs and neighbor addresses may be documentation/test addresses;
	// announced prefixes are subject to the stricter public-prefix policy.
	if err := validateDesired(d); err != nil {
		t.Fatalf("expected valid desired state, got: %v", err)
	}
}

func TestValidateDesiredRejectsUnsafePrefixes(t *testing.T) {
	cases := []string{
		"10.0.0.0/8",
		"192.0.2.0/24",
		"0.0.0.0/7", // overlaps the denied 0/8 range
		"224.0.0.0/4",
		"2001:db8::/32",
		"8.8.8.1/24", // non-canonical network address
		"not-a-prefix",
	}
	for _, prefix := range cases {
		t.Run(prefix, func(t *testing.T) {
			d := validDesired()
			d.Prefixes = []string{prefix}
			if err := validateDesired(d); err == nil {
				t.Fatalf("expected %q to be rejected", prefix)
			}
		})
	}
}

func TestValidateDesiredRejectsTemplateInjection(t *testing.T) {
	cases := []struct {
		name string
		edit func(*Desired)
	}{
		{"session name", func(d *Desired) { d.Sessions[0].Name = "peer }; # injected" }},
		{"password quote", func(d *Desired) { d.Sessions[0].Password = "x\"; configure" }},
		{"community", func(d *Desired) { d.Communities = []string{"64512,100); accept"} }},
		{"neighbor", func(d *Desired) { d.Sessions[0].NeighborIP = "1.2.3.4; accept" }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			d := validDesired()
			tc.edit(d)
			if err := validateDesired(d); err == nil {
				t.Fatal("expected malicious input to be rejected")
			}
		})
	}
}

func TestValidateDesiredRejectsDuplicateSessionsAndPrefixes(t *testing.T) {
	d := validDesired()
	d.Sessions = append(d.Sessions, d.Sessions[0])
	if err := validateDesired(d); err == nil {
		t.Fatal("expected duplicate session to be rejected")
	}

	d = validDesired()
	d.Prefixes = append(d.Prefixes, d.Prefixes[0])
	if err := validateDesired(d); err == nil {
		t.Fatal("expected duplicate prefix to be rejected")
	}
}

func TestValidateBGPPassword(t *testing.T) {
	for _, password := range []string{"quote\"", "backslash\\", "line\nbreak"} {
		if err := validateBGPPassword(password); err == nil {
			t.Fatalf("expected password %q to be rejected", password)
		}
	}
	if err := validateBGPPassword("normal password 123"); err != nil {
		t.Fatalf("expected safe password to pass: %v", err)
	}
}

func TestValidateDesiredRejects6to4AndBroadcast(t *testing.T) {
	d := validDesired()
	d.Prefixes = []string{"192.88.99.0/24"}
	if err := validateDesired(d); err == nil {
		t.Fatal("expected deprecated 6to4 prefix 192.88.99.0/24 to be rejected")
	}

	d = validDesired()
	d.Sessions[0].NeighborIP = "255.255.255.255"
	if err := validateDesired(d); err == nil {
		t.Fatal("expected broadcast neighbor IP to be rejected")
	}

	d = validDesired()
	d.Sessions[0].SourceAddress = "255.255.255.255"
	if err := validateDesired(d); err == nil {
		t.Fatal("expected broadcast source address to be rejected")
	}
}

func TestValidateDesiredRRClientRequiresIBGP(t *testing.T) {
	d := validDesired()
	d.Sessions[0].RRClient = true
	if err := validateDesired(d); err == nil {
		t.Fatal("expected rr_client on eBGP session to be rejected")
	}

	d.Sessions[0].NeighborASN = d.ASN
	if err := validateDesired(d); err != nil {
		t.Fatalf("expected rr_client on iBGP session to pass, got: %v", err)
	}
}

func TestSanitizeHostname(t *testing.T) {
	cases := map[string]string{
		"vps-gru-01.example.com": "vps-gru-01.example.com",
		"my_vps_node":            "my-vps-node",
		"  ---bad_host.  ":       "bad-host",
		"":                       "openbgp-node",
		"...":                    "openbgp-node",
	}
	for in, want := range cases {
		if got := sanitizeHostname(in); got != want {
			t.Errorf("sanitizeHostname(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestIsValidNodeID(t *testing.T) {
	for _, bad := range []string{"", ".", "..", "a/b", `a\b`} {
		if isValidNodeID(bad) {
			t.Errorf("expected isValidNodeID(%q) to be false", bad)
		}
	}
	if !isValidNodeID("550e8400-e29b-41d4-a716-446655440000") {
		t.Error("expected valid UUID node ID to be accepted")
	}
}

func TestValidateDesiredCommunitiesColonAndWellKnown(t *testing.T) {
	d := validDesired()
	d.Communities = []string{"65535:65281", "65535:65282", "65535:666", "64512:100"}
	if err := validateDesired(d); err != nil {
		t.Fatalf("expected well-known and colon communities to pass, got: %v", err)
	}

	// Duplicate detection must normalize colon and comma forms to the same key.
	d = validDesired()
	d.Communities = []string{"65535:666", "65535,666"}
	if err := validateDesired(d); err == nil {
		t.Fatal("expected duplicate community across colon and comma forms to be rejected")
	}

	for _, bad := range []string{"65536:1", "64512:1:2", "64512,100:200", "abc:123", "64512"} {
		t.Run(bad, func(t *testing.T) {
			d := validDesired()
			d.Communities = []string{bad}
			if err := validateDesired(d); err == nil {
				t.Fatalf("expected invalid community %q to be rejected", bad)
			}
		})
	}
}

func TestValidateDesiredDualStackIPv6(t *testing.T) {
	d := &Desired{
		Revision:    2,
		ASN:         64512,
		RouterID:    "198.51.100.10",
		Prefixes:    []string{"8.8.8.0/24", "2606:4700::/48"},
		Communities: []string{"65535:65281"},
		Sessions: []Session{
			{
				Name:          "upstream_v4",
				NeighborIP:    "192.0.2.1",
				NeighborASN:   64513,
				SourceAddress: "198.51.100.10",
			},
			{
				Name:          "upstream_v6",
				NeighborIP:    "2001:db8::1",
				NeighborASN:   64513,
				SourceAddress: "2001:db8::10",
			},
		},
	}
	if err := validateDesired(d); err != nil {
		t.Fatalf("expected dual-stack desired state to pass, got: %v", err)
	}

	// Reject IPv6 bogons and non-canonical host bits.
	for _, bad := range []string{"::/128", "::1/128", "fc00::/7", "fe80::/10", "ff00::/8", "2001:db8::/32", "2606:4700::1/48"} {
		t.Run("prefix_"+bad, func(t *testing.T) {
			badState := validDesired()
			badState.Prefixes = []string{bad}
			if err := validateDesired(badState); err == nil {
				t.Fatalf("expected IPv6 prefix %q to be rejected", bad)
			}
		})
	}

	// Reject duplicate canonical IPv6 prefixes.
	dup := validDesired()
	dup.Prefixes = []string{"2606:4700:0000::/48", "2606:4700::/48"}
	if err := validateDesired(dup); err == nil {
		t.Fatal("expected duplicate canonical IPv6 prefix to be rejected")
	}

	// Reject invalid IPv6 peers.
	for _, badIP := range []string{"::", "::1", "ff02::1"} {
		t.Run("peer_"+badIP, func(t *testing.T) {
			badState := validDesired()
			badState.Sessions[0].NeighborIP = badIP
			if err := validateDesired(badState); err == nil {
				t.Fatalf("expected IPv6 neighbor %q to be rejected", badIP)
			}
		})
	}

	// Reject source_address / neighbor_ip family mismatch.
	mismatch := validDesired()
	mismatch.Sessions[0].NeighborIP = "192.0.2.1"
	mismatch.Sessions[0].SourceAddress = "2001:db8::10"
	if err := validateDesired(mismatch); err == nil {
		t.Fatal("expected v4 neighbor with v6 source_address to be rejected")
	}
	mismatch.Sessions[0].NeighborIP = "2001:db8::1"
	mismatch.Sessions[0].SourceAddress = "198.51.100.10"
	if err := validateDesired(mismatch); err == nil {
		t.Fatal("expected v6 neighbor with v4 source_address to be rejected")
	}

	// Router ID must remain strict IPv4.
	rid := validDesired()
	rid.RouterID = "2001:db8::10"
	if err := validateDesired(rid); err == nil {
		t.Fatal("expected IPv6 router_id to be rejected")
	}
}
