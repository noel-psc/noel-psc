package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	openapi "github.com/alibabacloud-go/darabonba-openapi/v2/client"
	openapiutil "github.com/alibabacloud-go/darabonba-openapi/v2/utils"
	"github.com/alibabacloud-go/tea/dara"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

var (
	instanceID = regexp.MustCompile(`^i-[a-zA-Z0-9]+$`)
	regionID   = regexp.MustCompile(`^[a-z]+(-[a-z0-9]+)+$`)
)

func readTarget(in io.Reader) (string, string, error) {
	data, err := io.ReadAll(io.LimitReader(in, 513))
	fields := strings.Fields(string(data))
	if err != nil || len(data) > 512 || len(fields) != 2 || !instanceID.MatchString(fields[0]) || len(fields[1]) > 63 || !regionID.MatchString(fields[1]) {
		return "", "", errors.New("invalid ECS target")
	}
	return fields[0], fields[1], nil
}

func run() error {
	id, region, err := readTarget(os.Stdin)
	if err != nil {
		return err
	}
	// The SDK enables request tracing during package initialization.
	if strings.Contains(","+os.Getenv("DEBUG")+",", ",dara,") || strings.Contains(os.Getenv("GODEBUG"), "http2debug=") {
		return errors.New("disable HTTP and SDK tracing before checking ingress")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return errors.New("Workbench home unavailable")
	}
	var settings struct {
		Current  string `json:"current"`
		Profiles map[string]struct {
			ID     string `json:"access_key_id"`
			Secret string `json:"access_key_secret"`
		} `json:"profiles"`
	}
	data, err := os.ReadFile(filepath.Join(home, ".workbench", "config.json"))
	if err != nil || json.Unmarshal(data, &settings) != nil {
		return errors.New("Workbench configuration unavailable")
	}
	auth := settings.Profiles[settings.Current]
	if settings.Current == "" || strings.TrimSpace(auth.ID) == "" || strings.TrimSpace(auth.Secret) == "" {
		return errors.New("unsupported current Workbench profile")
	}
	host := "ecs." + region + ".aliyuncs.com"
	client, err := openapi.NewClient(&openapi.Config{AccessKeyId: &auth.ID, AccessKeySecret: &auth.Secret, RegionId: &region, Endpoint: &host})
	if err != nil {
		return errors.New("cannot initialize ECS client")
	}
	return checkIngress(id, region, func(action string, query map[string]any, dst any) error {
		params := &openapiutil.Params{
			Action: &action, Version: dara.String("2014-05-26"), Protocol: dara.String("HTTPS"),
			Pathname: dara.String("/"), Method: dara.String("POST"), AuthType: dara.String("AK"),
			Style: dara.String("RPC"), ReqBodyType: dara.String("formData"), BodyType: dara.String("json"),
		}
		result, err := client.CallApi(params, &openapiutil.OpenApiRequest{Query: openapiutil.Query(query)}, &dara.RuntimeOptions{})
		if err != nil {
			return err
		}
		payload, err := json.Marshal(result["body"])
		if err != nil {
			return err
		}
		return json.Unmarshal(payload, dst)
	})
}
