package openai

import "encoding/json"

type schema = map[string]any

func objectSchema(properties schema, required ...string) schema {
	return schema{"type": "object", "properties": properties, "required": required, "additionalProperties": false}
}

func structuredText(name string, format schema) schema {
	return schema{"format": schema{"type": "json_schema", "name": name, "strict": true, "schema": format}}
}

func responseRequest(model string, input AdviceInput) map[string]any {
	facts, _ := json.Marshal(input)
	format := objectSchema(schema{"action": schema{"type": "string", "enum": adviceActions}}, "action")
	return map[string]any{
		"model": model, "store": false, "instructions": expertInstructions, "input": string(facts),
		"text": structuredText("sales_advice", format), "max_output_tokens": 192,
	}
}

func responseAction(d *json.Decoder) (string, error) {
	var advice struct{ Action string }
	_, err := decodeResponseOutput(d, &advice)
	return advice.Action, err
}

func decodeResponseOutput[T any](d *json.Decoder, dst *T) (bool, error) {
	var result struct {
		Status string
		Output []struct {
			Type    string
			Content []struct{ Type, Text string }
		}
	}
	if err := d.Decode(&result); err != nil {
		return false, err
	}
	if result.Status != "completed" {
		return false, nil
	}
	for _, item := range result.Output {
		if item.Type != "message" {
			continue
		}
		for _, part := range item.Content {
			var value T
			if part.Type == "output_text" && json.Unmarshal([]byte(part.Text), &value) == nil {
				*dst = value
				return true, nil
			}
		}
	}
	return false, nil
}
