package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func TestTarget(t *testing.T) {
	for _, input := range []string{"", "i-test", "i-test cn-test extra", "i-test cn-test\nthird", "i-test cn-test.evil", "i-test cn--test", "cn-test i-test", "i-bad/id cn-test"} {
		if _, _, err := readTarget(strings.NewReader(input)); err == nil {
			t.Errorf("accepted invalid target %q", input)
		}
	}
	id, region, err := readTarget(strings.NewReader("i-abc12 cn-test-1\n"))
	if err != nil || id != "i-abc12" || region != "cn-test-1" {
		t.Fatal("valid target rejected or changed")
	}
}

func TestIngressRules(t *testing.T) {
	const web = `{"Direction":"ingress","IpProtocol":"tcp","Policy":"Accept","PortRange":"80/443"},`
	for _, tc := range []struct {
		name, existing, direction, protocol, policy, ports string
		allow                                              bool
	}{
		{"inclusive range", "", "ingress", "tcp", "Accept", "80/443", true},
		{"missing http", "", "ingress", "tcp", "Accept", "81/443", false},
		{"missing https", "", "ingress", "tcp", "Accept", "80/442", false},
		{"dropped web", "", "ingress", "tcp", "Drop", "80/443", false},
		{"outbound web", "", "egress", "tcp", "Accept", "80/443", false},
		{"udp web", "", "ingress", "udp", "Accept", "80/443", false},
		{"unrelated udp", web, "ingress", "UDP", "Accept", "18082/18082", true},
		{"icmp", web, "ingress", "ICMP", "Accept", "-1/-1", true},
		{"outbound all", web, "egress", "ALL", "Accept", "-1/-1", true},
		{"blocked application", web, "ingress", "TCP", "Drop", "18082/18082", true},
		{"allowed application", web, "ingress", "TCP", "Accept", "18082/18082", false},
		{"upper bound", web, "ingress", "TCP", "Accept", "1024/18082", false},
		{"lower bound", web, "ingress", "TCP", "Accept", "18082/65535", false},
		{"all ports", web, "ingress", "TCP", "Accept", "-1/-1", false},
		{"all protocols", web, "ingress", "ALL", "Accept", "-1/-1", false},
		{"all explicit", web, "ingress", "ALL", "Accept", "1/65535", false},
		{"unknown direction", web, "", "TCP", "Accept", "18082/18082", false},
		{"unknown policy", web, "ingress", "TCP", "Allow", "18082/18082", false},
		{"unknown protocol", web, "ingress", "other", "Accept", "18082/18082", false},
		{"malformed", web, "ingress", "TCP", "Accept", "22/22extra", false},
		{"partial wildcard", web, "ingress", "TCP", "Accept", "-1/80", false},
		{"oversized", web, "ingress", "TCP", "Accept", "60000/65536", false},
		{"zero", web, "ingress", "TCP", "Accept", "0/80", false},
		{"reversed", web, "ingress", "TCP", "Accept", "443/80", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			page := fmt.Sprintf(`{"Permissions":{"Permission":[%s{"Direction":%q,"IpProtocol":%q,"Policy":%q,"PortRange":%q}]}}`, tc.existing, tc.direction, tc.protocol, tc.policy, tc.ports)
			if err := checkResponses(`["sg-test"]`, page); (err == nil) != tc.allow {
				t.Fatalf("allow = %v, error = %v", tc.allow, err)
			}
		})
	}
}

func checkResponses(groups, page string) error {
	calls := 0
	return checkIngress("i-test", "cn-test", func(action string, query map[string]any, dst any) error {
		calls++
		if action == "DescribeInstanceAttribute" {
			return json.Unmarshal([]byte(`{"SecurityGroupIds":{"SecurityGroupId":`+groups+`}}`), dst)
		}
		if calls > 3 {
			return json.Unmarshal([]byte(`{"Permissions":{"Permission":[]}}`), dst)
		}
		if page == "" {
			return errors.New("private data")
		}
		return json.Unmarshal([]byte(page), dst)
	})
}

func TestIncompleteResponsesFailClosed(t *testing.T) {
	const rules = `"Permissions":{"Permission":[{"Direction":"ingress","IpProtocol":"tcp","Policy":"Accept","PortRange":"80/443"}]}`
	for _, groups := range []string{`[]`, `[""]`, `["sg-test", "bad"]`, `["sg-test", "sg-test"]`} {
		if err := checkResponses(groups, `{`+rules+`}`); err == nil {
			t.Errorf("accepted incomplete group list %s", groups)
		}
	}
	for _, page := range []string{"", `{}`, `{"Permissions":{"Permission":null}}`, `{"NextToken":"repeat",` + rules + `}`} {
		if err := checkResponses(`["sg-test"]`, page); err == nil || strings.Contains(err.Error(), "private data") {
			t.Errorf("unsafe result for incomplete lookup: %v", err)
		}
	}
}

func TestIngressAcrossGroupsAndPages(t *testing.T) {
	for _, tc := range []struct {
		name, last string
		allow      bool
	}{
		{"web ports split across groups", `[]`, true},
		{"later page exposes application", `[{"Direction":"ingress","IpProtocol":"TCP","Policy":"Accept","PortRange":"18080/18090"}]`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			call := func(action string, query map[string]any, dst any) error {
				var body string
				switch action {
				case "DescribeInstanceAttribute":
					body = `{"SecurityGroupIds":{"SecurityGroupId":["sg-a","sg-b"]}}`
				case "DescribeSecurityGroupAttribute":
					switch {
					case query["SecurityGroupId"] == "sg-a":
						body = `{"Permissions":{"Permission":[{"Direction":"ingress","IpProtocol":"tcp","Policy":"Accept","PortRange":"80/80"}]}}`
					case query["SecurityGroupId"] == "sg-b" && query["NextToken"] == nil:
						body = `{"NextToken":"next","Permissions":{"Permission":[{"Direction":"Ingress","IpProtocol":"TCP","Policy":"accept","PortRange":"443/443"}]}}`
					case query["SecurityGroupId"] == "sg-b" && query["NextToken"] == "next":
						body = `{"Permissions":{"Permission":` + tc.last + `}}`
					default:
						return errors.New("unexpected page")
					}
				default:
					return errors.New("unexpected action")
				}
				return json.Unmarshal([]byte(body), dst)
			}
			if err := checkIngress("i-test", "cn-test", call); (err == nil) != tc.allow {
				t.Fatalf("allow = %v, error = %v", tc.allow, err)
			}
		})
	}
}
