package desk

import (
	"net/http"

	"sales-artex/internal/openai"
)

func (h handler) lunaKey(w http.ResponseWriter) (string, bool) {
	cfg, ok := h.loadSettings(w)
	if !ok {
		return "", false
	}
	if cfg.APIKey == "" || cfg.ExpertModel != openai.LunaModel {
		http.Error(w, "Lunaの計画生成には OPENAI_API_KEY と SALES_EXPERT_MODEL=gpt-6-luna を設定してください", http.StatusServiceUnavailable)
		return "", false
	}
	return cfg.APIKey, true
}

func (h handler) goalPlan(w http.ResponseWriter, r *http.Request) {
	var input openai.GoalBrief
	if !decodeRequest(w, r, 24<<10, &input) || !validBrief(input.Product, input.Goal, input.Target) || !input.Visit.Valid() {
		http.Error(w, "商材・目的・訪問設定を確認してください", http.StatusBadRequest)
		return
	}
	key, ok := h.lunaKey(w)
	if !ok {
		return
	}
	plan, err := h.client.MakeGoalPlan(r.Context(), key, input)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, http.StatusOK, plan)
}

func (h handler) goalAdvance(w http.ResponseWriter, r *http.Request) {
	var input openai.GoalProgress
	if !decodeRequest(w, r, 384<<10, &input) || !validBrief(input.Product, input.Goal, input.Target) || !input.Valid() {
		http.Error(w, "商談計画・直近の発言・訪問候補を確認してください", http.StatusBadRequest)
		return
	}
	key, ok := h.lunaKey(w)
	if !ok {
		return
	}
	move, err := h.client.AdvanceGoal(r.Context(), key, input)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, http.StatusOK, move)
}
