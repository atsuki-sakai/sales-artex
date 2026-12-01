package desk

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sales-artex/internal/openai"
)

const referencePath = "/api/reference-answer"

func queryReference(t *testing.T, app http.Handler, request referenceRequest, status int) referenceResponse {
	t.Helper()
	out := requestApp(app, http.MethodPost, localHost, referencePath, localOrigin, jsonFixture(t, request))
	if out.Code != status {
		t.Fatalf("status = %d, wanted %d: %s", out.Code, status, out.Body)
	}
	var result referenceResponse
	if status == http.StatusOK {
		if err := json.Unmarshal(out.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if result.Sources == nil {
			t.Fatal("sources must be a JSON array")
		}
	}
	return result
}

func TestReferencePreviewNeverCallsProvider(t *testing.T) {
	for _, tc := range []struct {
		name, key string
		allowAI   bool
	}{
		{"no key", "", true},
		{"configured but not requested", mockKey, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := testAPI(t, func(w http.ResponseWriter, r *http.Request) {
				t.Error("preview sent a request to the provider")
			}, tc.key, "")
			result := queryReference(t, app, referenceRequest{
				Question: "交換フィルターはいくら？", ReferenceText: "保証期間は1年。\n交換フィルターは税込13,200円。\n配送は土曜。",
				VisitSource: "none", AllowAI: tc.allowAI,
			}, 200)
			if result.Mode != "preview" || result.Status != "preview" || result.Answer != "" ||
				len(result.Sources) != 1 || !strings.Contains(result.Sources[0].Text, "13,200円") {
				t.Fatalf("unexpected preview: %+v", result)
			}
		})
	}
}

func TestReferenceRejectsInvalidInputAndOrigins(t *testing.T) {
	app := testAPI(t, func(w http.ResponseWriter, r *http.Request) {
		t.Error("invalid request reached the provider")
	}, mockKey, "")
	input := referenceRequest{Question: "料金はいくら？", VisitSource: "none", AllowAI: true}
	body := jsonFixture(t, input)
	for _, tc := range []struct {
		name, host, origin string
		body               []byte
		want               int
	}{
		{"foreign origin", localHost, "http://example.test", body, 403},
		{"missing origin", localHost, "", body, 403},
		{"nonlocal host", "example.test", "http://example.test", body, 403},
		{"malformed timestamp", localHost, localOrigin, []byte(`{"question":"予約","visitSource":"sample","sampleVisits":[{"start":"2026-12-03","status":"available"}]}`), 400},
		{"trailing value", localHost, localOrigin, append(bytes.Clone(body), []byte("{}")...), 400},
		{"body limit", localHost, localOrigin, append(bytes.Repeat([]byte(" "), 160<<10), body...), 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			out := requestApp(app, http.MethodPost, tc.host, referencePath, tc.origin, tc.body)
			if out.Code != tc.want {
				t.Fatalf("status = %d, wanted %d", out.Code, tc.want)
			}
		})
	}
	for _, tc := range []referenceRequest{
		{Question: "    ", VisitSource: "none"},
		{Question: strings.Repeat("料", 501), VisitSource: "none"},
		{Question: "料金", ReferenceText: strings.Repeat("料", 12001), VisitSource: "none"},
		{Question: "料金", VisitSource: "other"},
		{Question: "予約", VisitSource: "sample", SampleVisits: make([]referenceVisit, 21)},
		{Question: "予約", VisitSource: "sample", SampleVisits: []referenceVisit{{time.Now(), "pending"}}},
		{Question: "予約", VisitSource: "ledger", SampleVisits: []referenceVisit{{time.Now(), "available"}}},
	} {
		queryReference(t, app, tc, 400)
	}
}

func TestReferenceAIUsesOnlyEvidenceAndValidatesCitations(t *testing.T) {
	const input = "交換フィルターは税込13,200円。\n本体価格は税込198,000円。\n発送には2日かかります。"
	for _, tc := range []struct {
		name, output string
		status       int
		insufficient bool
	}{
		{"cites one", `{"status":"answered","answer":"税込13,200円です。","sourceIds":["document-1"]}`, 200, false},
		{"insufficient", `{"status":"insufficient","answer":"","sourceIds":[]}`, 200, true},
		{"unknown", `{"status":"answered","answer":"違う回答","sourceIds":["missing"]}`, 502, false},
		{"not retrieved", `{"status":"answered","answer":"違う回答","sourceIds":["document-3"]}`, 502, false},
		{"duplicate", `{"status":"answered","answer":"税込13,200円です。","sourceIds":["document-1","document-1"]}`, 502, false},
		{"no citation", `{"status":"answered","answer":"税込13,200円です。","sourceIds":[]}`, 502, false},
		{"invalid shape", `{"status":"answered","sourceIds":["document-1"]}`, 502, false},
		{"unknown field", `{"status":"answered","answer":"税込13,200円です。","sourceIds":["document-1"],"other":1}`, 502, false},
		{"contradictory", `{"status":"insufficient","answer":"税込13,200円です。","sourceIds":["document-1"]}`, 502, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := testAPI(t, func(w http.ResponseWriter, r *http.Request) {
				var req struct {
					Model, Input, Instructions string
					Store                      *bool
					Tools                      []any
					Text                       struct {
						Format struct {
							Name   string
							Strict bool
						}
					}
				}
				if json.NewDecoder(r.Body).Decode(&req) != nil || r.URL.Path != "/v1/responses" ||
					req.Model != openai.LunaModel || req.Store == nil || *req.Store || len(req.Tools) != 0 ||
					!req.Text.Format.Strict || req.Text.Format.Name != "sales_reference_answer" ||
					!strings.Contains(req.Instructions, "推測せず") || !strings.Contains(req.Input, "13,200円") ||
					strings.Contains(req.Input, "発送には2日") {
					t.Errorf("unexpected provider request: %+v", req)
				}
				goalReply(w, json.RawMessage(tc.output))
			}, mockKey, "")
			result := queryReference(t, app, referenceRequest{
				Question: "交換フィルターはいくら？", ReferenceText: input, VisitSource: "none", AllowAI: true,
			}, tc.status)
			if tc.status != 200 {
				return
			}
			if result.Mode != "ai" {
				t.Fatalf("expected AI mode, got %+v", result)
			}
			if tc.insufficient {
				if result.Status != "insufficient" || result.Answer != insufficientReferenceAnswer || len(result.Sources) != 0 {
					t.Fatalf("unexpected insufficient result: %+v", result)
				}
			} else if result.Status != "answered" || len(result.Sources) != 1 || result.Sources[0].ID != "document-1" {
				t.Fatalf("returned noncited or missing evidence: %+v", result)
			}
		})
	}
}

func TestReferenceSkipsProviderWithoutMatchingEvidence(t *testing.T) {
	app := testAPI(t, func(w http.ResponseWriter, r *http.Request) {
		t.Error("question without evidence reached the provider")
	}, mockKey, openai.LunaModel)
	result := queryReference(t, app, referenceRequest{
		Question: "無償修理は？", ReferenceText: "発送は日曜。", VisitSource: "none", AllowAI: true,
	}, 200)
	if result.Mode != "ai" || result.Status != "insufficient" || len(result.Sources) != 0 {
		t.Fatalf("unexpected result: %+v", result)
	}
}

func TestReferenceReadsRealLedgerWithoutPersonalDataOrMutation(t *testing.T) {
	env := filepath.Join(t.TempDir(), ".env")
	ledger := newVisitLedger(env)
	if err := os.MkdirAll(ledger.dir, 0700); err != nil {
		t.Fatal(err)
	}
	start := time.Now().UTC().Truncate(time.Hour).Add(48 * time.Hour)
	data := visitData{
		Slots: []visitSlot{{ID: "personal-slot-booked", Start: start, Staff: "担当者・秘匿情報甲"},
			{ID: "personal-slot-available", Start: start, Staff: "担当者・秘匿情報乙"}},
		Bookings: []visitRecord{{Token: "private-receipt", CallID: "private-call", Revision: 12345,
			Booking: visitBooking{visitDetails: visitDetails{SlotID: "personal-slot-booked", Name: "顧客・秘匿情報丙",
				Address: "住所・秘匿情報丁", Purpose: "目的・秘匿情報戊", Fee: "料金・秘匿情報己"},
				ID: "private-booking", Staff: "担当・秘匿情報庚", Start: start}}},
	}
	path := filepath.Join(ledger.dir, "visits.json")
	if err := data.save(path); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	t.Setenv("OPENAI_API_KEY", mockKey)
	expected := fmt.Sprintf("%s 日本時間（Asia/Tokyo）・空き枠1件、予約済み1件", start.In(referenceJapan).Format("15:04"))
	personal := []string{"秘匿情報", "private-", "personal-slot", "12345"}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Input string }
		if json.NewDecoder(r.Body).Decode(&body) != nil || !strings.Contains(body.Input, expected) {
			t.Errorf("provider got unexpected visit data: %s", body.Input)
		}
		for _, item := range personal {
			if strings.Contains(body.Input, item) {
				t.Errorf("provider got private data: %s", item)
			}
		}
		goalReply(w, json.RawMessage(`{"status":"answered","answer":"訪問枠に空き1件があります。","sourceIds":["visit-1"]}`))
	}))
	defer server.Close()
	app := NewHandler("8787", env, openai.NewClient(server.URL))
	result := queryReference(t, app, referenceRequest{
		Question: start.In(referenceJapan).Format("2006-01-02") + "の空き枠は？", VisitSource: "ledger", AllowAI: true,
	}, 200)
	if len(result.Sources) != 1 || !strings.Contains(result.Sources[0].Text, expected) {
		t.Fatalf("unexpected sources: %+v", result)
	}
	for _, item := range personal {
		if strings.Contains(result.Sources[0].Text, item) {
			t.Errorf("response leaked private data: %s", item)
		}
	}
	after, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatalf("ledger file changed: %v", err)
	}
}

func TestReferenceVisitDatesAndConflictingSamples(t *testing.T) {
	now := time.Date(2026, 12, 2, 11, 30, 0, 0, referenceJapan)
	already := now.Add(-3 * time.Hour)
	today, tomorrow, after := now.Add(time.Hour), now.Add(25*time.Hour), now.Add(49*time.Hour)
	visits := []referenceVisit{
		{already, "available"}, {today, "available"}, {tomorrow, "available"},
		{tomorrow.UTC(), "available"}, {tomorrow, "booked"}, {after, "booked"},
	}
	result, truncated := visitReferences("今日と明日の空き状況は？", "sample", visits, now)
	if truncated || len(result) != 2 || !strings.Contains(result[0].Text, "12月2日（水）12:30") ||
		!strings.Contains(result[1].Text, "12月3日（木）12:30") || !strings.Contains(result[1].Text, "確認できません") {
		t.Fatalf("unexpected dated preview: %+v", result)
	}
	result, _ = visitReferences("２０２６年１２月４日ならどうですか？", "sample", visits, now)
	if len(result) != 1 || !strings.Contains(result[0].Text, "予約済み") {
		t.Fatalf("unexpected full-width date: %+v", result)
	}
	result, _ = visitReferences("12月8日の候補は？", "sample", visits, now)
	if len(result) != 0 {
		t.Fatalf("found evidence for a date outside samples: %+v", result)
	}
	result, _ = visitReferences("12月2日〜12月4日の予定は？", "sample", visits, now)
	if len(result) != 3 {
		t.Fatalf("did not cover full specified date range: %+v", result)
	}
}

func TestReferenceVisitEvidenceReportsTruncation(t *testing.T) {
	now := time.Date(2026, 12, 2, 11, 0, 0, 0, referenceJapan)
	var visits []referenceVisit
	for i := range 61 {
		visits = append(visits, referenceVisit{now.Add(time.Duration(i+1) * time.Hour), "available"})
	}
	result, truncated := visitReferences("訪問可能な日程は？", "ledger", visits, now)
	if len(result) != 60 || !truncated {
		t.Fatalf("truncation was not reported: %d %t", len(result), truncated)
	}
}

func TestReferenceIncludesValueBelowMatchingLabel(t *testing.T) {
	sources, _ := documentReferences("澄音の型番は何ですか？", "澄音の型番\nAX-100\n配送は土曜。")
	if len(sources) != 1 || sources[0].Text != "澄音の型番\nAX-100" {
		t.Fatalf("did not retrieve the value with its label: %+v", sources)
	}
}

func TestReferenceAnswersTimeOnlyFollowUp(t *testing.T) {
	now := time.Date(2026, 12, 2, 11, 0, 0, 0, referenceJapan)
	visits := []referenceVisit{{now.Add(3 * time.Hour), "available"}, {now.Add(4 * time.Hour), "booked"}}
	for _, question := range []string{"14:00はどうですか？", "午後2時にできますか？", "１４時はどう？"} {
		if !isVisitReferenceQuestion(question) {
			t.Fatalf("did not recognize a question about time: %q", question)
		}
		sources, _ := visitReferences(question, "sample", visits, now)
		if len(sources) != 1 || !strings.Contains(sources[0].Text, "14:00") {
			t.Fatalf("did not retrieve the matching time for %q: %+v", question, sources)
		}
	}
}
