package desk

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

type visitSlot struct {
	ID    string    `json:"id"`
	Start time.Time `json:"start"`
	Staff string    `json:"staff"`
}

type visitDetails struct {
	SlotID   string `json:"slotId"`
	Name     string `json:"name"`
	Address  string `json:"address"`
	Purpose  string `json:"purpose"`
	Duration string `json:"duration"`
	Fee      string `json:"fee"`
}

type visitBooking struct {
	visitDetails
	ID    string    `json:"id"`
	Start time.Time `json:"start"`
	Staff string    `json:"staff"`
}

// Keep the retry key and call identity out of the operator-facing list.
type visitRecord struct {
	Token    string       `json:"receipt"`
	CallID   string       `json:"callId"`
	Revision int64        `json:"revision"`
	Booking  visitBooking `json:"booking"`
}

type visitData struct {
	Slots    []visitSlot   `json:"slots"`
	Bookings []visitRecord `json:"bookings"`
}

type visitTurn struct {
	CallID   string `json:"callId"`
	Revision int64  `json:"revision"`
}

type visitDraft struct {
	visitTurn
	visitDetails
}

type visitOffer struct {
	Token string `json:"token"`
	Recap string `json:"recap"`
}

type pendingVisit struct {
	draft   visitDraft
	offer   visitOffer
	expires time.Time
}

type visitLedger struct {
	dir     string
	mu      sync.Mutex
	pending map[string]pendingVisit
}

func newVisitLedger(envFile string) *visitLedger {
	dir := filepath.Join(filepath.Dir(envFile), ".env.sales-artex")
	if absolute, err := filepath.Abs(dir); err == nil {
		dir = absolute
	}
	return &visitLedger{dir: dir, pending: make(map[string]pendingVisit)}
}

type visitProblem struct {
	status int
	text   string
}

func (p *visitProblem) Error() string { return p.text }

var (
	badVisit      = &visitProblem{400, "訪問予約の入力内容を確認してください"}
	visitBusy     = &visitProblem{409, "この日時は予約できません。最新の空き枠を確認してください"}
	visitStale    = &visitProblem{409, "予約内容が変わったか、最終確認の期限が切れました。最新の条件を復唱してください"}
	visitConsent  = &visitProblem{422, "訪問内容の復唱と、その内容への明確な了承が必要です"}
	visitNotFound = &visitProblem{404, "この確認番号の予約は台帳にありません"}
)

func visitFailure(w http.ResponseWriter, err error) {
	var problem *visitProblem
	if errors.As(err, &problem) {
		http.Error(w, problem.text, problem.status)
		return
	}
	http.Error(w, "訪問台帳を読み書きできません。保存状況を確認してください", http.StatusInternalServerError)
}

func visitID() (string, error) {
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(id[:]), nil
}

func (d visitData) recordForCall(callID string) (visitRecord, bool) {
	for _, record := range d.Bookings {
		if record.CallID == callID {
			return record, true
		}
	}
	return visitRecord{}, false
}

func (d visitData) available(id string, now time.Time) (visitSlot, bool) {
	for _, record := range d.Bookings {
		if record.Booking.SlotID == id {
			return visitSlot{}, false
		}
	}
	for _, slot := range d.Slots {
		if slot.ID == id && slot.Start.After(now) {
			return slot, true
		}
	}
	return visitSlot{}, false
}

// The state is reloaded under the file lock so two local servers cannot both
// claim the same slot. Pending recaps are deliberately scoped to the current
// process. Completed receipts survive restarts.
func (l *visitLedger) access(op func(*visitData) (bool, error)) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if err := os.MkdirAll(l.dir, 0700); err != nil {
		return err
	}
	unlock, err := lockVisitFile(filepath.Join(l.dir, "visits.lock"))
	if err != nil {
		return err
	}
	defer unlock()
	now := time.Now()
	for k, p := range l.pending {
		if !now.Before(p.expires) {
			delete(l.pending, k)
		}
	}
	path := filepath.Join(l.dir, "visits.json")
	var data visitData
	contents, err := os.ReadFile(path)
	if err == nil {
		if err = json.Unmarshal(contents, &data); err != nil {
			return err
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	changed, err := op(&data)
	if !changed || err != nil {
		return err
	}
	return data.save(path)
}

func (data visitData) save(path string) error {
	parent := filepath.Dir(path)
	temp, err := os.CreateTemp(parent, ".visits-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if err = json.NewEncoder(temp).Encode(data); err == nil {
		err = temp.Sync()
	}
	closeErr := temp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err := os.Rename(temp.Name(), path); err != nil {
		return err
	}
	if runtime.GOOS == "windows" {
		return nil
	}
	dir, err := os.Open(parent)
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}

func (l *visitLedger) remember(draft visitDraft, offer visitOffer) {
	l.pending[draft.CallID] = pendingVisit{draft: draft, offer: offer, expires: time.Now().Add(30 * time.Minute)}
}

func cleanVisitText(s string, limit int) bool {
	return s != "" && s == strings.TrimSpace(s) && utf8.RuneCountInString(s) <= limit && strings.IndexFunc(s, unicode.IsControl) == -1
}

func (t visitTurn) valid() bool {
	return cleanVisitText(t.CallID, 128) && t.Revision > 0
}

func (l *visitLedger) list(w http.ResponseWriter, _ *http.Request) {
	slots, bookings := []visitSlot{}, []visitBooking{}
	err := l.access(func(data *visitData) (bool, error) {
		occupied := make(map[string]bool, len(data.Bookings))
		for _, rec := range data.Bookings {
			bookings = append(bookings, rec.Booking)
			occupied[rec.Booking.SlotID] = true
		}
		now := time.Now()
		for _, slot := range data.Slots {
			if !occupied[slot.ID] && slot.Start.After(now) {
				slots = append(slots, slot)
			}
		}
		return false, nil
	})
	if err != nil {
		visitFailure(w, err)
		return
	}
	sort.SliceStable(slots, func(i, j int) bool { return slots[i].Start.Before(slots[j].Start) })
	sort.SliceStable(bookings, func(i, j int) bool { return bookings[i].Start.Before(bookings[j].Start) })
	writeJSON(w, 200, map[string]any{"slots": slots, "bookings": bookings})
}

func (l *visitLedger) addSlot(w http.ResponseWriter, r *http.Request) {
	var slot visitSlot
	if !decodeRequest(w, r, 2<<10, &slot) || !cleanVisitText(slot.Staff, 80) || !slot.Start.After(time.Now()) || slot.Start.Second() != 0 || slot.Start.Nanosecond() != 0 {
		visitFailure(w, badVisit)
		return
	}
	slot.Start = slot.Start.UTC()
	err := l.access(func(data *visitData) (bool, error) {
		for _, s := range data.Slots {
			if s.Start.Equal(slot.Start) && s.Staff == slot.Staff {
				return false, visitBusy
			}
		}
		id, err := visitID()
		if err != nil {
			return false, err
		}
		slot.ID = id
		data.Slots = append(data.Slots, slot)
		return true, nil
	})
	if err != nil {
		visitFailure(w, err)
		return
	}
	writeJSON(w, 201, slot)
}

func (d visitDraft) valid() bool {
	return d.visitTurn.valid() && cleanVisitText(d.SlotID, 100) &&
		cleanVisitText(d.Name, 120) && cleanVisitText(d.Address, 320) &&
		cleanVisitText(d.Purpose, 320) && cleanVisitText(d.Duration, 80) && cleanVisitText(d.Fee, 160)
}

func (d visitDraft) recap(slot visitSlot) string {
	start := slot.Start.In(time.FixedZone("JST", 9*60*60))
	weekday := [...]string{"日", "月", "火", "水", "木", "金", "土"}[start.Weekday()]
	hour := fmt.Sprintf("%d時", start.Hour())
	if start.Minute() != 0 {
		hour += fmt.Sprintf("%d分", start.Minute())
	}
	return fmt.Sprintf("%s様、%sのため、%d年%d月%d日%s曜日の%sに、%sへ伺います。所要時間は%s、訪問費は%sです。この内容で訪問を予約してよろしいですか？", d.Name, d.Purpose, start.Year(), start.Month(), start.Day(), weekday, hour, d.Address, d.Duration, d.Fee)
}

func (l *visitLedger) prepare(w http.ResponseWriter, r *http.Request) {
	var draft visitDraft
	if !decodeRequest(w, r, 24<<10, &draft) {
		visitFailure(w, badVisit)
		return
	}
	draft.Name = strings.TrimSpace(draft.Name)
	draft.Address = strings.TrimSpace(draft.Address)
	draft.Purpose = strings.TrimSpace(draft.Purpose)
	draft.Duration = strings.TrimSpace(draft.Duration)
	draft.Fee = strings.TrimSpace(draft.Fee)
	if !draft.valid() {
		visitFailure(w, badVisit)
		return
	}
	var offer visitOffer
	err := l.access(func(data *visitData) (bool, error) {
		if _, booked := data.recordForCall(draft.CallID); booked {
			return false, visitStale
		}
		p, prior := l.pending[draft.CallID]
		if prior && (p.draft.Revision > draft.Revision || (p.draft.Revision == draft.Revision && p.draft != draft)) {
			return false, visitStale
		}
		slot, ok := data.available(draft.SlotID, time.Now())
		if !ok {
			// A newer request supersedes its old proposal even if the newly
			// requested slot has already gone.
			l.remember(visitDraft{visitTurn: draft.visitTurn}, visitOffer{})
			return false, visitBusy
		}
		if prior && p.draft.Revision == draft.Revision {
			offer = p.offer
			return false, nil
		}
		token, err := visitID()
		if err != nil {
			return false, err
		}
		offer = visitOffer{Token: token, Recap: draft.recap(slot)}
		l.remember(draft, offer)
		return false, nil
	})
	if err != nil {
		visitFailure(w, err)
		return
	}
	writeJSON(w, 200, offer)
}

func (l *visitLedger) invalidate(w http.ResponseWriter, r *http.Request) {
	var turn visitTurn
	if !decodeRequest(w, r, 1<<10, &turn) || !turn.valid() {
		visitFailure(w, badVisit)
		return
	}
	err := l.access(func(_ *visitData) (bool, error) {
		if turn.Revision >= l.pending[turn.CallID].draft.Revision {
			l.remember(visitDraft{visitTurn: turn}, visitOffer{})
		}
		return false, nil
	})
	if err != nil {
		visitFailure(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Keep numeric separators in addresses and prices. A readback of 12-3
// must not satisfy a proposal for 1-23.
func visitSpeech(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= '！' && r <= '～' {
			r -= '！' - '!'
		}
		switch {
		case unicode.IsSpace(r), strings.ContainsRune("、。，,！？!?", r):
			return -1
		case r == '−' || r == '‐':
			return '-'
		default:
			return unicode.ToLower(r)
		}
	}, strings.TrimSuffix(strings.TrimSpace(s), "."))
}

var visitYes = regexp.MustCompile(`^(はい|ええ)$|^(はい|ええ)?(それで|その内容で|その日時で|その条件で)?(予約を?|訪問を?)?(お願いします|お願い致します|お願いいたします)$|^(はい|ええ)?(それで|その内容で|その日時で|その条件で)?(予約|訪問)を?してください$|^(はい|ええ)?(それで|その内容で|その日時で|その条件で)大丈夫です$`)

func affirmativeVisit(text string) bool {
	return !strings.ContainsAny(text, "?？") && visitYes.MatchString(visitSpeech(text))
}

func (l *visitLedger) confirm(w http.ResponseWriter, r *http.Request) {
	var in struct {
		visitTurn
		Token      string `json:"token"`
		Consent    string `json:"consent"`
		HeardRecap string `json:"heardRecap"`
	}
	if !decodeRequest(w, r, 48<<10, &in) || !in.visitTurn.valid() || !cleanVisitText(in.Token, 64) {
		visitFailure(w, badVisit)
		return
	}
	var booking visitBooking
	err := l.access(func(data *visitData) (bool, error) {
		if rec, booked := data.recordForCall(in.CallID); booked {
			if rec.Token != in.Token || rec.Revision != in.Revision {
				return false, visitStale
			}
			booking = rec.Booking
			return false, nil
		}
		p, ok := l.pending[in.CallID]
		if !ok || p.offer.Token != in.Token || p.draft.Revision != in.Revision {
			return false, visitStale
		}
		if !affirmativeVisit(in.Consent) || !strings.HasSuffix(visitSpeech(in.HeardRecap), visitSpeech(p.offer.Recap)) {
			return false, visitConsent
		}
		slot, ok := data.available(p.draft.SlotID, time.Now())
		if !ok {
			return false, visitBusy
		}
		id, err := visitID()
		if err != nil {
			return false, err
		}
		booking = visitBooking{visitDetails: p.draft.visitDetails, ID: id, Start: slot.Start, Staff: slot.Staff}
		data.Bookings = append(data.Bookings, visitRecord{Token: in.Token, CallID: in.CallID, Revision: in.Revision, Booking: booking})
		return true, nil
	})
	if err != nil {
		visitFailure(w, err)
		return
	}
	writeJSON(w, 200, booking)
}

func (l *visitLedger) receipt(w http.ResponseWriter, r *http.Request) {
	token := r.URL.Query().Get("token")
	if !cleanVisitText(token, 64) {
		visitFailure(w, badVisit)
		return
	}
	var booking visitBooking
	err := l.access(func(data *visitData) (bool, error) {
		for _, rec := range data.Bookings {
			if rec.Token == token {
				booking = rec.Booking
				return false, nil
			}
		}
		return false, visitNotFound
	})
	if err != nil {
		visitFailure(w, err)
		return
	}
	writeJSON(w, 200, booking)
}
