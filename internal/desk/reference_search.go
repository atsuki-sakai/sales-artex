package desk

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"sales-artex/internal/openai"
)

func normalizeReference(text string) string {
	return strings.Map(func(r rune) rune {
		if r >= '！' && r <= '～' {
			r -= '！' - '!'
		}
		return unicode.ToLower(r)
	}, text)
}

var referenceNumber = regexp.MustCompile(`[0-9]+(?:,[0-9]{3})*`)
var referenceWord = regexp.MustCompile(`[a-z]+[0-9]*`)
var priceTerms = []string{"価格", "いくら", "金額", "値段", "費用", "料金", "税込", "税抜", "代金", "円", "price", "cost"}

func hasReferenceTerm(text string, terms ...string) bool {
	for _, term := range terms {
		if strings.Contains(text, term) {
			return true
		}
	}
	return false
}

// Match complete numbers and Latin words, plus Japanese bigrams. Kana-only
// grammatical fragments do not make an excerpt relevant on their own.
func referenceTerms(text string) map[string]int {
	japaneseLetter := func(r rune) bool {
		return unicode.In(r, unicode.Han, unicode.Hiragana, unicode.Katakana) || r == 'ー'
	}
	terms := make(map[string]int)
	for _, digits := range referenceNumber.FindAllString(text, -1) {
		terms[strings.ReplaceAll(digits, ",", "")] = 5
	}
	for _, word := range referenceWord.FindAllString(text, -1) {
		if len(word) >= 2 {
			terms[word] = 4
		}
	}
	var previous rune
	for _, current := range text {
		if japaneseLetter(previous) && japaneseLetter(current) &&
			(!unicode.In(previous, unicode.Hiragana) || !unicode.In(current, unicode.Hiragana)) {
			terms[string([]rune{previous, current})] = 2
		}
		previous = current
	}
	if hasReferenceTerm(text, priceTerms...) {
		terms["price"] = 3
	}
	return terms
}

func documentExcerpts(text string) []string {
	const excerptSize = 600
	var result []string
	lines := strings.Split(text, "\n")
	for i := 0; i < len(lines); i++ {
		line := strings.TrimSpace(lines[i])
		if i+1 < len(lines) && line != "" && len([]rune(line)) <= 80 && !strings.ContainsAny(line, "。.!?！？") {
			// Keep a short heading or field label with the fact directly beneath it.
			if next := strings.TrimSpace(lines[i+1]); next != "" {
				line += "\n" + next
				i++
			}
		}
		remaining := []rune(line)
		for len(remaining) > excerptSize {
			cut := excerptSize
			for i := excerptSize - 1; i >= excerptSize/2; i-- {
				if strings.ContainsRune("。！？.!?、 ", remaining[i]) {
					cut = i + 1
					break
				}
			}
			result = append(result, strings.TrimSpace(string(remaining[:cut])))
			remaining = remaining[cut:]
		}
		if excerpt := strings.TrimSpace(string(remaining)); excerpt != "" {
			result = append(result, excerpt)
		}
	}
	return result
}

func documentReferences(question, text string) ([]openai.ReferenceSource, bool) {
	const maxDocumentSources = 12
	type match struct {
		source openai.ReferenceSource
		score  int
	}

	terms := referenceTerms(normalizeReference(question))
	matches := make([]match, 0)
	seen := make(map[string]bool)
	for i, excerpt := range documentExcerpts(text) {
		if seen[excerpt] {
			continue
		}
		seen[excerpt] = true
		score := 0
		for term := range referenceTerms(normalizeReference(excerpt)) {
			score += terms[term]
		}
		if score > 0 {
			matches = append(matches, match{openai.ReferenceSource{
				ID: fmt.Sprintf("document-%d", i+1), Kind: "document", Text: excerpt,
			}, score})
		}
	}
	sort.SliceStable(matches, func(i, j int) bool { return matches[i].score > matches[j].score })
	sources := make([]openai.ReferenceSource, 0, min(len(matches), maxDocumentSources))
	for _, match := range matches[:min(len(matches), maxDocumentSources)] {
		sources = append(sources, match.source)
	}
	return sources, len(matches) > maxDocumentSources
}

var visitDatePattern = regexp.MustCompile(`(?:([0-9]{4})[年/-])?([0-9]{1,2})[月/-]([0-9]{1,2})(?:日)?`)
var visitMonthPattern = regexp.MustCompile(`(?:([0-9]{4})年)?([0-9]{1,2})月`)
var visitWeekdayPattern = regexp.MustCompile(`([日月火水木金土])曜(?:日)?`)
var visitClockPattern = regexp.MustCompile(`(午前|午後)?([0-9]{1,2})(?::([0-9]{2})|時(?:([0-9]{1,2})分|(半))?)`)

func isVisitReferenceQuestion(question string) bool {
	text := normalizeReference(question)
	return visitDatePattern.MatchString(text) || visitMonthPattern.MatchString(text) || visitWeekdayPattern.MatchString(text) ||
		visitClockPattern.MatchString(strings.ReplaceAll(text, "時間", "")) ||
		hasReferenceTerm(text, "訪問", "日程", "予定", "予約", "空き", "空いて", "日時", "何日", "何時", "いつ", "今週", "来週",
			"今日", "明日", "明後日", "昨日", "今月", "来月", "appointment", "available", "booking", "schedule")
}

func visitClockFilter(question string) func(time.Time) bool {
	text := normalizeReference(strings.ReplaceAll(question, "時間", ""))
	if hasReferenceTerm(text, "から", "まで", "より", "以降", "以前", "以後", "前後", "ごろ", "頃", "〜", "~") {
		return nil
	}
	type clock struct{ hour, minute int }
	var clocks []clock
	for _, match := range visitClockPattern.FindAllStringSubmatch(text, -1) {
		hour, _ := strconv.Atoi(match[2])
		if match[1] == "午後" && hour < 12 {
			hour += 12
		}
		if match[1] == "午前" && hour == 12 {
			hour = 0
		}
		minute := -1
		if match[3] != "" || match[4] != "" {
			minute, _ = strconv.Atoi(match[3] + match[4])
		} else if match[5] != "" {
			minute = 30
		}
		clocks = append(clocks, clock{hour, minute})
	}
	if len(clocks) == 0 {
		return nil
	}
	return func(start time.Time) bool {
		for _, target := range clocks {
			if target.hour == start.Hour() && (target.minute < 0 || target.minute == start.Minute()) {
				return true
			}
		}
		return false
	}
}

type referenceDate struct{ year, month, day int }

func parseReferenceDates(matches [][]string) []referenceDate {
	dates := make([]referenceDate, 0, len(matches))
	for _, match := range matches {
		year, _ := strconv.Atoi(match[1])
		month, _ := strconv.Atoi(match[2])
		day := 0
		if len(match) > 3 {
			day, _ = strconv.Atoi(match[3])
		}
		// Use a leap year to allow a yearless February 29. Keep an impossible
		// date as a filter so it does not fall through to unrelated visits.
		if len(match) > 3 {
			value := time.Date(max(year, 2000), time.Month(month), day, 0, 0, 0, 0, referenceJapan)
			if int(value.Month()) != month || value.Day() != day {
				month = -1
			}
		}
		dates = append(dates, referenceDate{year, month, day})
	}
	return dates
}

func (d referenceDate) matches(date time.Time) bool {
	return (d.year == 0 || d.year == date.Year()) && d.month == int(date.Month()) && (d.day == 0 || d.day == date.Day())
}

func (d referenceDate) number() int { return 10000*d.year + 100*d.month + d.day }

func visitDateFilter(question string, now time.Time) func(time.Time) bool {
	text := normalizeReference(question)
	exact := parseReferenceDates(visitDatePattern.FindAllStringSubmatch(text, -1))
	// A full date range can be filtered without guessing. Keep a broad
	// evidence window for open-ended or partially specified ranges.
	if hasReferenceTerm(text, "から", "まで", "以降", "以前", "〜", "～", "~") && len(exact) > 0 {
		if len(exact) != 2 || exact[0].year != exact[1].year || exact[0].month < 1 || exact[1].month < 1 {
			return nil
		}
		first, last := exact[0], exact[1]
		return func(date time.Time) bool {
			if first.year != 0 && date.Year() != first.year {
				return false
			}
			value := 10000*first.year + 100*int(date.Month()) + date.Day()
			if first.number() > last.number() && first.year == 0 {
				return value >= first.number() || value <= last.number()
			}
			return value >= first.number() && value <= last.number()
		}
	}
	if len(exact) == 0 {
		exact = parseReferenceDates(visitMonthPattern.FindAllStringSubmatch(text, -1))
	}

	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, referenceJapan)
	type dayWindow struct{ start, end time.Time }
	var windows []dayWindow
	addDays := func(offset, duration int) {
		windows = append(windows, dayWindow{today.AddDate(0, 0, offset), today.AddDate(0, 0, offset+duration)})
	}
	mondayOffset := -((int(today.Weekday()) + 6) % 7)
	for _, relative := range []struct {
		term             string
		offset, duration int
	}{
		{"明後日", 2, 1}, {"明日", 1, 1}, {"今日", 0, 1}, {"昨日", -1, 1},
		{"今週末", mondayOffset + 5, 2}, {"来週末", mondayOffset + 12, 2},
		{"今週", mondayOffset, 7}, {"来週", mondayOffset + 7, 7},
	} {
		if strings.Contains(text, relative.term) {
			addDays(relative.offset, relative.duration)
			text = strings.ReplaceAll(text, relative.term, "")
		}
	}
	for month, term := range []string{"今月", "来月"} {
		if strings.Contains(text, term) {
			first := time.Date(today.Year(), today.Month()+time.Month(month), 1, 0, 0, 0, 0, referenceJapan)
			windows = append(windows, dayWindow{first, first.AddDate(0, 1, 0)})
		}
	}
	weekdays := make(map[string]bool)
	for _, match := range visitWeekdayPattern.FindAllStringSubmatch(text, -1) {
		weekdays[match[1]] = true
	}
	if len(exact) == 0 && len(windows) == 0 && len(weekdays) == 0 {
		return nil
	}
	return func(date time.Time) bool {
		if len(weekdays) > 0 && !weekdays[referenceWeekdays[date.Weekday()]] {
			return false
		}
		for _, candidate := range exact {
			if candidate.matches(date) {
				return true
			}
		}
		for _, window := range windows {
			if !date.Before(window.start) && date.Before(window.end) {
				return true
			}
		}
		return len(exact) == 0 && len(windows) == 0
	}
}
