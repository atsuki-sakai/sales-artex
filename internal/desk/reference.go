package desk

import (
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"sales-artex/internal/openai"
)

const insufficientReferenceAnswer = "資料からは回答を確認できませんでした。質問に関係する情報を追加してください。"

type referenceVisit struct {
	Start  time.Time `json:"start"`
	Status string    `json:"status"`
}

type referenceRequest struct {
	Question      string           `json:"question"`
	ReferenceText string           `json:"referenceText"`
	VisitSource   string           `json:"visitSource"`
	SampleVisits  []referenceVisit `json:"sampleVisits"`
	AllowAI       bool             `json:"allowAI"`
}

func (q referenceRequest) valid() bool {
	if strings.TrimSpace(q.Question) == "" || utf8.RuneCountInString(q.Question) > 500 ||
		utf8.RuneCountInString(q.ReferenceText) > 12000 {
		return false
	}
	switch q.VisitSource {
	case "none", "ledger":
		return len(q.SampleVisits) == 0
	case "sample":
		if len(q.SampleVisits) > 20 {
			return false
		}
		for _, visit := range q.SampleVisits {
			if visit.Start.IsZero() || (visit.Status != "available" && visit.Status != "booked") {
				return false
			}
		}
		return true
	default:
		return false
	}
}

type referenceResponse struct {
	Mode string `json:"mode"`
	openai.ReferenceAnswer
}

func (h handler) referenceAnswer(w http.ResponseWriter, r *http.Request) {
	var request referenceRequest
	if !decodeRequest(w, r, 160<<10, &request) || !request.valid() {
		http.Error(w, "質問・参照資料・訪問枠の入力内容を確認してください", http.StatusBadRequest)
		return
	}
	var key string
	if request.AllowAI {
		cfg, ok := h.loadSettings(w)
		if !ok {
			return
		}
		key = cfg.APIKey
	}

	asOf := time.Now().In(referenceJapan)
	question := strings.TrimSpace(request.Question)
	documents, docTruncated := documentReferences(question, request.ReferenceText)
	query := openai.ReferenceQuery{
		Question: question, Sources: documents, VisitSource: request.VisitSource, AsOfJST: asOf.Format(time.RFC3339),
	}
	if docTruncated {
		query.ContextNotes = append(query.ContextNotes, "資料の抽出件数の上限に達したため、一部の抜粋を省略しました。")
	}
	if request.VisitSource != "none" && isVisitReferenceQuestion(question) {
		visits := request.SampleVisits
		if request.VisitSource == "ledger" {
			var err error
			visits, err = h.visits.referenceVisits()
			if err != nil {
				visitFailure(w, err)
				return
			}
		}
		visitSources, visitTruncated := visitReferences(question, request.VisitSource, visits, asOf)
		query.Sources = append(query.Sources, visitSources...)
		if visitTruncated {
			query.ContextNotes = append(query.ContextNotes, "表示件数の上限により一部の訪問日時を省略しました。表示された枠は一覧の一部です。")
		}
	}

	if key == "" {
		writeJSON(w, http.StatusOK, referenceResponse{Mode: "preview", ReferenceAnswer: openai.ReferenceAnswer{
			Status: "preview", Sources: query.Sources,
		}})
		return
	}
	answer := openai.ReferenceAnswer{Status: "insufficient", Sources: []openai.ReferenceSource{}}
	if len(query.Sources) > 0 {
		var err error
		answer, err = h.client.AnswerFromReferences(r.Context(), key, query)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
	}
	if answer.Status == "insufficient" {
		answer.Answer = insufficientReferenceAnswer
	}
	writeJSON(w, http.StatusOK, referenceResponse{Mode: "ai", ReferenceAnswer: answer})
}

func (l *visitLedger) referenceVisits() ([]referenceVisit, error) {
	var visits []referenceVisit
	err := l.access(func(data *visitData) (bool, error) {
		booked := make(map[string]bool, len(data.Bookings))
		for _, record := range data.Bookings {
			booked[record.Booking.SlotID] = true
			visits = append(visits, referenceVisit{Start: record.Booking.Start, Status: "booked"})
		}
		for _, slot := range data.Slots {
			if !booked[slot.ID] {
				visits = append(visits, referenceVisit{Start: slot.Start, Status: "available"})
			}
		}
		return false, nil
	})
	return visits, err
}

var referenceJapan = time.FixedZone("JST", 9*60*60)
var referenceWeekdays = [...]string{"日", "月", "火", "水", "木", "金", "土"}

func visitReferences(question, source string, visits []referenceVisit, now time.Time) ([]openai.ReferenceSource, bool) {
	const maxVisitSources = 60
	type slotGroup struct {
		start             time.Time
		available, booked int
	}
	matches := map[time.Time]slotGroup{}
	dateFilter := visitDateFilter(question, now)
	clockFilter := visitClockFilter(question)
	for _, visit := range visits {
		start := visit.Start.In(referenceJapan)
		if start.IsZero() || (visit.Status == "available" && !start.After(now)) ||
			(dateFilter == nil && !start.After(now)) || (dateFilter != nil && !dateFilter(start)) ||
			(clockFilter != nil && !clockFilter(start)) {
			continue
		}
		group := matches[start]
		group.start = start
		if visit.Status == "available" {
			group.available++
		} else {
			group.booked++
		}
		matches[start] = group
	}
	result := make([]openai.ReferenceSource, 0, min(len(matches), maxVisitSources))
	groups := make([]slotGroup, 0, len(matches))
	for _, group := range matches {
		groups = append(groups, group)
	}
	sort.Slice(groups, func(i, j int) bool { return groups[i].start.Before(groups[j].start) })
	for _, group := range groups[:min(len(groups), maxVisitSources)] {
		start := group.start
		clock := "15:04"
		if start.Second() != 0 || start.Nanosecond() != 0 {
			clock = "15:04:05.999999999"
		}
		date := fmt.Sprintf("%d年%d月%d日（%s）%s 日本時間（Asia/Tokyo）", start.Year(), start.Month(), start.Day(),
			referenceWeekdays[start.Weekday()], start.Format(clock))
		var status string
		if source == "sample" {
			date = "練習用の訪問枠・" + date
			switch {
			case group.available > 0 && group.booked > 0:
				status = "空きと予約済みの記録が一致しないため、状況を確認できません"
			case group.available > 0:
				status = "空き"
			default:
				status = "予約済み"
			}
		} else {
			status = fmt.Sprintf("空き枠%d件、予約済み%d件", group.available, group.booked)
		}
		result = append(result, openai.ReferenceSource{ID: fmt.Sprintf("visit-%d", len(result)+1), Kind: "visit", Text: date + "・" + status})
	}
	return result, len(groups) > maxVisitSources
}
