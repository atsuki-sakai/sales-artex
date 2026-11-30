package openai

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestMalformedOutputCannotSupplyVisitEvidenceToNextPart(t *testing.T) {
	const body = `{"status":"completed","output":[{"type":"message","content":[
		{"type":"output_text","text":"{\"visitQuote\":\"訪問をお願いします\",\"areaMatched\":\"invalid\"}"},
		{"type":"output_text","text":"{\"action\":\"continue\"}"}
	]}]}`
	var decision goalDecision
	ok, err := decodeResponseOutput(json.NewDecoder(strings.NewReader(body)), &decision)
	if err != nil || !ok || decision.Action != "continue" || decision.VisitQuote != "" {
		t.Fatalf("unexpected decision %+v, ok=%v, err=%v", decision, ok, err)
	}
}
