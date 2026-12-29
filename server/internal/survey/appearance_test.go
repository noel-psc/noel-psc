package survey

import (
	"encoding/json"
	"strings"
	"testing"
)

func withAppearance(raw, appearance string) string {
	return strings.TrimSuffix(raw, "}") + `,"appearance":` + appearance + `}`
}

func TestSurveyAppearanceDefinition(t *testing.T) {
	const shared = `{"palette":"cyanotype","font":"serif","progress":"bar","cover":` + photoA + `,"englishCover":` + photoA + `}`
	for _, settings := range []string{
		shared, `{"palette":"letter","progress":"hidden"}`, `{"font":"serif"}`,
		`{"design":"album","palette":"letter"}`, `{"design":"walk"}`, `{"design":"letter","layout":"focus"}`,
		`{"layout":"focus"}`, `{"progress":"bar","layout":"focus"}`,
		`{"cover":` + photoB + `}`, `{"englishCover":` + photoA + `}`,
	} {
		raw := withAppearance(studyWalk, settings)
		if err := decodeDraft(raw); err != nil {
			t.Fatalf("draft rejected %s: %v", settings, err)
		}
		d, err := readDefinition(raw)
		if err != nil {
			t.Fatal(err)
		}
		saved, err := json.Marshal(d)
		if err != nil || !strings.Contains(string(saved), `"appearance":`+settings) {
			t.Fatalf("changed settings on save: %s, %v", saved, err)
		}
		if _, err := readDefinition(string(saved)); err != nil {
			t.Fatalf("saved draft cannot be published: %v", err)
		}
	}
	for _, bad := range []string{
		`null`, `{}`, `[]`, `{"palette":null}`, `{"font":null}`, `{"progress":null}`,
		`{"layout":null}`, `{"layout":""}`, `{"layout":"flow"}`,
		`{"design":null}`, `{"design":""}`, `{"design":"standard"}`, `{"design":"album","design":"walk"}`,
		`{"palette":"plain"}`, `{"font":""}`, `{"progress":"number"}`, `{"palette":"letter","font":"sans"}`,
		`{"palette":"letter","palette":"cyanotype"}`, `{"css":"red"}`, `{"font":"serif","extra":false}`,
		`{"cover":null}`, `{"englishCover":null}`, `{"cover":{}}`, `{"englishCover":{"id":"` + photoID + `","alt":" x"}}`,
		`{"cover":{"id":"` + photoID + `","alt":"x","url":"x"}}`, `{"cover":` + photoA + `,"cover":` + photoB + `}`,
	} {
		if err := decodeDraft(withAppearance(studyWalk, bad)); err == nil {
			t.Errorf("accepted invalid appearance %s", bad)
		}
	}
	const mono = `{"format":"noel-survey/3","title":"走访","pages":[{"title":"路线","questions":[{"id":"q","title":"印象","type":"rating","required":false}]}]}`
	for _, raw := range []string{
		withAppearance(strings.Replace(mono, "survey/3", "survey/1", 1), `{"font":"serif"}`),
		withAppearance(strings.Replace(mono, "survey/3", "survey/2", 1), `{"cover":`+photoA+`}`),
		withAppearance(mono, `{"englishCover":`+photoA+`}`),
		strings.Replace(studyWalk, `"english":{`, `"english":{"appearance":{"font":"serif"},`, 1),
	} {
		if err := decodeDraft(raw); err == nil {
			t.Errorf("accepted appearance outside the v3 root or without an edition: %s", raw)
		}
	}
}

func TestSurveyAppearanceCoverIsolation(t *testing.T) {
	for _, field := range []string{"cover", "englishCover"} {
		for _, raw := range []string{
			strings.Replace(studyWalk, `"alternative":`, `"alternativeImage":`+photoA+`,"alternative":`, 1),
			strings.Replace(studyWalk, `"title":"How bright`, `"image":`+photoA+`,"title":"How bright`, 1),
		} {
			bad := withAppearance(raw, `{"`+field+`":{"id":"`+photoID+`","alt":"不同的说明"}}`)
			if err := decodeDraft(bad); err == nil {
				t.Errorf("accepted a body image as %s: %s", field, raw)
			}
			if _, err := readDefinition(bad); err == nil {
				t.Errorf("published a body image as %s: %s", field, raw)
			}
			if _, err := readDefinition(withAppearance(raw, `{"`+field+`":`+photoB+`}`)); err != nil {
				t.Fatal(err)
			}
		}
	}
}
