package desk

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"sales-artex/internal/openai"
)

var visitSetup = openai.VisitSettings{Company: "試用販売", Agent: "商品案内係", Area: "東京都内", Purpose: "浄水器の販売・説明", Duration: "30分", Fee: "無料"}
var goalExample = openai.GoalPlan{Kind: "visit", Source: "luna", Steps: []openai.GoalStep{
	{ID: "opening", Title: "訪問目的を伝える", Criterion: "会話の了承", Next: "名乗る"},
	{ID: "confirm", Title: "訪問条件を確認", Criterion: "最新条件の了承と台帳保存", Next: "予約枠を照合"},
}}

func jsonFixture(t *testing.T, value any) []byte {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func goalReply(w http.ResponseWriter, value any) {
	data, _ := json.Marshal(value)
	json.NewEncoder(w).Encode(map[string]any{"status": "completed", "output": []any{map[string]any{"type": "message", "content": []any{
		map[string]any{"type": "output_text", "text": string(data)},
	}}}})
}

func TestPlanCallsLunaResponses(t *testing.T) {
	brief := openai.GoalBrief{Product: "浄水器", Goal: "説明訪問を予約", Visit: &visitSetup}
	app := testAPI(t, func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Model, Input, Instructions string
			Store                      *bool
			Text                       struct {
				Format struct {
					Type, Name string
					Strict     bool
				}
			}
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Fatal(err)
		}
		if r.URL.Path != "/v1/responses" || req.Model != openai.LunaModel || req.Store == nil || *req.Store || !strings.Contains(req.Input, brief.Goal) || !req.Text.Format.Strict || req.Text.Format.Name != "sales_goal_plan" || !strings.Contains(req.Instructions, "goal") {
			t.Errorf("unexpected Luna request")
		}
		goalReply(w, goalExample)
	}, mockKey, openai.LunaModel)
	out := requestApp(app, http.MethodPost, localHost, "/api/goal/plan", localOrigin, jsonFixture(t, brief))
	var result openai.GoalPlan
	if out.Code != 200 || json.Unmarshal(out.Body.Bytes(), &result) != nil || result.Source != "luna" || !result.Valid() {
		t.Fatalf("status %d: %s", out.Code, out.Body)
	}
}

func TestPlanRejectsUnavailableLunaAndInvalidSteps(t *testing.T) {
	for _, tc := range []struct {
		name, model string
		want        int
	}{
		{"missing-luna", "", 503}, {"invalid-steps", openai.LunaModel, 502},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := testAPI(t, func(w http.ResponseWriter, r *http.Request) {
				if tc.model == "" {
					t.Error("unexpected OpenAI request")
				}
				bad := goalExample
				bad.Steps = []openai.GoalStep{goalExample.Steps[0], goalExample.Steps[0]}
				goalReply(w, bad)
			}, mockKey, tc.model)
			out := requestApp(app, http.MethodPost, localHost, "/api/goal/plan", localOrigin, jsonFixture(t, openai.GoalBrief{Product: "浄水器", Goal: "比較"}))
			if out.Code != tc.want {
				t.Fatalf("status %d", out.Code)
			}
		})
	}
}

func TestStepSelectionRejectsUnfoundedBookingCandidates(t *testing.T) {
	candidate := openai.Candidate{SlotID: "slot-1", Name: "田中", Address: "東京都青梅市1番地"}
	input := openai.GoalProgress{GoalBrief: openai.GoalBrief{Product: "浄水器", Goal: "商品説明訪問の予約", Visit: &visitSetup},
		Plan: goalExample, StepID: "opening", Revision: 3, Slots: []openai.GoalSlot{{ID: "slot-1", Start: time.Now().Add(24 * time.Hour), Staff: "訪問係"}},
		Turns: []openai.GoalTurn{{Role: "assistant", Text: "ご希望の宛名と住所をお願いします"}, {Role: "user", Text: "田中です。東京都青梅市1番地で訪問をお願いします。提示された日時でお願いします"}}}
	move := openai.GoalMove{StepID: "confirm", Action: "prepare", Next: "最終確認文を読む", Candidate: candidate}
	for _, tc := range []struct {
		name  string
		alter func(*openai.GoalProgress, *openai.GoalMove)
		want  int
	}{
		{"valid", nil, 200},
		{"unknown-step", func(_ *openai.GoalProgress, m *openai.GoalMove) { m.StepID = "imaginary" }, 502},
		{"unknown-slot", func(_ *openai.GoalProgress, m *openai.GoalMove) { m.SlotID = "slot-2" }, 502},
		{"past-slot", func(g *openai.GoalProgress, _ *openai.GoalMove) {
			g.Slots = []openai.GoalSlot{{ID: "slot-1", Start: time.Now().Add(-time.Hour), Staff: "訪問係"}}
		}, 502},
		{"autofilled-address", func(_ *openai.GoalProgress, m *openai.GoalMove) { m.Address = "東京都青梅市999番地" }, 502},
		{"assistant-address", func(g *openai.GoalProgress, _ *openai.GoalMove) {
			g.Turns = []openai.GoalTurn{{Role: "assistant", Text: "田中様の住所は東京都青梅市1番地でしょうか"}, {Role: "user", Text: "あとで伝えます"}}
		}, 502},
		{"missing-fee", func(g *openai.GoalProgress, _ *openai.GoalMove) { v := *g.Visit; v.Fee = ""; g.Visit = &v }, 502},
		{"no-visit-evidence", func(g *openai.GoalProgress, _ *openai.GoalMove) {
			g.Turns = []openai.GoalTurn{{Role: "user", Text: "田中、東京都青梅市1番地です。まだ決めていません。"}}
		}, 502},
		{"general-prepare", func(g *openai.GoalProgress, _ *openai.GoalMove) { g.Plan.Kind = "general" }, 502},
		{"unsettled-final-turn", func(g *openai.GoalProgress, _ *openai.GoalMove) {
			g.Turns = []openai.GoalTurn{{Role: "assistant", Text: "ご希望は？"}}
		}, 400},
		{"hold-clears-candidate", func(_ *openai.GoalProgress, m *openai.GoalMove) { m.Action = "hold" }, 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			in, next := input, move
			if tc.alter != nil {
				tc.alter(&in, &next)
			}
			app := testAPI(t, func(w http.ResponseWriter, r *http.Request) {
				if tc.want == 400 {
					t.Error("invalid input reached OpenAI")
				}
				goalReply(w, struct {
					openai.GoalMove
					VisitQuote  string `json:"visitQuote"`
					SlotQuote   string `json:"slotQuote"`
					AreaMatched bool   `json:"areaMatched"`
				}{next, "訪問をお願いします", "提示された日時でお願いします", true})
			}, mockKey, openai.LunaModel)
			out := requestApp(app, http.MethodPost, localHost, "/api/goal/advance", localOrigin, jsonFixture(t, in))
			if out.Code != tc.want {
				t.Fatalf("status %d: %s", out.Code, out.Body)
			}
			if tc.want == 200 {
				var got openai.GoalMove
				if err := json.Unmarshal(out.Body.Bytes(), &got); err != nil {
					t.Fatal(err)
				}
				if got.Action == "hold" && got.Candidate != (openai.Candidate{}) {
					t.Error("hold retained booking")
				}
				if got.Action == "prepare" && got.Candidate != candidate {
					t.Error("missing confirmed fields")
				}
			}
		})
	}
}

func TestVisitAudioRequiresLedgerReceiptAndNamesSeller(t *testing.T) {
	s := sample
	s.Product = "高級浄水器"
	s.Visit = &visitSetup
	s.Plan = &goalExample
	s.Proactive = true
	s.Practice = true
	app := testAPI(t, func(w http.ResponseWriter, r *http.Request) {
		var got struct {
			Session struct {
				Instructions string
				Input        []liveInputMessage
			}
		}
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		instr := got.Session.Instructions
		for _, key := range []string{"台帳保存成功通知", "最終確認", "販売", "相づち"} {
			if !strings.Contains(instr, key) {
				t.Errorf("missing visit instruction %s", key)
			}
		}
		if strings.Contains(instr, "本人の希望を聞くところまで") || strings.Contains(instr, "予約、送信、担当者への連絡は実行できません") {
			t.Error("unsupported-capabilities prompt conflicts with booking")
		}
		inputs := fmt.Sprint(got.Session.Input)
		for _, key := range []string{visitSetup.Company, goalExample.Steps[0].Title, "架空枠", "話してよいか"} {
			if !strings.Contains(inputs, key) {
				t.Errorf("missing visit context %s", key)
			}
		}
		w.WriteHeader(201)
		io.WriteString(w, `{"session":{"id":"visit"},"transport":{"sdp":"v=0"}}`)
	}, mockKey, openai.LunaModel)
	out := requestApp(app, http.MethodPost, localHost, "/api/session", localOrigin, sessionPayload(t, s))
	if out.Code != 201 {
		t.Fatalf("status %d: %s", out.Code, out.Body)
	}
}
