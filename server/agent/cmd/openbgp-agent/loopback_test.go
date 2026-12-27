package main

import (
	"context"
	"reflect"
	"testing"
)

func TestParseAssignedHostCIDRs(t *testing.T) {
	sample := `7: openbgp0    inet 8.8.8.1/32 scope global openbgp0\       valid_lft forever preferred_lft forever
7: openbgp0    inet 8.8.8.0/24 scope global openbgp0\       valid_lft forever preferred_lft forever
7: openbgp0    inet6 2606:4700:0000::1/128 scope global \       valid_lft forever preferred_lft forever
7: openbgp0    inet6 2606:4700::/64 scope global \       valid_lft forever preferred_lft forever
7: openbgp0    inet6 fe80::1/64 scope link \       valid_lft forever preferred_lft forever
`
	got := parseAssignedHostCIDRs(sample)
	want := []string{"2606:4700::1/128", "8.8.8.1/32"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("parseAssignedHostCIDRs() = %v, want %v", got, want)
	}
}

func TestDiffDummyIPs(t *testing.T) {
	current := []string{"8.8.8.1/32", "1.1.1.1/32", "2606:4700:0000::1/128"}
	desired := []string{"8.8.8.1/32", "8.8.8.2/32", "2606:4700::1/128"}

	toAdd, toRemove := diffDummyIPs(current, desired)
	if !reflect.DeepEqual(toAdd, []string{"8.8.8.2/32"}) {
		t.Fatalf("toAdd = %v, want [8.8.8.2/32]", toAdd)
	}
	if !reflect.DeepEqual(toRemove, []string{"1.1.1.1/32"}) {
		t.Fatalf("toRemove = %v, want [1.1.1.1/32]", toRemove)
	}
}

func TestReconcileDummyInterfaceDisabledIsNoop(t *testing.T) {
	// Even with an invalid CIDR, disabled opt-in must immediately return nil
	// without invoking any `ip` command.
	if err := reconcileDummyInterface(context.Background(), false, []string{"not-a-cidr"}); err != nil {
		t.Fatalf("expected nil when OPENBGP_MANAGE_DUMMY is disabled, got: %v", err)
	}
}

func TestValidateDesiredLoopbackIPs(t *testing.T) {
	d := validDesired()
	d.Prefixes = []string{"8.8.8.0/24", "2606:4700::/48"}
	d.LoopbackIPs = []string{"8.8.8.1/32", "2606:4700::1/128"}
	if err := validateDesired(d); err != nil {
		t.Fatalf("expected valid dual-stack loopback_ips, got: %v", err)
	}

	cases := []struct {
		name     string
		prefixes []string
		loopback []string
	}{
		{"ipv4_non_host", []string{"8.8.8.0/24"}, []string{"8.8.8.0/24"}},
		{"ipv6_non_host", []string{"2606:4700::/48"}, []string{"2606:4700::/64"}},
		{"private_v4", []string{"8.8.8.0/24"}, []string{"10.0.0.1/32"}},
		{"bogon_v6", []string{"2606:4700::/48"}, []string{"2001:db8::1/128"}},
		{"outside_authorized", []string{"8.8.8.0/24"}, []string{"1.1.1.1/32"}},
		{"outside_v6", []string{"2606:4700::/48"}, []string{"2606:4701::1/128"}},
		{"duplicate_canonical_v6", []string{"2606:4700::/48"}, []string{"2606:4700:0000::1/128", "2606:4700::1/128"}},
		{"empty_prefixes_with_loopback", nil, []string{"8.8.8.1/32"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			testState := validDesired()
			testState.Prefixes = tc.prefixes
			testState.LoopbackIPs = tc.loopback
			if err := validateDesired(testState); err == nil {
				t.Fatalf("expected %s to be rejected", tc.name)
			}
		})
	}

	tooMany := validDesired()
	tooMany.Prefixes = []string{"8.8.8.0/24"}
	tooMany.LoopbackIPs = make([]string, 65)
	for i := range tooMany.LoopbackIPs {
		tooMany.LoopbackIPs[i] = "8.8.8.1/32"
	}
	if err := validateDesired(tooMany); err == nil {
		t.Fatal("expected >64 loopback_ips entries to be rejected")
	}
}

func TestResolveDummyIfaceEnabled(t *testing.T) {
	cases := []struct {
		name          string
		envManage     string
		envDisable    string
		desiredManage bool
		want          bool
	}{
		{"all_off", "", "", false, false},
		{"panel_on", "", "", true, true},
		{"env_on", "true", "", false, true},
		{"env_one", "1", "", false, true},
		{"local_killswitch_env_false", "false", "", true, false},
		{"local_killswitch_env_zero", "0", "", true, false},
		{"local_killswitch_disable_true", "true", "true", true, false},
		{"local_killswitch_disable_one", "", "1", true, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := resolveDummyIfaceEnabled(tc.envManage, tc.envDisable, tc.desiredManage); got != tc.want {
				t.Fatalf("resolveDummyIfaceEnabled(%q, %q, %v) = %v, want %v",
					tc.envManage, tc.envDisable, tc.desiredManage, got, tc.want)
			}
		})
	}
}
