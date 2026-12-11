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
