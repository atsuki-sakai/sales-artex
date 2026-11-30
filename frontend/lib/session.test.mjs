import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesk, expertInput, initialView, playbackMode} from './session.mjs';
import {goalTurnContext} from './live-goal.mjs';
import {ReplyLatency} from './latency.mjs';
import {segments} from './planner.mjs';

test('再生を抑えた間のAI字幕は別区間に残し、専門分析の対話履歴から除く', () => {
  const turns = segments([
    {role:'assistant',start:100,end:130,text:'商品A'},
    {role:'assistant',start:130,end:155,text:'承知',playbackSuppressed:true},
    {role:'assistant',start:155,end:180,text:'しました',playbackSuppressed:true},
    {role:'user',start:140,end:190,text:'少し待って'},
    {role:'assistant',start:190,end:220,text:'商品B'},
    {role:'user',start:2300,end:2450,text:'違いを知りたい'},
  ]);
  const ai = turns.filter(t=>t.role === 'assistant');
  assert.deepEqual(ai.map(t=>[t.text,!!t.playbackSuppressed]),[['商品A',false],['承知しました',true],['商品B',false]]);
  const advice = expertInput({}, turns, turns.at(-1), {kind:'clarify'});
  assert.equal(advice.transcript,'営業：商品A\n顧客：少し待って\n営業：商品B\n顧客：違いを知りたい');
});

test('終了時は次の営業提案を消し、顧客が実際に伝えた希望と字幕を残す', t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({configured:false}));
  globalThis.window = new EventTarget();
  let view = {...initialView};
  const desk = createDesk(update => {view = {...view,...update};}, {current:null});
  t.after(() => { desk.dispose(); delete globalThis.window; });
  desk.startDemo('登録済みの商材','デモの日程相談','',false);
  desk.sendDemo('デモをお願いします');
  assert.match(view.action,/候補日/);
  desk.stop();
  assert.equal(view.mode,'idle');
  assert.equal(view.action,'会話は終了しました。');
  assert.deepEqual(view.advisors,[['直近の顧客発言','デモをお願いします']]);
  assert.ok(view.turns.some(turn => turn.text === 'デモをお願いします'));
});

test('プレーヤーで消音・停止した間の待ち時間を破棄し、再生後の新しい応答を測る', () => {
  const silent = new Float32Array(128);
  const voice = Float32Array.from(silent, (_, i) => 0.15 * Math.sin(i / 5));
  for (const manual of [{muted:true}, {paused:true}, {volume:0}]) {
    const meter = new ReplyLatency();
    const session = {ready:true, control:{listening:false}, interruption:{suppressed:false}, playbackTrack:{enabled:true}};
    const playing = {muted:false, paused:false, volume:1};
    const values = [];
    let now = 0;
    function sample(count, mic, remote, player = playing) {
      for (let i = 0; i < count; i++, now += 20) {
        const delay = meter.observe(mic, remote, now, playbackMode(session,player));
        if (delay !== null) values.push(delay);
      }
    }
    sample(20, voice, silent);
    sample(5, silent, silent);
    session.interruption.suppressed = true;
    session.playbackTrack.enabled = false;
    sample(20, silent, voice, {...playing,...manual});
    session.interruption.suppressed = false;
    session.playbackTrack.enabled = true;
    sample(20, silent, voice);
    assert.deepEqual(values, []);
    sample(12, silent, silent);
    sample(20, voice, silent);
    sample(9, silent, silent);
    sample(16, silent, voice);
    assert.deepEqual(values, [200]);
  }
});

test('商談の直近発話は字幕の到着順によらずまとめ、1800ms以上の間で区切る', () => {
  const question = {role:'assistant', start:0, end:100, text:'ご質問はありますか？'};
  const first = {role:'user', start:200, end:400, text:'はい。'};
  const second = {role:'user', start:2199, end:2400, text:'費用は？'};
  const captions = [second, question, first];
  const turn = goalTurnContext(captions, false);
  assert.deepEqual(turn.last, {role:'user', start:200, end:2400, text:'はい。費用は？'});
  assert.equal(turn.previous, question.text);
  assert.deepEqual(captions, [second, question, first]);
  assert.deepEqual(goalTurnContext([first, {...second, start:2200}], false).turns.map(t => t.text), ['はい。', '費用は？']);
  assert.equal(goalTurnContext([question], true), null);
});

test('顧客の第一声と重なった冒頭の確認は、聞こえた語尾が250ms以内なら直前の質問に含める', () => {
  const opening = {role:'assistant', start:0, end:1250, text:'いまお話ししてもよろしいですか？'};
  const yes = {role:'user', start:1000, end:1500, text:'はい'};
  assert.equal(goalTurnContext([opening, yes], true).previous, opening.text);
  assert.equal(goalTurnContext([opening, yes], false).previous, '');
  assert.equal(goalTurnContext([{...opening, end:1251}, yes], true).previous, '');
  assert.equal(goalTurnContext([{...opening, inaudible:true}, yes], true).previous, '');
  assert.equal(goalTurnContext([{...opening, playbackSuppressed:true}, yes], true).previous, '');
});

test('長い訪問条件はLiveのイベント上限内で順番に渡し、復唱を一度だけ指示する', async () => {
  const {goalVoiceEvents}=await import('./session.mjs');
  const recap='訪問先は'+('区町1-2号棟'.repeat(60))+'です。訪問を予約してよろしいですか？';
  const events=goalVoiceEvents(recap,'recap','','abc');
  const pieces=events.filter(e=>e.type==='session.thinking.append');
  assert.ok(pieces.length>=2);
  assert.equal(pieces.map(e=>e.content.replace(/^デスク資料 abc \d+\/\d+ /,'')).join(''),recap);
  assert.equal(events.at(-1).type,'session.instructions.append');
  assert.ok(events.every(e=>Buffer.byteLength(e.content)<=480));
});

test('価格が消音され語尾だけ再生された発言を回答済みとして扱わない', async () => {
  const {hasAudibleReply,goalVoiceEvents}=await import('./session.mjs');
  const answer='本体価格は税込198,000円です。';
  const fragments=[
    {role:'assistant',start:810,end:1040,text:'本体価格は',playbackSuppressed:true},
    {role:'assistant',start:1040,end:1240,text:'税込19万8千円',inaudible:true},
    {role:'assistant',start:1240,end:1440,text:'です。'},
  ];
  assert.equal(hasAudibleReply(fragments,800,answer),false);
  assert.equal(hasAudibleReply([{role:'assistant',start:810,text:'本体価格は'}],800),false);
  fragments.push({role:'assistant',start:1450,text:'税込十九万八千円です。'});
  assert.equal(hasAudibleReply(fragments,800,answer),true);
  assert.deepEqual(goalVoiceEvents(answer,'answer','','abc'),[{type:'session.commentary.append',content:answer}]);
});

test('音声接続中に届いた計画は同じ開始操作の最初の顧客発言まで採用する', async t=>{
  const {localGoalPlan}=await import('./goal-flow.mjs');
  const brief={product:'浄水器',goal:'訪問アポイントの獲得',target:''};
  const plan=localGoalPlan(brief);
  const workflow={plan,visit:null,slots:[],practice:true};
  const generated={...plan,source:'luna',steps:plan.steps.map((s,i)=>({...s,id:'s'+i}))};
  const win=Object.getOwnPropertyDescriptor(globalThis,'window');
  const nav=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'window',{configurable:true,value:new EventTarget()});
  let failPermission;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{
    getUserMedia:()=>new Promise((_,reject)=>{failPermission=reject;}),
  }}});
  t.mock.method(globalThis,'fetch',async()=>Response.json({configured:true}));
  const view={};
  const desk=createDesk(fields=>Object.assign(view,fields),{current:null});
  try {
    const starting=desk.startLive(brief.product,brief.goal,'',true,'',workflow);
    assert.equal(desk.applyOpeningPlan({...workflow},generated),false);
    assert.equal(desk.applyOpeningPlan(workflow,{...generated,kind:'general'}),false);
    assert.equal(desk.applyOpeningPlan(workflow,generated),true);
    assert.equal(view.goalProgress.stepId,'s0');
    desk.stop();
    assert.equal(desk.applyOpeningPlan(workflow,generated),false);
    failPermission(new Error('テスト終了'));
    await starting;
  } finally {
    desk.dispose();
    if (win) Object.defineProperty(globalThis,'window',win); else delete globalThis.window;
    if (nav) Object.defineProperty(globalThis,'navigator',nav); else delete globalThis.navigator;
  }
});

async function practiceCall(t) {
  const {localGoalPlan}=await import('./goal-flow.mjs');
  let desk;
  t.after(()=>desk?.dispose());
  const install=(key,value)=>{
    const saved=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>saved?Object.defineProperty(globalThis,key,saved):delete globalThis[key]);
  };
  let now=0;
  t.mock.method(performance,'now',()=>now);
  t.mock.timers.enable({apis:['setTimeout','setInterval']});
  const tick=ms=>{now+=ms;t.mock.timers.tick(ms);};
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const track=()=>Object.assign(new EventTarget(),{enabled:true,readyState:'live',muted:false,clone:track,stop(){}});
  install('window',new EventTarget());
  install('requestAnimationFrame',()=>1);
  install('cancelAnimationFrame',()=>{});
  install('MediaStream',class { constructor(tracks) {this.tracks=tracks;} getAudioTracks() {return this.tracks;} });
  install('navigator',{mediaDevices:{getUserMedia:async()=>({getAudioTracks:()=>[track()],getTracks:()=>[]})}});
  const sent=[];
  let channel;
  install('RTCPeerConnection',class extends EventTarget{
    iceGatheringState='complete';
    addTrack(){return {};}
    createDataChannel(){channel={readyState:'open',send:data=>sent.push(JSON.parse(data)),close(){}};return channel;}
    async createOffer(){return {type:'offer',sdp:'v=0'};}
    async setLocalDescription(d){this.localDescription=d;}
    async setRemoteDescription(){this.ontrack({track:track()});channel.onmessage({data:'{"type":"session.started"}'});}
    close(){}
  });
  const brief={product:'本体価格は税込198,000円。',goal:'浄水器の訪問アポイント',target:''};
  const plan=localGoalPlan(brief);
  const move={stepId:'answer',action:'continue',next:'価格を伝える',reply:'本体価格は税込198,000円です。'};
  t.mock.method(globalThis,'fetch',async path=>Response.json(path==='/api/config'?{configured:true,expert:'gpt-6-luna'}:
    path==='/api/goal/advance'?move:{transport:{sdp:'v=0'}}));
  const player=Object.assign(new EventTarget(),{paused:false,muted:false,volume:1,play:async()=>{}});
  desk=createDesk(()=>{},{current:player});
  await flush();
  await desk.startLive(brief.product,brief.goal,'',true,'',{plan,slots:[],visit:null,practice:true});
  const event = value => channel.onmessage({data:JSON.stringify(value)});
  const caption=(user,start,text)=> {
    const id=crypto.randomUUID();
    event({event_id:id,type:user?'session.input_transcript.delta':'session.output_transcript.delta',
      start_ms:start,end_ms:start+200,delta:text});
    return id;
  };
  return {desk, player, sent, tick, flush, caption, event, move};
}

test('待機中の説明で再び割り込みを作らず、次の用件への応答を最初から再生する', async t => {
  const {player, sent, tick, caption, event} = await practiceCall(t);
  const speaker = player.srcObject.getAudioTracks()[0];
  function decide(id, choice) {
    event({type:'decision.event', source_event_type:'session.input_transcript.delta', source_event_id:id,
      event:{type:'decision.completed',decision:{answers:[{type:'choice',name:'conversation_control',choice}]}}});
  }
  caption(false, 0, '今少しお話ししても');
  caption(false, 200, 'よろしいですか');
  const wait = caption(true, 250, '待ってよ');
  assert.equal(speaker.enabled, false);
  decide(wait, 'listen');
  tick(600);
  // The old explanation can still arrive on the remote track during deliberate silence.
  caption(false, 600, '教えていただけます');
  const complaint = caption(true, 700, '割り込みできないよね、あなた');
  assert.equal(speaker.enabled, false);
  decide(complaint, 'respond');
  caption(false, 900, 'そう感じたのですね。');
  assert.equal(speaker.enabled, true);
  const interruptions=sent.filter(e => e.content?.includes('いま重なった当該ターン'));
  assert.equal(interruptions.length, 1);
});

test('最新の質問への答えが無音なら読み上げを一度だけ依頼し、回答済み・訂正後は再送しない', async t=>{
  const {sent, tick, flush, caption, move}=await practiceCall(t);
  const replies=()=>sent.filter(e=>e.type==='session.commentary.append').map(e=>e.content);
  caption(true,800,'本体価格はいくらですか？');
  caption(false,1000,'本体価格は');
  tick(1250);await flush();tick(560);await flush();
  assert.deepEqual(replies(),[move.reply]);
  caption(true,3600,'本体はいくらですか？');
  caption(false,3800,'本体は税込19万8千円です。');
  tick(1900);await flush();tick(600);
  assert.deepEqual(replies(),[move.reply]);
  caption(true,6900,'いくらですか？');
  tick(1250);await flush();
  caption(true,7100,'少し待って');
  tick(500);
  assert.deepEqual(replies(),[move.reply]);
});

test('価格だけを尋ねた相手への発話中は次の訪問提案を送らず、明示した訪問希望には進行指示を送る', async t=>{
  const {sent,tick,flush,caption,move}=await practiceCall(t);
  move.next='訪問を希望するか確認する';
  const sentNext=()=>sent.filter(e=>e.content?.includes(move.next));
  const recovery=()=>sent.filter(e=>e.type==='session.commentary.append');

  caption(true,800,'浄水器の本体価格はいくらですか？');
  caption(false,1000,'本体価格は');
  tick(1250);await flush();
  assert.equal(sentNext().length,0);
  caption(false,1800,'税込198,000円です。');
  tick(700);await flush();
  assert.equal(recovery().length,0);

  caption(true,3600,'訪問をお願いします。本体価格はいくらですか？');
  caption(false,3800,'本体価格は税込198,000円です。');
  tick(1300);await flush();
  assert.equal(sentNext().length,1);
});
