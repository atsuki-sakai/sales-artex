import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {GoalFlow, heardConfirmation, localGoalPlan} from './goal-flow.mjs';

const brief={product:'高級浄水器。本体価格は税込198,000円、交換フィルターは税込13,200円。',goal:'浄水器の訪問アポイントを確定する',target:''};
const visit={company:'テスト水販',agent:'青山',purpose:'浄水器の販売・商品説明',area:'東京都世田谷区',duration:'30分',fee:'無料'};
const slots=[{id:'a',start:'2099-01-10T01:00:00Z',staff:'田中'},{id:'b',start:'2099-01-10T05:00:00Z',staff:'田中'}];
const details={slotId:'a',name:'山田',address:'東京都世田谷区架空町1-23'};
function harness({demo=true,practice=demo,request}={}) {
  const fragments=[], voices=[];
  let now=0;
  const flow=new GoalFlow({brief,workflow:{plan:localGoalPlan(brief),visit,slots,practice},demo,
    request,clock:()=>now,render:()=>{},speak:(text,kind)=>voices.push({text,kind})});
  function say(role,text,props) {const start=now+100;now+=500;fragments.push({role,text,start,end:now,...props});}
  function user(text) {
    const previous=fragments.findLast(t=>t.role==='assistant')?.text || '';
    say('user',text);
    flow.inputChanged();
    return flow.turn({turns:fragments.slice(),fragments,last:fragments.at(-1),previous});
  }
  return {flow,user,say,voices};
}

test('目的に応じて計画を切り替え、選択したLunaの種別も端末計画に反映する',()=>{
  assert.equal(localGoalPlan(brief).kind,'visit');
  assert.equal(localGoalPlan({goal:'資料の希望を伺う'}).kind,'general');
  assert.equal(localGoalPlan({goal:'下見を約束する'},'visit').kind,'visit');
});

test('名乗りの質問に対する「はい」で関心を尋ね、説明中の相槌は聞き流す',async()=>{
  const {flow,user,say,voices}=harness();
  say('assistant',flow.opening());
  await user('はい');
  assert.equal(flow.state.stepId,'interest');
  assert.equal(voices.length,1);
  say('assistant','製品についてご案内します。');
  await user('はい');
  assert.equal(voices.length,1);
});

test('費用への質問・相槌・日程訂正を経て練習枠だけを確定する',async()=>{
  const {flow,user,say,voices}=harness({request:()=>assert.fail('練習はAPIを呼ばない')});
  say('assistant','商品の説明です。');
  await user('はい');
  assert.equal(voices.length,0);
  await user('はい、でも交換フィルターはいくら？');
  assert.match(voices.at(-1).text,/13,200円/);
  await user('自宅に来てほしい');
  await user('1番でお願いします');
  await user('住所は東京都世田谷区架空町1-23');
  await user('名前は山田');
  assert.equal(flow.state.bookingStatus,'最終確認待ち');
  say('assistant',voices.at(-1).text);
  await user('ちょっと待って、午前は無理でした');
  assert.equal(flow.pending,null);
  assert.equal(flow.candidate.slotId,'');
  await user('2番でお願いします');
  say('assistant',voices.at(-1).text);
  await user('はい、お願いします');
  assert.equal(flow.state.bookingStatus,'練習で確定');
  assert.match(voices.at(-1).text,/14:00/);
});

test('端末の回答は訪問費・本体価格・交換時期を取り違えない',async()=>{
  const {flow,user,voices}=harness();
  flow.brief={...brief,product:brief.product+'交換目安は12か月。'};
  for (const [question,expected] of [
    ['訪問費はいくらですか？','訪問費は無料です。'],
    ['フィルターの交換目安は？','交換目安は12か月。'],
    ['本体はいくらですか？','本体価格は税込198,000円。'],
    ['送料はいくらですか？','その点は、登録された商品資料では確認できません。'],
  ]) {
    await user(question);
    assert.equal(voices.at(-1).text,expected);
  }
});

test('復唱への応答を台帳と同じ同意表現に限って確定に送る',async()=>{
  const phrases=JSON.parse(readFileSync(new URL('../../internal/desk/testdata/visit-consent.json',import.meta.url),'utf8'));
  for (const consent of [...phrases.accepted,...phrases.rejected]) {
    const paths=[];
    const recap='この内容で訪問を予約してよろしいですか？';
    const {say,user}=harness({demo:false,request:async(path)=>{
      paths.push(path);
      if (path.endsWith('advance')) return {...details,stepId:'confirm',action:'prepare',next:'復唱',reply:''};
      if (path.endsWith('prepare')) return {token:'receipt',recap};
      if (path.endsWith('confirm')) return {id:'saved',...details};
    }});
    await user('その枠でお願いします');
    say('assistant',recap);
    await user(consent);
    assert.equal(paths.includes('/api/visits/confirm'),phrases.accepted.includes(consent),consent);
  }
});

test('枠の競合から再開した商談でもLunaへ渡す枠は将来の100件まで',async()=>{
  const refreshed=[{...slots[0],start:'2020-01-01T00:00:00Z'},...Array.from({length:101},(_,i)=>({...slots[0],id:'new-'+i}))];
  const inputs=[];
  const {user}=harness({demo:false,request:async(path,body)=>{
    if (path==='/api/visits') return {slots:refreshed};
    if (path.endsWith('prepare')) throw Object.assign(new Error('枠の競合'),{status:409});
    if (path.endsWith('advance')) {
      inputs.push(body);
      return {...details,stepId:'schedule',action:inputs.length===1?'prepare':'continue',next:'新しい候補を提示',reply:''};
    }
  }});
  await user('その枠でお願いします');
  await user('別の日時の候補は？');
  assert.deepEqual(inputs[1].slots,refreshed.slice(1,101));
});

test('復唱の省略・再生抑止・重なり・住所のハイフン違いを了承に結び付けない',()=>{
  const recap='山田様、住所1-23、30分の訪問を予約しますか？';
  const fragment={role:'assistant',start:12,end:100,text:recap};
  assert.equal(heardConfirmation([fragment],10,110,recap),recap);
  for (const change of [{end:130},{text:recap.replace('1-23','12-3')},{inaudible:true},{playbackSuppressed:true},{text:recap+' ほかに質問はありますか？'}]) {
    assert.equal(heardConfirmation([{...fragment,...change}],10,110,recap),'');
  }
  assert.equal(heardConfirmation([fragment,{role:'user',start:101,end:106,text:'待って'}],10,110,recap),'');
});

test('保留中の相槌で進まず、辞退後に提案を再開しない',async()=>{
  const {flow,user}=harness();
  await user('家族に相談します');
  assert.equal(flow.state.bookingStatus,'保留');
  await user('はい');
  assert.equal(flow.state.bookingStatus,'保留');
  await user('訪問は結構です');
  await user('お願いします');
  assert.equal(flow.state.bookingStatus,'辞退');
});

test('新しい字幕が届いた後に旧版のLuna判断を適用しない',async()=>{
  let finish;
  const {flow,user}=harness({demo:false,request:()=>new Promise(resolve=>{finish=resolve;})});
  const inFlight=user('明日の訪問をお願いします');
  await user('やはり訪問は不要です');
  finish({...details,stepId:'confirm',action:'prepare',next:'復唱',reply:''});
  await inFlight;
  assert.equal(flow.state.bookingStatus,'辞退');
  assert.equal(flow.pending,undefined);
});

test('枠の再取得中に辞退されたら、古い予約失敗を読み上げない',async()=>{
  let finishRefresh, refreshStarted;
  const refreshing=new Promise(resolve=>{refreshStarted=resolve;});
  const {flow,user,voices}=harness({demo:false,request:async(path)=>{
    if (path.endsWith('advance')) return {...details,action:'prepare',stepId:'confirm',next:'確認',reply:''};
    if (path.endsWith('prepare')) throw Object.assign(new Error('枠の競合'),{status:409});
    if (path==='/api/visits') {
      refreshStarted();
      return new Promise(resolve=>{finishRefresh=resolve;});
    }
    if (path.endsWith('invalidate')) return;
    assert.fail(path);
  }});
  const preparing=user('その枠でお願いします');
  await refreshing;
  await user('訪問は結構です');
  finishRefresh({slots:[]});
  await preparing;
  assert.equal(flow.state.bookingStatus,'辞退');
  assert.equal(voices.at(-1).kind,'decline');
});

test('実予約は復唱と明示了承がそろってから送信し、通信切断は台帳の受付番号で照合する',async()=>{
  const paths=[];
  const recap='山田様、訪問を予約しますか？';
  const {flow,say,user}=harness({demo:false,request:async(path,body)=>{
    paths.push(path);
    if (path.endsWith('advance')) return {...details,action:'prepare',stepId:'confirm',next:'確認',reply:''};
    if (path.endsWith('prepare')) return {token:'receipt',recap};
    if (path.endsWith('confirm')) { assert.equal(body.heardRecap,recap);assert.equal(body.revision,1);throw new TypeError('network'); }
    if (path.includes('receipt?')) return {id:'existing',...details};
    assert.fail(path);
  }});
  await user('その枠でお願いします');
  assert.deepEqual(paths,['/api/goal/advance','/api/visits/prepare']);
  say('assistant',recap);
  await user('はい、お願いします');
  assert.equal(flow.state.bookingStatus,'予約確定');
  assert.deepEqual(paths.slice(2),['/api/visits/confirm','/api/visits/receipt?token=receipt']);
});

test('復唱中の相槌・質問・曖昧な返事で台帳へ書き込まない',async()=>{
  for (const response of ['はい','はい？','大丈夫です','その日ならたぶん','はい、でも午後に変えて']) {
    const paths=[];
    const {say,user}=harness({demo:false,request:async(path)=>{
      paths.push(path);
      if (path.endsWith('advance')) return {...details,action:'prepare',stepId:'confirm',next:'確認',reply:''};
      if (path.endsWith('prepare')) return {token:'t',recap:'確認します。ご予約してよろしいですか。'};
      if (path.endsWith('invalidate')) return;
      assert.fail(path);
    }});
    await user('その枠でお願いします');
    say('assistant',response==='はい'?'確認します。':'確認します。ご予約してよろしいですか。');
    await user(response);
    assert.ok(!paths.includes('/api/visits/confirm'),response);
  }
});

test('辞退の引用を終話扱いせず、保留中の費用質問には訪問を再提案せず答える',async()=>{
  const {flow,user,voices}=harness();
  await user('訪問をお断りするという意味ではありません');
  assert.notEqual(flow.state.bookingStatus,'辞退');
  await user('家族に相談します');
  await user('交換フィルターはいくらですか');
  assert.equal(flow.state.bookingStatus,'保留');
  assert.match(voices.at(-1).text,/13,200円/);
});

test('別候補を指す保存応答では予約確定を案内しない',async()=>{
  const recap='この内容で予約しますか。';
  const {flow,say,user}=harness({demo:false,request:async(path)=>{
    if (path.endsWith('advance')) return {...details,action:'prepare',stepId:'confirm',next:'確認',reply:''};
    if (path.endsWith('prepare')) return {token:'t',recap};
    return {id:'wrong',...details,slotId:'b'};
  }});
  await user('その枠でお願いします');
  say('assistant',recap);
  await user('はい');
  assert.equal(flow.state.bookingStatus,'結果照合が必要');
});

test('Lunaが回答済みの独立した商品質問は既存の質問ステップを使い、日程との複合質問は再判定する',()=>{
  const {flow}=harness();
  assert.equal(flow.productAnswerStep('本体とフィルターの費用はいくら？').id,'answer');
  assert.equal(flow.productAnswerStep('費用を教えて、訪問は土曜でお願い'),undefined);
});
