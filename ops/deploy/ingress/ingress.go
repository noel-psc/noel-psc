package main

import (
	"errors"
	"regexp"
	"strconv"
	"strings"
)

type describe func(action string, query map[string]any, dst any) error

type permission struct {
	Direction, IpProtocol, Policy, PortRange string
}

type coverage struct {
	http, https bool
}

var groupID = regexp.MustCompile(`^sg-[a-zA-Z0-9]+$`)

func checkIngress(id, region string, call describe) error {
	var instance struct {
		SecurityGroupIds struct{ SecurityGroupId []string }
	}
	if err := call("DescribeInstanceAttribute", map[string]any{"InstanceId": id}, &instance); err != nil {
		return errors.New("ECS instance lookup failed")
	}
	groups := instance.SecurityGroupIds.SecurityGroupId
	if len(groups) == 0 {
		return errors.New("ECS returned no security groups")
	}
	var web coverage
	seen := make(map[string]bool)
	for _, group := range groups {
		if !groupID.MatchString(group) || seen[group] {
			return errors.New("invalid ECS security group list")
		}
		seen[group] = true
		if err := web.checkGroup(region, group, call); err != nil {
			return err
		}
	}
	if !web.http || !web.https {
		return errors.New("security groups must allow inbound TCP on both 80 and 443")
	}
	return nil
}

func (web *coverage) checkGroup(region, group string, call describe) error {
	query := map[string]any{"RegionId": region, "SecurityGroupId": group, "Direction": "ingress", "MaxResults": 100}
	seen := make(map[string]bool)
	for {
		var page struct {
			NextToken   string
			Permissions struct{ Permission []permission }
		}
		if err := call("DescribeSecurityGroupAttribute", query, &page); err != nil {
			return errors.New("ECS security group lookup failed")
		}
		if page.Permissions.Permission == nil {
			return errors.New("missing ECS security group rules")
		}
		for _, p := range page.Permissions.Permission {
			if err := web.checkRule(p); err != nil {
				return err
			}
		}
		if page.NextToken == "" {
			return nil
		}
		if seen[page.NextToken] || strings.TrimSpace(page.NextToken) == "" || len(page.Permissions.Permission) == 0 {
			return errors.New("invalid ECS security group pagination")
		}
		seen[page.NextToken] = true
		query["NextToken"] = page.NextToken
	}
}

func (web *coverage) checkRule(p permission) error {
	direction, policy, protocol := strings.ToLower(p.Direction), strings.ToLower(p.Policy), strings.ToLower(p.IpProtocol)
	if direction != "ingress" && direction != "egress" || policy != "accept" && policy != "drop" {
		return errors.New("unknown ECS security group direction or policy")
	}
	switch protocol {
	case "tcp", "all", "udp", "icmp", "icmpv6", "gre":
	default:
		return errors.New("unknown ECS security group protocol")
	}
	lo, hi := uint64(1), uint64(65535)
	if p.PortRange != "-1/-1" {
		left, right, _ := strings.Cut(p.PortRange, "/")
		var errLo, errHi error
		lo, errLo = strconv.ParseUint(left, 10, 16)
		hi, errHi = strconv.ParseUint(right, 10, 16)
		if errLo != nil || errHi != nil || lo == 0 || lo > hi {
			return errors.New("invalid ECS security group port range")
		}
	}
	if direction != "ingress" || policy != "accept" || protocol != "tcp" && protocol != "all" {
		return nil
	}
	if lo <= 18082 && 18082 <= hi {
		return errors.New("security group allows inbound TCP on application port 18082")
	}
	web.http = web.http || lo <= 80 && 80 <= hi
	web.https = web.https || lo <= 443 && 443 <= hi
	return nil
}
