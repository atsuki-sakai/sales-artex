// The plan proposes conversational moves. Only the ledger can commit a real visit.
export function isVisitGoal(goal = '') {
  return /訪問|ご?自宅|訪販/.test(goal) && /予約|アポ|日時|日程|約束|確定|獲得|取り付け/.test(goal)
    && !/(?:訪問|アポ|予約)(?:予約|イント)?(?:は|を)?(?:不要|しない|扱わない|行わない)/.test(goal);
}

export function localGoalPlan({goal}, kindOverride = '') {
  const visit = kindOverride ? kindOverride==='visit' : isVisitGoal(goal);
  const rows = visit ? [
    ['opening','名乗りと用件','販売目的を伝え、会話の了承を得る','用件を短く伝える'],
    ['interest','関心を伺う','気になる点が一つ分かる','気になっている点を一つ伺う'],
    ['answer','疑問に答える','尋ねられた点に資料から答える','質問に直接答える'],
    ['invite','訪問を希望するか伺う','商品説明のための訪問希望を聞く','所要時間と訪問費を伝える'],
    ['schedule','訪問日時と場所','希望する空き枠と宛名・住所がそろう','希望枠と訪問先を確認する'],
    ['confirm','訪問予約を確定','復唱に了承があり、予約が記録された','訪問内容を復唱して了承を待つ'],
  ] : [
    ['opening','用件を共有','話を進める了承がある','話してよいか伺う'],
    ['interest','希望を聞く','相手の目的が分かる','関心を具体的に伺う'],
    ['answer','疑問に答える','必要な情報を案内した','商品資料に沿って答える'],
    ['next','次の行動を合意',goal,'相手が希望する次の行動を確認する'],
  ];
  return {kind:visit?'visit':'general',source:'local',steps:rows.map(([id,title,criterion,next])=>({id,title,criterion,next}))};
}

const normalize = t => t.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
function yes(t) {
  const value=t.trim().replace(/\.$/u,'').replace(/[、。，,！!\s]/gu,'');
  return /^(はい|ええ)$|^(はい|ええ)?(それで|その内容で|その日時で|その条件で)?(予約を?|訪問を?)?(お願いします|お願い致します|お願いいたします)$|^(はい|ええ)?(それで|その内容で|その日時で|その条件で)?(予約|訪問)を?してください$|^(はい|ええ)?(それで|その内容で|その日時で|その条件で)大丈夫です$/u.test(value);
}
const backchannel = t => /^(?:はい|ええ|うん|なるほど|そうですね)+$/.test(normalize(t));
const refusalPhrase = /(?:訪問|営業|案内|連絡|浄水器)(?:は|も|を)?(?:お?断り|結構(?:です|ですので|$)|不要|いりません|要りません|希望しません)|(?:今回は)?お断り(?:します|です|$)|^(?:結構です|いりません|要りません)[。！!]?$/;
function declined(text) {
  if (/と(?:は|も)言って|という(?:意味|わけ)|わけ(?:では|じゃ)|と(?:したら|仮定)|[?？]|でしょうか/.test(text)) return false;
  return refusalPhrase.test(text);
}
const hold = /(?:家族|妻|夫).{0,8}(?:相談|聞いて)|検討します|考えさせて|保留|今は(?:難しい|忙しい)/;
const pause = /^(?:はい[、,]?)?(?:ちょっと|少し|いったん|一旦)?(?:待って|待ってください|黙って|止めて)[。！!]?$/;
const interested = /(?:訪問|来て|来てもら|実物|自宅で|説明に来|見に来).*(?:ほしい|欲しい|お願い|希望|聞きたい|見たい|もらい|ください)|訪問して|来てほしい|訪問を希望/;
const jst = new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'long',day:'numeric',weekday:'short',hour:'numeric',minute:'2-digit',hourCycle:'h23'});
const slotText = slot => jst.format(new Date(slot.start));
export function availableGoalSlots(slots) {
  const now=Date.now();
  return slots.filter(slot=>Date.parse(slot.start)>now).slice(0,100);
}
const cleanField = s => s?.trim().replace(/(?:です|でお願いします)[。！!]?$/,'').replace(/[。！!]$/,'').trim() || '';

function localSelection(slots, text) {
  const normalized = text.normalize('NFKC');
  if (/多分|たぶん|かも|無理|難し|以外|やめ|取れない|空いてますか|でしょうか|[?？]/.test(text)) return;
  const index = normalized.match(/(?:^|[\s、。])(?:第)?([1-9])(?:番|つ目)/);
  if (index) return slots[Number(index[1])-1];
  const day = normalized.match(/(\d{1,2})月(\d{1,2})日/);
  const weekday = normalized.match(/([日月火水木金土])曜/);
  const hour = normalized.match(/(\d{1,2})時/);
  const period = normalized.match(/午前|午後/);
  if (!day && !weekday && !hour && !period) return;
  const choices = slots.filter(slot => {
    const d = new Date(new Date(slot.start).getTime()+9*3600_000);
    return (!day || (d.getUTCMonth()+1 === +day[1] && d.getUTCDate() === +day[2])) &&
      (!weekday || '日月火水木金土'[d.getUTCDay()] === weekday[1]) &&
      (!period || (d.getUTCHours()<12) === (period[0]==='午前')) &&
      (!hour || d.getUTCHours() === +hour[1]+(period?.[0]==='午後' && +hour[1]<12 ? 12:0));
  });
  if (choices.length===1) return choices[0];
}

const customerQuestion = /[?？]|ですか|ますか|いくら|教えて/;
const priceTopics = [
  [/交換|フィルター/, /交換(?:フィルター)?(?:費|代|は|料金)|フィルター(?:代|費|は)/],
  [/設置|工事/, /設置費|工事費/],
  [/本体|^(?:はい[、,]?)?(?:でも)?(?:いくら|(?:商品(?:の)?)?(?:価格|料金|値段|費用)(?:は|を))/, /本体(?:価格|は)/],
];

function localProductAnswer(product, visit, text) {
  const facts=product.split(/[。\n、]/);
  const priceQuestion=/いくら|価格|料金|費用|[費代]|値段|有料|無料/.test(text);
  if (priceQuestion && /(?:訪問|出張)(?:の)?(?:費|料|代)|(?:訪問|出張)(?:は|に).*(?:いくら|有料|無料|費用)/.test(text)) {
    if (visit.fee?.trim()) return '訪問費は'+visit.fee+'です。';
  } else if (/交換/.test(text) && /目安|時期|周期|頻度|いつ|何[かヶケ箇]?[年月]|どのくらい|どれくらい/.test(text) && !priceQuestion) {
    const fact=facts.find(part=>/交換(?:の)?(?:目安|時期|周期|頻度)/.test(part));
    if (fact) return fact.trim()+'。';
  } else if (priceQuestion) {
    const topic=priceTopics.find(([question])=>question.test(text));
    const fact=topic && facts.find(part=>topic[1].test(part) && part.includes('円'));
    if (fact) return fact.trim()+'。';
  }
  return 'その点は、登録された商品資料では確認できません。';
}

function visitCandidate(candidate, selected, text, previous) {
  const updated = {...candidate};
  if (selected) updated.slotId = selected.id;
  else if (/無理|都合が悪|キャンセル|変更|訂正/.test(text)) updated.slotId = '';

  const name = text.match(/(?:お?名前|宛名|氏名)[は：:\s]*([^、。,\n]+)/);
  const address = text.match(/(?:住所|訪問先)[は：:\s]*([^、。,\n]+)/);
  if (name) updated.name = cleanField(name[1]);
  if (address) updated.address = cleanField(address[1]);
  if (!name && !address) {
    if (/お名前を/.test(previous)) updated.name = cleanField(text);
    if (/ご住所を/.test(previous)) updated.address = cleanField(text);
  }
  return updated;
}

function scheduleMove(candidate, slots, area, result) {
  let reply;
  if (!candidate.slotId) {
    const choices = slots.slice(0,3).map((slot,i) => (i+1)+'番、'+slotText(slot));
    reply = choices.length ? 'ご案内できる枠は'+choices.join('、')+'です。どちらがよろしいですか。' : '現在ご案内できる訪問枠がありません。';
  } else if (!candidate.address) {
    reply = '訪問先のご住所を町名・番地まで教えていただけますか。';
  } else if (area && !area.split(/[、,・／/\n]/).some(a => a.trim() && candidate.address.includes(a.trim()))) {
    reply = '今回の訪問地域は'+area+'です。この地域内のご住所をお願いします。';
    return {...result('schedule',reply,reply),...candidate,address:''};
  } else if (!candidate.name) {
    reply = 'お宛名にするお名前を教えていただけますか。';
  } else {
    reply = '訪問内容を確認します。';
    return {...result('confirm',reply,reply,'prepare'),...candidate};
  }
  return {...result('schedule',reply,reply),...candidate};
}

function localMove({product,plan,visit,stepId,slots,candidate}, text, previous, fallback) {
  const result = (id,next,reply,action='continue') => ({...candidate,stepId:plan.steps.some(s=>s.id===id)?id:stepId,action,next,reply});
  if (declined(text)) return result(stepId,'案内を終了','承知しました。お時間をいただき、ありがとうございました。','decline');
  if (hold.test(text)) return result(stepId,'ご本人の判断を待つ','承知しました。ご家族でゆっくりご検討ください。','hold');
  if (plan.kind!=='visit' || !visit) {
    let nextStep='interest';
    if (fallback?.method?.includes('次の')) nextStep='next';
    else if (/料金|費用|価格|いくら/.test(text)) nextStep='answer';
    return result(nextStep,fallback?.action || '次に必要なことを一つ尋ねる',fallback?.example || 'どんな点が気になりますか。');
  }
  if (customerQuestion.test(text) || /交換費|フィルター代/.test(text)) {
    return result('answer','尋ねられた点に答えて発言を待つ',localProductAnswer(product,visit,text));
  }

  const selected = localSelection(slots,text);
  const scheduling = stepId==='schedule' || stepId==='confirm' || interested.test(text) || selected ||
    (stepId==='invite' && yes(text) && /訪問/.test(previous));
  if (scheduling) return scheduleMove(visitCandidate(candidate,selected,text,previous),slots,visit.area,result);
  if (stepId==='opening') return result('interest','気になる点を一つ伺う','浄水器でいちばん気になるのは、どんな点ですか。');
  return result('invite','商品説明の訪問を希望するか伺う',visit.purpose+'での訪問は'+visit.duration+'、訪問費は'+visit.fee+'です。ご自宅での説明をご希望ですか。');
}

async function api(path, body, signal) {
  const resp = await fetch(path,body===null?{signal}:{method:'POST',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if (!resp.ok) {
    const err = new Error((await resp.text()).trim() || '通信に失敗しました');
    err.status=resp.status;
    throw err;
  }
  return resp.status===204?null:resp.json();
}

// A consent must follow the complete, audible question for this exact proposal.
// Captions received while muted, interruptions and later questions break the sequence.
export function heardConfirmation(fragments, issuedAfter, customerStart, recap) {
  const after = fragments.filter(f=>f.start>=issuedAfter && f.start<customerStart).sort((a,b)=>a.start-b.start);
  let said='';
  for (const f of after) {
    if (f.role==='user' || f.playbackSuppressed || f.inaudible || f.end>customerStart) said='';
    else said+=f.text;
  }
  const speechKey=value=>value.normalize('NFKC').replace(/[、。,!！?？「」\s]/gu,'');
  return speechKey(said).endsWith(speechKey(recap))?said:'';
}

export class GoalFlow {
  constructor({brief,workflow,demo,useLuna=true,render,speak,request=api,clock=()=>0}) {
    this.brief=brief;
    this.plan=workflow.plan;
    this.visit=workflow.visit;
    this.slots=workflow.slots || [];
    this.practice=demo || workflow.practice===true;
    this.demo=demo;
    this.useLuna=useLuna;
    this.render=render;
    this.speak=speak;
    this.request=request;
    this.clock=clock;
    this.callId=crypto.randomUUID();
    this.revision=0;
    this.candidate={slotId:'',address:'',name:''};
    this.state={stepId:this.plan.steps[0].id,evidence:'',next:this.plan.steps[0].next,bookingStatus:this.plan.kind==='visit'?'未予約':'対象外'};
    this.render(this.state);
  }

  publish(fields) {
    if (this.closed) return;
    this.state={...this.state,...fields};
    this.render(this.state);
  }

  inputChanged() {
    this.revision++;
    this.controller?.abort();
    if (this.preparing!=null) this.invalidate(this.preparing);
    if (this.committing && this.pending) this.invalidate(this.pending.revision);
  }

  invalidate(revision) {
    if (!this.practice) void this.request('/api/visits/invalidate',{callId:this.callId,revision}).catch(()=>{});
  }

  close() {
    this.closed=true;
    this.controller?.abort();
    if (this.pending && !this.committing) this.invalidate(this.pending.revision);
    if (this.preparing!=null) this.invalidate(this.preparing);
  }

  opening() {
    if (this.plan.kind!=='visit' || !this.visit) return '';
    return this.visit.company+'の'+(this.visit.agent.includes('AI')?this.visit.agent:'AI営業担当の'+this.visit.agent)+'です。'+this.visit.purpose+'のため、ご自宅での商品案内についてお話ししてもよろしいですか。';
  }

  productAnswerStep(text) {
    if (this.pending || this.terminal || this.onHold || this.plan.kind!=='visit') return;
    if (!/価格|料金|費用|いくら|フィルター|性能|交換|他社との違い/.test(text) ||
      /訪問|日程|日時|予約|お断り|保留|住所|名前|希望します|お願いします/.test(text)) return;
    return this.plan.steps.find(step=>/質問|疑問|懸念|疑問解消|不安|費用の説明/.test(step.title));
  }

  async turn({turns,fragments,last,previous='',fallback}) {
    if (this.closed || this.terminal || this.committing || !last.text.trim()) return;
    const revision=this.revision;
    const text=last.text.trim();
    const awaiting=this.pending;
    if (awaiting) {
      const isConsent=yes(text);
      const heard=heardConfirmation(fragments,awaiting.after,last.start,awaiting.recap);
      if (heard && isConsent) return this.confirm(awaiting,text,heard);
      this.invalidate(awaiting.revision);
      this.pending=null;
      this.publish({bookingStatus:'未予約'});
      if (isConsent) {
        this.publish({next:'最終確認を最初から読み直す',evidence:text});
        return this.prepare(revision);
      }
    }
    if (pause.test(text)) {
      this.publish({next:'相手が話し終わるまで待つ',evidence:text});
      return;
    }
    const resumeRequested=/(?:再開|話を続け|訪問をお願い|訪問して|予約したい|来てほしい)/.test(text);
    const heldQuestion=this.onHold && !resumeRequested && customerQuestion.test(text);
    if (this.onHold && !resumeRequested && !heldQuestion && !declined(text)) {
      this.publish({evidence:text,next:'本人が再開を希望するまで保留'});
      return;
    }
    if (backchannel(text) && !/[?？]|ですか|ますか|でしょうか|ください[。.]?$/.test(previous)) return;
    const payload={product:this.brief.product,goal:this.brief.goal,target:this.brief.target,visit:this.visit,plan:this.plan,
      stepId:this.state.stepId,candidate:this.candidate,slots:this.slots,revision,
      turns:turns.filter(t=>!t.playbackSuppressed).slice(-24).map(({role,text})=>({role,text:text.slice(-1600)}))};
    const local=()=>localMove(payload,text,previous,fallback);
    const useLocal=this.demo || !this.useLuna || declined(text) || hold.test(text);
    const move=useLocal ? local() : await this.inferMove(payload,local);
    if (!this.isCurrent(revision)) return;
    return this.applyMove(move,text,revision,heldQuestion);
  }

  isCurrent(revision) {
    return !this.closed && this.revision===revision;
  }

  async inferMove(payload,local) {
    const controller=new AbortController();
    this.controller=controller;
    try {
      const move=await this.request('/api/goal/advance',payload,controller.signal);
      if (this.isCurrent(payload.revision) && this.state.analysis) this.publish({analysis:''});
      return move;
    } catch {
      if (!this.isCurrent(payload.revision)) return;
      this.publish({analysis:'Lunaの進行判断を取得できず、端末で判定'});
      const move=local();
      if (move.action==='prepare' && !this.practice) {
        const reply='予約の確認処理が利用できません。ご希望を伺うところまで承ります。';
        return {...move,action:'continue',reply,next:reply};
      }
      return move;
    }
  }

  applyMove(move,text,revision,heldQuestion) {
    if (move.action==='prepare' && !this.practice && !this.useLuna) {
      this.publish({evidence:text,next:'本番の訪問条件を検証するにはLunaの設定が必要です。',bookingStatus:'未確定'});
      return;
    }
    if (heldQuestion && move.action!=='decline') {
      this.publish({evidence:text,next:'質問に答え、訪問は引き続き保留する'});
      if (move.reply) this.speak(move.reply,'guidance','質問にのみ答える。訪問は保留。',move.reply);
      return;
    }
    if (this.plan.steps.some(s=>s.id===move.stepId)) this.publish({stepId:move.stepId});
    this.candidate={slotId:move.slotId||'',address:move.address||'',name:move.name||''};
    this.publish({evidence:text,next:move.next});
    if (move.action==='decline') {
      this.terminal=true;
      this.publish({bookingStatus:'辞退'});
    } else if (move.action==='hold') {
      this.publish({bookingStatus:'保留'});
      this.onHold=true;
    } else if (this.onHold) {
      this.onHold=false;
      this.publish({bookingStatus:this.plan.kind==='visit'?'未予約':'対象外'});
    }
    if (move.action==='prepare' && this.plan.kind==='visit' && this.visit) return this.prepare(revision);
    if (move.reply || move.next) this.speak(move.reply || move.next,move.action==='decline' || move.action==='hold'?move.action:'guidance',move.next,move.reply);
  }

  async prepare(revision) {
    const c=this.candidate;
    const slot=this.slots.find(s=>s.id===c.slotId);
    if (!slot || !c.name || !c.address) return;
    const {purpose,duration,fee}=this.visit;
    let offer;
    this.preparing=revision;
    try {
      offer=this.practice?{recap:c.name+'様、'+slotText(slot)+'に'+c.address+'へ、'+purpose+'で伺います。所要時間は'+duration+'、訪問費は'+fee+'です。この内容で予約してよろしいですか。'}:
        await this.request('/api/visits/prepare',{callId:this.callId,revision,...c,purpose,duration,fee});
    } catch (error) {
      if (this.isCurrent(revision)) await this.failedBooking(error, revision);
      return;
    } finally {if (this.preparing===revision) this.preparing=null;}
    if (!this.isCurrent(revision)) {this.invalidate(revision);return;}
    this.pending={...offer,revision,after:this.clock()};
    this.publish({bookingStatus:'最終確認待ち',next:offer.recap});
    this.speak(offer.recap,'recap');
  }

  async failedBooking(error, revision) {
    const unavailable=error.status===409 || error.status===410;
    if (unavailable) {
      this.candidate={...this.candidate,slotId:''};
      let slots;
      try {slots=availableGoalSlots((await this.request('/api/visits',null)).slots);} catch {slots=[];}
      if (revision!==undefined && !this.isCurrent(revision)) return;
      this.slots=slots;
    }
    const msg=unavailable?'ご希望の枠は確保できませんでした。別の日時を確認します。':'予約に必要な情報を確認できませんでした。予約は未確定です。';
    this.publish({bookingStatus:'未確定',next:msg});
    if (!this.closed) this.speak(msg,'result');
  }

  async saveConfirmedVisit(offer,consent,heardRecap) {
    const body={callId:this.callId,revision:offer.revision,token:offer.token,consent,heardRecap};
    const {slotId,name,address}=this.candidate;
    const matches=record=>record?.id && record.slotId===slotId && record.name===name && record.address===address;
    try {
      const saved=await this.request('/api/visits/confirm',body);
      if (matches(saved)) return true;
    } catch (error) {
      if (error.status && error.status<500) {
        await this.failedBooking(error);
        return false;
      }
    }

    // The write may have succeeded. Look up the same receipt before announcing the result.
    try {
      const saved=await this.request('/api/visits/receipt?token='+encodeURIComponent(offer.token),null);
      if (matches(saved)) return true;
    } catch (error) {
      if (error.status===404) {
        await this.failedBooking(error);
        return false;
      }
    }
    this.terminal=true;
    const msg='予約の登録結果を確認できません。担当者が予約台帳を確認します。';
    this.publish({bookingStatus:'結果照合が必要',next:msg});
    if (!this.closed) this.speak(msg,'result');
    return false;
  }

  async confirm(offer,consent,heardRecap) {
    this.committing=true;
    const slot=this.slots.find(s=>s.id===this.candidate.slotId);
    try {
      if (!this.practice && !await this.saveConfirmedVisit(offer,consent,heardRecap)) return;
      this.terminal=true;
      const msg=this.practice?slotText(slot)+'の練習予約が成立しました。実際の訪問はありません。':slotText(slot)+'の訪問予約を承りました。ありがとうございます。';
      this.publish({bookingStatus:this.practice?'練習で確定':'予約確定',evidence:consent,next:msg});
      if (!this.closed) this.speak(msg,'result');
    } finally {this.committing=false;this.pending=null;}
  }
}
