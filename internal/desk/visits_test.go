package desk

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func visitRequest(t *testing.T, h http.Handler, method, path string, body any, want int, out any) {
	t.Helper()
	input, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	res := requestApp(h, method, localHost, "/api/visits"+path, localOrigin, input)
	if res.Code != want {
		t.Fatalf("%s %s: status %d, want %d: %s", method, path, res.Code, want, res.Body.String())
	}
	if out != nil {
		if err := json.Unmarshal(res.Body.Bytes(), out); err != nil {
			t.Fatal(err)
		}
	}
}

func newSlot(t *testing.T, h http.Handler) visitSlot {
	t.Helper()
	slot := visitSlot{Start: time.Now().UTC().Add(48 * time.Hour).Truncate(time.Minute), Staff: "テスト担当"}
	var created visitSlot
	visitRequest(t, h, "POST", "/slots", slot, 201, &created)
	return created
}

func sampleDraft(slot visitSlot, call string) visitDraft {
	return visitDraft{
		visitTurn:    visitTurn{call, 2},
		visitDetails: visitDetails{SlotID: slot.ID, Name: "山田", Address: "東京都練馬区一丁目", Purpose: "浄水器の商品説明", Duration: "30分", Fee: "無料"},
	}
}

func approvedVisit(d visitDraft, offer visitOffer) map[string]any {
	return map[string]any{"token": offer.Token, "heardRecap": offer.Recap, "consent": "はい、お願いします。", "callId": d.CallID, "revision": d.Revision}
}

func TestVisitsConfirmAndRecoverReceipt(t *testing.T) {
	dir := t.TempDir()
	env := filepath.Join(dir, ".env")
	h := NewHandler("8787", env, nil)
	slot := newSlot(t, h)
	visitRequest(t, h, "POST", "/slots", slot, 409, nil)
	d := sampleDraft(slot, "call-a")
	var offer, duplicate visitOffer
	visitRequest(t, h, "POST", "/prepare", d, 200, &offer)
	visitRequest(t, h, "POST", "/prepare", d, 200, &duplicate)
	if duplicate != offer || !strings.Contains(offer.Recap, "30分") || !strings.Contains(offer.Recap, "無料") || !strings.Contains(offer.Recap, "曜日") {
		t.Fatal("missing recap details or non-repeatable preparation")
	}
	input := approvedVisit(d, offer)
	for _, text := range []string{"はい、でも費用は？", "はい？", "午前は無理でした", "はい、お願いします……やっぱりやめます", "たぶん大丈夫です", ""} {
		input["consent"] = text
		visitRequest(t, h, "POST", "/confirm", input, 422, nil)
	}
	input["consent"] = "はい"
	input["heardRecap"] = strings.ReplaceAll(offer.Recap, "無料", "800円")
	visitRequest(t, h, "POST", "/confirm", input, 422, nil)
	visitRequest(t, h, "GET", "/receipt?token="+offer.Token, nil, 404, nil)
	input["heardRecap"] = offer.Recap
	input["revision"] = d.Revision + 1
	visitRequest(t, h, "POST", "/confirm", input, 409, nil)
	input["revision"] = d.Revision
	var booked visitBooking
	visitRequest(t, h, "POST", "/confirm", input, 200, &booked)
	if booked.ID == "" || booked.Name != d.Name || booked.Address != d.Address || booked.SlotID != slot.ID || !booked.Start.Equal(slot.Start) {
		t.Fatal("保存した予約内容が復唱と一致しません")
	}
	restarted := NewHandler("8787", env, nil)
	for _, target := range []struct {
		method, path string
		body         any
	}{{"GET", "/receipt?token=" + offer.Token, nil}, {"POST", "/confirm", input}} {
		var again visitBooking
		visitRequest(t, restarted, target.method, target.path, target.body, 200, &again)
		if again.ID != booked.ID {
			t.Fatal("同じ予約を返す必要があります")
		}
	}
	var view struct {
		Slots    []visitSlot
		Bookings []visitBooking
	}
	visitRequest(t, restarted, "GET", "", nil, 200, &view)
	if len(view.Bookings) != 1 || len(view.Slots) != 0 {
		t.Fatal("予約成立後の台帳が不正")
	}
	visitRequest(t, restarted, "POST", "/prepare", d, 409, nil)
	info, err := os.Stat(filepath.Join(dir, ".env.sales-artex", "visits.json"))
	if err != nil || (runtime.GOOS != "windows" && info.Mode().Perm() != 0600) {
		t.Fatalf("台帳の権限を確認できません %v", err)
	}
}

func TestVisitsInvalidateRejectsOldRecap(t *testing.T) {
	h := NewHandler("8787", filepath.Join(t.TempDir(), ".env"), nil)
	d := sampleDraft(newSlot(t, h), "call-b")
	var offer visitOffer
	visitRequest(t, h, "POST", "/prepare", d, 200, &offer)
	corrected := d
	corrected.Address += "二号"
	visitRequest(t, h, "POST", "/prepare", corrected, 409, nil)
	visitRequest(t, h, "POST", "/invalidate", d.visitTurn, 204, nil)
	visitRequest(t, h, "POST", "/confirm", approvedVisit(d, offer), 409, nil)
	visitRequest(t, h, "POST", "/prepare", d, 409, nil)
	corrected.Revision++
	visitRequest(t, h, "POST", "/prepare", corrected, 200, &offer)
	visitRequest(t, h, "POST", "/invalidate", d.visitTurn, 204, nil)
	visitRequest(t, h, "POST", "/confirm", approvedVisit(corrected, offer), 200, nil)
}

func TestVisitsExclusiveAcrossServers(t *testing.T) {
	env := filepath.Join(t.TempDir(), ".env")
	h1, h2 := NewHandler("8787", env, nil), NewHandler("8787", env, nil)
	slot := newSlot(t, h1)
	start := make(chan struct{})
	results := make(chan int, 2)
	for i, h := range []http.Handler{h1, h2} {
		d := sampleDraft(slot, []string{"A", "B"}[i])
		var offer visitOffer
		visitRequest(t, h, "POST", "/prepare", d, 200, &offer)
		body, err := json.Marshal(approvedVisit(d, offer))
		if err != nil {
			t.Fatal(err)
		}
		go func() {
			<-start
			results <- requestApp(h, "POST", localHost, "/api/visits/confirm", localOrigin, body).Code
		}()
	}
	close(start)
	count := map[int]int{<-results: 1}
	count[<-results]++
	if count[200] != 1 || count[409] != 1 {
		t.Fatalf("予約結果 %v", count)
	}
}

func TestVisitsRejectMissingTermsPastSlotsAndForeignOrigin(t *testing.T) {
	h := NewHandler("8787", filepath.Join(t.TempDir(), ".env"), nil)
	visitRequest(t, h, "POST", "/slots", visitSlot{Start: time.Now().Add(-time.Hour), Staff: "テスト"}, 400, nil)
	d := sampleDraft(newSlot(t, h), "call-c")
	d.Fee = ""
	visitRequest(t, h, "POST", "/prepare", d, 400, nil)
	for _, path := range []string{"slots", "prepare", "confirm", "invalidate"} {
		if res := requestApp(h, "POST", localHost, "/api/visits/"+path, "https://example.com", nil); res.Code != 403 {
			t.Fatalf("foreign origin reached %s", path)
		}
	}
}

func TestVisitsFailedSaveIsRecoverable(t *testing.T) {
	dir := t.TempDir()
	h := NewHandler("8787", filepath.Join(dir, ".env"), nil)
	d := sampleDraft(newSlot(t, h), "call-d")
	var offer visitOffer
	visitRequest(t, h, "POST", "/prepare", d, 200, &offer)
	body := approvedVisit(d, offer)
	file := filepath.Join(dir, ".env.sales-artex", "visits.json")
	if err := os.Rename(file, file+".old"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(file, 0700); err != nil {
		t.Fatal(err)
	}
	visitRequest(t, h, "POST", "/confirm", body, 500, nil)
	visitRequest(t, h, "GET", "/receipt?token="+offer.Token, nil, 500, nil)
	if err := os.Remove(file); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(file+".old", file); err != nil {
		t.Fatal(err)
	}
	visitRequest(t, h, "GET", "/receipt?token="+offer.Token, nil, 404, nil)
	visitRequest(t, h, "POST", "/confirm", body, 200, nil)
}

func TestVisitConsentPhrases(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("testdata", "visit-consent.json"))
	if err != nil {
		t.Fatal(err)
	}
	var phrases struct{ Accepted, Rejected []string }
	if err := json.Unmarshal(data, &phrases); err != nil {
		t.Fatal(err)
	}
	for _, text := range phrases.Accepted {
		if !affirmativeVisit(text) {
			t.Errorf("explicit consent rejected: %q", text)
		}
	}
	for _, text := range phrases.Rejected {
		if affirmativeVisit(text) {
			t.Errorf("ambiguous response accepted: %q", text)
		}
	}
}

func TestVisitsAudibleRecapAndExplicitConsent(t *testing.T) {
	h := NewHandler("8787", filepath.Join(t.TempDir(), ".env"), nil)
	d := sampleDraft(newSlot(t, h), "call-e")
	d.Address = "東京都新宿区1-23"
	d.Fee = "125.5円"
	var offer visitOffer
	visitRequest(t, h, "POST", "/prepare", d, 200, &offer)
	body := approvedVisit(d, offer)
	for _, mismatch := range []string{
		strings.ReplaceAll(offer.Recap, "1-23", "12-3"),
		strings.ReplaceAll(offer.Recap, "125.5", "1255"),
		offer.Recap + "別の日はどうですか？",
	} {
		body["heardRecap"] = mismatch
		visitRequest(t, h, "POST", "/confirm", body, 422, nil)
	}
	body["heardRecap"] = "では、復唱します。" + offer.Recap
	for _, ambiguous := range []string{"はい？", "ええ？", "大丈夫です", "お願いしますが訪問は結構です"} {
		body["consent"] = ambiguous
		visitRequest(t, h, "POST", "/confirm", body, 422, nil)
	}
	body["consent"] = "それで大丈夫です"
	visitRequest(t, h, "POST", "/confirm", body, 200, nil)
}

func TestVisitsFailedCorrectionSupersedesEarlierProposal(t *testing.T) {
	h := NewHandler("8787", filepath.Join(t.TempDir(), ".env"), nil)
	d := sampleDraft(newSlot(t, h), "call-correction")
	var offer visitOffer
	visitRequest(t, h, "POST", "/prepare", d, 200, &offer)
	changed := d
	changed.Revision++
	changed.SlotID = "occupied-or-missing-slot"
	visitRequest(t, h, "POST", "/prepare", changed, 409, nil)
	visitRequest(t, h, "POST", "/confirm", approvedVisit(d, offer), 409, nil)
	visitRequest(t, h, "GET", "/receipt?token="+offer.Token, nil, 404, nil)
}

func TestVisitsAcceptMaximumGoalInputThroughConfirmation(t *testing.T) {
	h := NewHandler("8787", filepath.Join(t.TempDir(), ".env"), nil)
	d := sampleDraft(newSlot(t, h), "call-max")
	// The Go JSON encoder escapes '<' and '&', and supplementary characters
	// occupy four UTF-8 bytes. Include both in maximum-size valid fields.
	d.Name = strings.Repeat("吉", 120)
	d.Address = strings.Repeat("𠮷", 320)
	d.Purpose = strings.Repeat("<", 320)
	d.Duration = strings.Repeat("分", 80)
	d.Fee = strings.Repeat("&", 160)
	for _, field := range []func(*visitDraft){
		func(d *visitDraft) { d.Name += "一" }, func(d *visitDraft) { d.Address += "一" },
		func(d *visitDraft) { d.Purpose += "一" }, func(d *visitDraft) { d.Duration += "一" },
		func(d *visitDraft) { d.Fee += "一" },
	} {
		over := d
		field(&over)
		visitRequest(t, h, "POST", "/prepare", over, 400, nil)
	}
	var offer visitOffer
	visitRequest(t, h, "POST", "/prepare", d, 200, &offer)
	body := approvedVisit(d, offer)
	body["heardRecap"] = strings.Repeat("前", 2400) + "。" + offer.Recap
	var saved visitBooking
	visitRequest(t, h, "POST", "/confirm", body, 200, &saved)
	if saved.visitDetails != d.visitDetails {
		t.Fatal("予約条件が切り詰められました")
	}
}
