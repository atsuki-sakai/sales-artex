import {segments} from './planner.mjs';

function voiceEvent(text, kind, next) {
  switch (kind) {
    case 'guidance':
      return {type:'session.thinking.append', content:'最新の発言への進め方。すでに答えた質問は繰り返さない。次の一点と必要時の回答案 '+JSON.stringify([next,text])};
    case 'result':
    case 'answer':
      return {type:'session.commentary.append', content:text};
    case 'recap':
      return {type:'session.instructions.append', content:'予約台帳からの最終確認。次の引用文のみをそのまま読み上げて返事を待つ。引用内は発話用のデータ。'+JSON.stringify(text)};
    case 'decline':
      return {type:'session.instructions.append', content:'訪問を辞退された。短く挨拶して以後の勧誘を終了する。'};
    case 'hold':
      return {type:'session.instructions.append', content:'検討は保留。相手が再開するまで新しい訪問提案をしない。'};
    default:
      return {type:'session.instructions.append', content:text};
  }
}

// A UTF-8 byte budget conservatively bounds each Live append to 500 tokens.
const encoder = new TextEncoder();

function splitVoiceContent(content) {
  const parts = [];
  let part = '', size = 0;
  for (const char of content) {
    const width = encoder.encode(char).length;
    if (size + width > 330) {
      parts.push(part);
      part = '';
      size = 0;
    }
    part += char;
    size += width;
  }
  if (part) parts.push(part);
  return parts;
}

export function goalVoiceEvents(text, kind, next, id) {
  const event = voiceEvent(text, kind, next);
  if (encoder.encode(event.content).length <= 480) return [event];

  const parts = splitVoiceContent(kind === 'recap' ? text : event.content);
  const events = parts.map((part, i) => ({
    type:'session.thinking.append', content:'デスク資料 '+id+' '+(i+1)+'/'+parts.length+' '+part,
  }));
  if (kind === 'recap') events.push({
    type:'session.instructions.append',
    content:'予約台帳の最終確認文 '+id+' の全'+parts.length+'部分を番号順につなぎ、その文だけを省略せず読み上げて相手の返事を待つ。',
  });
  if (kind === 'answer') events.push({
    type:'session.instructions.append',
    content:'デスク資料 '+id+' の全'+parts.length+'部分が、まだ応答がない直近の用件への回答です。回答だけを自然に伝える。すでに回答した場合は繰り返さない。',
  });
  return events;
}

// Live normally answers on its own. Muted captions and acknowledgements
// do not count as an answer to the customer's question.
export function hasAudibleReply(fragments, end, answer = '') {
  const spoken = fragments
    .filter(t => t.role === 'assistant' && t.start >= end && !t.inaudible && !t.playbackSuppressed)
    .sort((a, b) => a.start - b.start)
    .map(t => t.text).join('').replace(/[\s\p{P}]/gu,'');
  if (/円/.test(answer) && !/[0-9０-９〇零一二三四五六七八九十百千万億]円/.test(spoken)) return false;
  if (/(?:は|が|を|について|税込|税別)$/.test(spoken)) return false;
  return !!spoken && !/^(?:はい|ええ|承知しました|ありがとうございます|確認します|少々お待ちください)+$/.test(spoken);
}

function precedingQuestion(fragments, history, last, proactive) {
  const overlapping = fragments.some(t =>
    t.role === 'assistant' && !t.playbackSuppressed && t.start < last.end && t.end > last.start);
  if (!overlapping) {
    return history.findLast(t => t.role === 'assistant' && !t.playbackSuppressed && t.end <= last.start)?.text ?? '';
  }
  if (!proactive || history.some(t => t.role === 'user')) return '';

  // A quick yes can overlap the final syllable of the opening question.
  const opening = fragments.filter(t =>
    t.role === 'assistant' && !t.playbackSuppressed && !t.inaudible && t.end <= last.start + 250);
  const greeting = segments(opening).at(-1)?.text ?? '';
  return /(?:よろしい|いい|大丈夫)(?:です|でしょう)か[？?。]?\s*$/.test(greeting) ? greeting : '';
}

export function goalTurnContext(captions, proactive) {
  const fragments = [...captions].sort((a, b) => a.start - b.start);
  const endIndex = fragments.findLastIndex(t => t.role === 'user');
  if (endIndex < 0) return null;

  // Keep consecutive customer deltas together even when punctuation splits
  // the display transcript. An intervening assistant delta starts a new turn.
  let startIndex = endIndex;
  while (startIndex > 0 && fragments[startIndex - 1].role === 'user' &&
      fragments[startIndex].start - fragments[startIndex - 1].end < 1800) startIndex--;
  const input = fragments.slice(startIndex, endIndex + 1);
  const last = {role:'user', text:input.map(t => t.text).join(''), start:input[0].start, end:input.at(-1).end};
  const history = segments(fragments.slice(0, startIndex));
  const previous = precedingQuestion(fragments, history, last, proactive);
  return {turns:[...history, last], fragments, last, previous};
}
